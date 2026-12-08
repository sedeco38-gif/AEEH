const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const receiptData = require("../linea_base_datos.js");
const censusCalculations = require("../censo_calculos.js");
const annualEnergy = require("../consumo_anual.js");
const root = path.resolve(__dirname, "..");

function receipt(serviceId, periodo, fields = {}) {
    return {
        serviceId,
        servicio: fields.serviceIndex || 1,
        periodo,
        periodoHistorico: fields.historical || "",
        fechaInicio: fields.start || "",
        fechaFin: fields.end || "",
        consumo: fields.consumption,
        importe: fields.invoice
    };
}

const censusCategories = censusCalculations.CATEGORIES;

function completeCensus({ withEquipment = true, allZero = false, pendingId = "" } = {}) {
    const categoryReview = {};
    const sections = {};
    censusCategories.forEach(category => {
        categoryReview[category.id] = {
            reviewed: category.id !== pendingId,
            equipmentPresent: withEquipment && category.id === "iluminacion"
        };
        if (withEquipment && category.id === "iluminacion") {
            sections[category.id] = {
                present: true,
                rows: [{
                    id: `row-${category.id}`,
                    data: allZero
                        ? { cantidadLuminarios: "0", lamparasPorLuminario: "0", potenciaLamparaW: "0", horasSemanaLaboral: "0", horasFinSemana: "0" }
                        : { cantidadLuminarios: "2", lamparasPorLuminario: "2", potenciaLamparaW: "10", horasSemanaLaboral: "40", horasFinSemana: "8" }
                }]
            };
        }
    });
    return { categoryReview, sections };
}

function annualFieldsForRecords(tariff, records) {
    const fields = {
        cantidadMedidores: "1",
        servicio_1: "CFE-SINTETICO",
        tarifa_1: tariff,
        numeroFacturaciones_1: String(records.length)
    };
    records.forEach(record => {
        const index = record.periodo;
        fields[`fechaInicio_1_${index}`] = record.fechaInicio;
        fields[`fechaFin_1_${index}`] = record.fechaFin;
        fields[`consumo_1_${index}`] = String(record.consumo);
        fields[`factura_1_${index}`] = String(record.importe);
    });
    return fields;
}

test("mensual y bimestral conservan los intervalos reales sin crear periodos", () => {
    const monthly = receiptData.buildReceiptSeries([
        receipt("service-1", 1, { start: "2026-01-01", end: "2026-01-31", consumption: "100", invoice: "250" }),
        receipt("service-1", 2, { start: "2026-02-01", end: "2026-02-28", consumption: "120", invoice: "275" })
    ], "service-1");
    const bimonthly = receiptData.buildReceiptSeries([
        receipt("service-2", 1, { start: "2026-01-01", end: "2026-02-28", consumption: "600", invoice: "1200" }),
        receipt("service-2", 2, { start: "2026-03-01", end: "2026-04-30", consumption: "640", invoice: "1300" })
    ], "service-2");
    assert.deepEqual(monthly.consumption.map(point => point.label), ["2026-01-01 – 2026-01-31", "2026-02-01 – 2026-02-28"]);
    assert.deepEqual(bimonthly.consumption.map(point => point.label), ["2026-01-01 – 2026-02-28", "2026-03-01 – 2026-04-30"]);
    assert.equal(monthly.consumption.length, 2);
    assert.equal(bimonthly.invoices.length, 2);
    const monthlyAnnual = annualEnergy.calcularDesdeCampos({
        servicios: annualFieldsForRecords("1", [
            { periodo: 1, fechaInicio: "2026-01-01", fechaFin: "2026-01-31", consumo: 100, importe: 250 },
            { periodo: 2, fechaInicio: "2026-02-01", fechaFin: "2026-02-28", consumo: 120, importe: 275 }
        ])
    });
    const bimonthlyAnnual = annualEnergy.calcularDesdeCampos({
        servicios: annualFieldsForRecords("GDMTO", [
            { periodo: 1, fechaInicio: "2026-01-01", fechaFin: "2026-02-28", consumo: 600, importe: 1200 },
            { periodo: 2, fechaInicio: "2026-03-01", fechaFin: "2026-04-30", consumo: 640, importe: 1300 }
        ])
    });
    assert.equal(monthlyAnnual.disponible, false, "menos de 12 meses no satisfacen la cobertura anual");
    assert.equal(bimonthlyAnnual.disponible, false, "menos de 6 bimestres no satisfacen la cobertura anual");
});

