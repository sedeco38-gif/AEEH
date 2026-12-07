const test = require("node:test");
const assert = require("node:assert/strict");
const detector = require("../censo_duplicate_detection.js");

const sections = [{
    id: "computo",
    columns: [
        ["A", "edificio", "Edificio", "text"],
        ["E", "descripcion", "Descripción", "text"],
        ["F", "cantidad", "Cantidad", "number"],
        ["G", "potenciaW", "Potencia", "number"],
        ["H", "totalW", "Calculado", "calculated"]
    ]
}];

function census(rows) {
    return { sections: { computo: { rows } } };
}

test("reconoce el mismo archivo por SHA-256 aunque no haya filas interpretables", () => {
    const match = detector.compareSignatures(
        detector.createContentSignature(census([]), sections),
        detector.createContentSignature(census([]), sections),
        "abc123",
        "ABC123"
    );
    assert.equal(match.type, "same-file");
});

test("normaliza formato y orden de filas para encontrar contenido equivalente", () => {
    const first = detector.createContentSignature(census([
        { id: "1", data: { edificio: "  Edificio   A ", descripcion: " Computadora", cantidad: "01", potenciaW: "120.0", totalW: "120" } },
        { id: "2", data: { edificio: "B", descripcion: "Impresora", cantidad: "2", potenciaW: "80" } }
    ]), sections);
    const second = detector.createContentSignature(census([
        { id: "99", data: { edificio: " b ", descripcion: "IMPRESORA", cantidad: 2, potenciaW: 80 } },
        { id: "98", data: { edificio: "edificio a", descripcion: "computadora", cantidad: 1, potenciaW: 120 } }
    ]), sections);
    const match = detector.compareSignatures(first, second, "file-a", "file-b");
    assert.equal(match.type, "equivalent-content");
    assert.equal(match.recordCountCandidate, 2);
});

test("identifica coincidencia parcial de filas completas sin llamar duplicado al Censo entero", () => {
    const source = detector.createContentSignature(census([
        { id: "1", data: { edificio: "A", descripcion: "Motor", cantidad: 1, potenciaW: 500 } },
        { id: "2", data: { edificio: "B", descripcion: "Bomba", cantidad: 1, potenciaW: 300 } }
    ]), sections);
    const destination = detector.createContentSignature(census([
        { id: "8", data: { edificio: "A", descripcion: "Motor", cantidad: 1, potenciaW: 500 } },
        { id: "9", data: { edificio: "C", descripcion: "Ventilador", cantidad: 2, potenciaW: 200 } }
    ]), sections);
    const match = detector.compareSignatures(destination, source, "file-new", "file-old");
    assert.equal(match.type, "partial-match");
    assert.equal(match.matchingRecordCount, 1);
});

test("no trata campos aislados de descripción o cantidad como coincidencia suficiente", () => {
    const first = detector.createContentSignature(census([
        { id: "1", data: { descripcion: "Computadora", cantidad: 10 } }
    ]), sections);
    const second = detector.createContentSignature(census([
        { id: "2", data: { descripcion: "Computadora", cantidad: 10 } }
    ]), sections);
    assert.equal(detector.compareSignatures(first, second, "a", "b"), null);
});

test("SHA-256 de un archivo es estable y cambia con el contenido binario", async () => {
    const first = await detector.sha256File(new Blob(["libro sintético"]));
    const same = await detector.sha256File(new Blob(["libro sintético"]));
    const other = await detector.sha256File(new Blob(["otro libro sintético"]));
    assert.equal(first, same);
    assert.notEqual(first, other);
    assert.match(first, /^[a-f0-9]{64}$/);
});

test("compara también los Censos conservados de servicios retirados y excluye el destino", () => {
    const censusStore = {
        services: {
            destination: census([{ id: "1", data: { edificio: "D", descripcion: "Destino", cantidad: 1, potenciaW: 10 } }]),
            activeSource: { ...census([{ id: "2", data: { edificio: "A", descripcion: "Origen activo", cantidad: 2, potenciaW: 20 } }]), serviceIndex: 2, serviceNumber: "CFE-A" },
            archivedSource: { ...census([{ id: "3", data: { edificio: "B", descripcion: "Origen anterior", cantidad: 3, potenciaW: 30 } }]), serviceIndex: 4, serviceNumber: "CFE-B" }
        }
    };
    const candidates = detector.getOtherServiceCensuses(censusStore, [
        { id: "destination", label: "Destino actual" },
        { id: "activeSource", label: "Servicio 2 · CFE-A" }
    ], "destination");

    assert.deepEqual(candidates.map(item => item.serviceId), ["activeSource", "archivedSource"]);
    assert.equal(candidates[0].label, "Servicio 2 · CFE-A");
    assert.equal(candidates[1].label, "Servicio anterior 4 · CFE-B");
    assert.equal(censusStore.services.destination.sections.computo.rows[0].id, "1");
});
