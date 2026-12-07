const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeNumericCell } = require("../censo_numeric_import.js");

const aireBtuContext = {
    optional: true,
    sheet: "AIRE AC.",
    cell: "G14",
    label: "BTU/HR"
};

test("normaliza una celda numérica opcional con valor numérico", () => {
    assert.equal(normalizeNumericCell(" 12000 ", aireBtuContext), "12000");
});

test("convierte marcadores no aplicables en null solo para campos opcionales", () => {
    for (const value of ["N/A", "N.A.", "NA", "No aplica", "n/a", "N / A", "N . A .", "  no   aplica  ", ""]) {
        assert.equal(normalizeNumericCell(value, aireBtuContext), null, `valor: ${JSON.stringify(value)}`);
    }
});

test("rechaza N/A en un campo numérico obligatorio con contexto de hoja, celda y columna", () => {
    assert.throws(
        () => normalizeNumericCell("N/A", { ...aireBtuContext, optional: false }),
        /AIRE AC\.\!G14 \(BTU\/HR\): "N\/A"/
    );
});

test("rechaza texto arbitrario incluso en un campo numérico opcional", () => {
    assert.throws(
        () => normalizeNumericCell("no disponible", aireBtuContext),
        /AIRE AC\.\!G14 \(BTU\/HR\): "no disponible"/
    );
});

test("rechaza valores numéricos no finitos y formatos no numéricos", () => {
    for (const value of ["Infinity", "NaN", "1,200", "-"]) {
        assert.throws(() => normalizeNumericCell(value, aireBtuContext));
    }
});

test("mantiene una celda obligatoria vacía como vacía para que la validación de completitud la detecte", () => {
    assert.equal(normalizeNumericCell("", { optional: false }), "");
});

test("no sustituye el valor no aplicable por cero", () => {
    const result = normalizeNumericCell("N/A", aireBtuContext);
    assert.equal(result, null);
    assert.notEqual(result, "0");
});