test("fechas específicas son estrictas y los periodos incompletos se excluyen", () => {
    const series = receiptData.buildReceiptSeries([
        receipt("service-1", 1, { start: "2026-02-30", end: "2026-03-01", consumption: "100", invoice: "200" }),
        receipt("service-1", 2, { start: "2026-01-01", consumption: "120", invoice: "210" }),
        receipt("service-1", 3, { historical: "Periodo histórico 3", consumption: "130", invoice: "220" })
    ], "service-1");
    assert.deepEqual(series.consumption.map(point => point.label), ["Periodo histórico 3"]);
    assert.equal(series.excluded.consumption.invalidPeriod, 2);
    assert.equal(series.excluded.invoice.invalidPeriod, 2);
});

test("periodos individuales traslapados se muestran, pero se identifican como advertencia", () => {
    const series = receiptData.buildReceiptSeries([
        receipt("service-1", 1, { start: "2026-01-01", end: "2026-01-31", consumption: "100", invoice: "200" }),
        receipt("service-1", 2, { start: "2026-01-20", end: "2026-02-10", consumption: "120", invoice: "220" })
    ], "service-1");
    assert.equal(series.consumption.length, 2);
    assert.equal(series.invoices.length, 2);
    assert.equal(series.overlappingPeriods, 2);
    assert.ok(series.consumption.every(point => point.overlapsAnotherPeriod));
});

test("12 recibos por 743 kWh y $2,156 se grafican aunque un hueco impida validar el año", () => {
    const records = [];
    const services = {
        cantidadMedidores: "1",
        servicio_1: "CFE-SINTETICO",
        tarifa_1: "1",
        numeroFacturaciones_1: "12"
    };
    for (let index = 0; index < 12; index++) {
        const monthStart = new Date(Date.UTC(2024, index, 1));
        const monthEnd = new Date(Date.UTC(2024, index + 1, 0));
        if (index === 5) monthEnd.setUTCDate(monthEnd.getUTCDate() - 1);
        const start = monthStart.toISOString().slice(0, 10);
        const end = monthEnd.toISOString().slice(0, 10);
        const consumption = index === 11 ? 83 : 60;
        const invoice = index === 11 ? 187 : 179;
        const periodNumber = index + 1;
        records.push(receipt("service-1", periodNumber, {
            serviceIndex: 1, start, end, consumption, invoice
        }));
        services[`fechaInicio_1_${periodNumber}`] = start;
        services[`fechaFin_1_${periodNumber}`] = end;
        services[`consumo_1_${periodNumber}`] = String(consumption);
        services[`factura_1_${periodNumber}`] = String(invoice);
    }
    const series = receiptData.buildReceiptSeries(records.map(record => ({ ...record, serviceId: "service-1" })), "service-1");
    const annual = annualEnergy.calcularDesdeCampos({ servicios: services });
    assert.equal(series.consumption.length, 12);
    assert.equal(series.invoices.length, 12);
    assert.equal(series.consumption.reduce((sum, point) => sum + point.value, 0), 743);
    assert.equal(series.invoices.reduce((sum, point) => sum + point.value, 0), 2156);
    assert.equal(annual.disponible, false);
});

test("una ventana anual completa y continua se grafica y conserva la validación anual aprobada", () => {
    const records = [];
    for (let index = 0; index < 12; index++) {
        const startDate = new Date(Date.UTC(2025, index, 1));
        const endDate = new Date(Date.UTC(2025, index + 1, 0));
        const start = startDate.toISOString().slice(0, 10);
        const end = endDate.toISOString().slice(0, 10);
        records.push(receipt("service-1", index + 1, {
            serviceIndex: 1,
            start,
            end,
            consumption: "50",
            invoice: "100"
        }));
    }
    const series = receiptData.buildReceiptSeries(records, "service-1");
    const annual = annualEnergy.calcularDesdeCampos({
        servicios: annualFieldsForRecords("1", records.map(record => ({
            periodo: record.periodo,
            fechaInicio: record.fechaInicio,
            fechaFin: record.fechaFin,
            consumo: record.consumo,
            importe: record.importe
        })))
    });
    assert.equal(series.consumption.length, 12);
    assert.equal(series.invoices.length, 12);
    assert.equal(annual.disponible, true);
});

test("consumo sin importe e importe sin consumo se representan de forma independiente", () => {
    const series = receiptData.buildReceiptSeries([
        receipt("service-1", 1, { start: "2026-01-01", end: "2026-01-31", consumption: "125", invoice: "" }),
        receipt("service-1", 2, { start: "2026-02-01", end: "2026-02-28", consumption: "", invoice: "320" })
    ], "service-1");
    assert.deepEqual(series.consumption.map(point => point.value), [125]);
    assert.deepEqual(series.invoices.map(point => point.value), [320]);
    assert.equal(series.excluded.consumption.missingValue, 1);
    assert.equal(series.excluded.invoice.missingValue, 1);
});

test("ventanas compatibles e incompatibles permanecen separadas por servicio", () => {
    const records = [
        receipt("service-a", 1, { start: "2026-01-01", end: "2026-01-31", consumption: "100", invoice: "250" }),
        receipt("service-b", 1, { start: "2026-01-01", end: "2026-01-31", consumption: "200", invoice: "500", serviceIndex: 2 }),
        receipt("service-c", 1, { start: "2026-02-01", end: "2026-03-31", consumption: "900", invoice: "1800", serviceIndex: 3 })
    ];
    const serviceA = receiptData.buildReceiptSeries(records, "service-a");
    const serviceB = receiptData.buildReceiptSeries(records, "service-b");
    const serviceC = receiptData.buildReceiptSeries(records, "service-c");
    assert.deepEqual(serviceA.consumption.map(point => point.value), [100]);
    assert.deepEqual(serviceB.consumption.map(point => point.value), [200]);
    assert.deepEqual(serviceC.consumption.map(point => point.value), [900]);
    assert.equal(serviceA.consumption[0].serviceId, "service-a");
    assert.equal(serviceB.consumption[0].serviceId, "service-b");
});

test("etiquetas históricas se conservan y duplicados se excluyen sin renombrar", () => {
    const label = "Bimestre marzo–abril 2024";
    const series = receiptData.buildReceiptSeries([
        receipt("service-1", 1, { historical: label, consumption: "450", invoice: "875" }),
        receipt("service-1", 2, { historical: label, consumption: "500", invoice: "900" })
    ], "service-1");
    assert.equal(series.consumption.length, 0);
    assert.equal(series.invoices.length, 0);
    assert.equal(series.excluded.consumption.duplicatePeriod, 2);
    assert.equal(receiptData.periodForRecord({ periodoHistorico: label }).label, label);
});

test("las ocho categorías se revisan; Hay equipos usa cálculos existentes y Sin equipos vale cero", () => {
    const census = completeCensus();
    censusCategories.slice(1).forEach(category => {
        census.categoryReview[category.id].equipmentPresent = false;
    });
    const summary = censusCalculations.summarizeByCategory(census);
    assert.equal(summary.valid, true);
    assert.equal(summary.categories.length, 8);
    assert.equal(summary.categories[0].annual, 99.84);
    assert.deepEqual(summary.categories.slice(1).map(category => category.annual), Array(7).fill(0));
    assert.ok(Math.abs(summary.percentages.reduce((sum, category) => sum + category.percentage, 0) - 100) < 1e-9);
});

test("categoría pendiente o fila incompleta impide una distribución parcial", () => {
    const pending = censusCalculations.summarizeByCategory(completeCensus({ pendingId: "otros" }));
    assert.equal(pending.valid, false);
    assert.equal(pending.distributionAvailable, false);
    const incompleteCensus = completeCensus();
    delete incompleteCensus.sections.iluminacion.rows[0].data.horasFinSemana;
    const incomplete = censusCalculations.summarizeByCategory(incompleteCensus);
    assert.equal(incomplete.valid, false);
    assert.equal(incomplete.distributionAvailable, false);
});

test("cero estimado no produce porcentajes", () => {
    const census = completeCensus({ allZero: true });
    censusCategories.slice(1).forEach(category => {
        census.categoryReview[category.id].equipmentPresent = false;
    });
    const summary = censusCalculations.summarizeByCategory(census);
    assert.equal(summary.valid, true);
    assert.equal(summary.total, 0);
    assert.equal(summary.distributionAvailable, false);
    assert.deepEqual(summary.percentages, []);
});

test("una categoría estimada negativa no se dibuja como participación porcentual", () => {
    const census = completeCensus();
    censusCategories.slice(1).forEach(category => {
        census.categoryReview[category.id].equipmentPresent = false;
    });
    census.sections.iluminacion.rows[0].data.potenciaLamparaW = "-10";
    const summary = censusCalculations.summarizeByCategory(census);
    assert.equal(summary.valid, true, "la visualización no altera la validación del Censo");
    assert.equal(summary.reason, "negative-category-consumption");
    assert.equal(summary.distributionAvailable, false);
    assert.deepEqual(summary.percentages, []);
});

test("censos de servicios distintos, copiados o compartidos se resumen por separado", () => {
    const source = completeCensus();
    censusCategories.slice(1).forEach(category => {
        source.categoryReview[category.id].equipmentPresent = false;
    });
    const copy = structuredClone(source);
    copy.importProvenance = { duplicateDecision: { outcome: "confirmed-copy", sourceServiceId: "service-a" } };
    copy.sharedInventoryConfirmed = true;
    const distinct = structuredClone(source);
    distinct.sections.iluminacion.rows[0].data.potenciaLamparaW = "30";
    const first = censusCalculations.summarizeByCategory(source);
    const second = censusCalculations.summarizeByCategory(copy);
    const third = censusCalculations.summarizeByCategory(distinct);
    assert.equal(first.total, 99.84);
    assert.equal(second.total, 99.84);
    assert.equal(third.total, 299.52);
    assert.notEqual(first.categories, second.categories);
    assert.equal(Object.hasOwn(censusCalculations, "consolidateServices"), false);
});

test("los cálculos por categoría reutilizan las fórmulas usadas por Censo", () => {
    assert.deepEqual(censusCalculations.calculateRow("iluminacion", {
        cantidadLuminarios: "2", lamparasPorLuminario: "3", potenciaLamparaW: "10",
        horasSemanaLaboral: "40", horasFinSemana: "8"
    }), { totalLamparas: 6, potenciaTotalW: 60, horasSemana: 48, consumoAnualKwh: 149.76 });
    assert.deepEqual(censusCalculations.calculateRow("computo", {
        cantidad: "2", potenciaW: "100", horasSemanaLaboral: "40", horasFinSemana: "8"
    }), { potenciaTotalW: 200, horasSemana: 48, consumoAnualKwh: 499.2 });
    for (const category of censusCategories.filter(category => category.id !== "iluminacion")) {
        assert.equal(censusCalculations.calculateRow(category.id, {
            cantidad: "2", potenciaW: "100", horasSemanaLaboral: "40", horasFinSemana: "8"
        }).consumoAnualKwh, 499.2, `fórmula existente de ${category.name}`);
    }
});

test("los campos capturados en Servicios Eléctricos coinciden con la recuperación de Línea Base", () => {
    const serviceHtml = fs.readFileSync(path.join(root, "servicios_electricos.html"), "utf8");
    const baselineHtml = fs.readFileSync(path.join(root, "linea_base.html"), "utf8");
    for (const field of ["fechaInicio", "fechaFin", "periodo", "consumo", "factura"]) {
        assert.ok(serviceHtml.includes(`id=\"${field}_\${servicioIndex}_\${numeroPeriodo}\"`), `${field} existe en el generador de filas`);
        assert.ok(baselineHtml.includes(`servicios[\`${field}_\${servicio}_\${periodo}\`]`), `${field} se recupera en Línea Base`);
    }
    assert.match(fs.readFileSync(path.join(root, "app_state.js"), "utf8"), /function getModuleFields\(modulePage/);
});
