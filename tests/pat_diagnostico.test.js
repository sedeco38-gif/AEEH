const test = require("node:test");
const assert = require("node:assert/strict");
const patData = require("../linea_base_datos.js");
const annualEnergy = require("../consumo_anual.js");
const censusCalculations = require("../censo_calculos.js");

function monthlyServiceFields(index, number, year, consumption = 100) {
    const fields = {
        ["servicio_" + index]: number,
        ["tarifa_" + index]: "1",
        ["tipoServicio_" + index]: "Monofásico",
        ["servicioIdentidad_" + index]: "service-" + index,
        ["numeroFacturaciones_" + index]: "12"
    };
    for (let period = 1; period <= 12; period++) {
        const start = new Date(Date.UTC(year, period - 1, 1));
        const end = new Date(Date.UTC(year, period, 0));
        fields["fechaInicio_" + index + "_" + period] = start.toISOString().slice(0, 10);
        fields["fechaFin_" + index + "_" + period] = end.toISOString().slice(0, 10);
        fields["consumo_" + index + "_" + period] = String(consumption);
    }
    return fields;
}

function serviceFields(configs) {
    return Object.assign(
        { cantidadMedidores: String(configs.length) },
        ...configs.map(config => monthlyServiceFields(
            config.index,
            config.number,
            config.year,
            config.consumption
        ))
    );
}

function identities(count) {
    const activeByIndex = {};
    for (let index = 1; index <= count; index++) {
        activeByIndex[index] = "service-" + index;
    }
    return { activeCount: count, activeByIndex };
}

function completeCensus(pendingCategory = "") {
    const categoryReview = {};
    const sections = {
        iluminacion: {
            present: true,
            rows: [{
                id: "light-row",
                data: {
                    cantidadLuminarios: "2",
                    lamparasPorLuminario: "2",
                    potenciaLamparaW: "10",
                    horasSemanaLaboral: "40",
                    horasFinSemana: "8"
                }
            }]
        }
    };
    censusCalculations.CATEGORIES.forEach(category => {
        categoryReview[category.id] = {
            reviewed: category.id !== pendingCategory,
            equipmentPresent: category.id === "iluminacion"
        };
    });
    return { categoryReview, sections };
}

function input(configs, overrides = {}) {
    return {
        services: serviceFields(configs),
        identities: identities(configs.length),
        general: { superficieConstruida: "250" },
        generation: { tieneGeneracion: "no" },
        annualEnergy,
        censusCalculations,
        censuses: { services: {} },
        ...overrides
    };
}

test("un servicio muestra el consumo anual validado por la función existente y su ventana", () => {
    const result = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025, consumption: 100 }
    ]));

    assert.equal(result.annual.available, true);
    assert.equal(result.annual.consumption, 1200);
    assert.equal(result.annual.start, "2025-01-01");
    assert.equal(result.annual.end, "2025-12-31");
    assert.equal(result.surfaceConsumption.available, true);
    assert.equal(result.surfaceConsumption.value, 4.8);
    assert.equal(result.services[0].annualAvailable, true);
});

test("varios servicios con ventanas incompatibles conservan resultados individuales sin total", () => {
    const result = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2024, consumption: 100 },
        { index: 2, number: "CFE-200", year: 2025, consumption: 200 }
    ]));

    assert.equal(result.annual.available, false);
    assert.equal(result.annual.consumption, null);
    assert.deepEqual(result.services.map(service => service.annualAvailable), [true, true]);
    assert.deepEqual(result.services.map(service => service.annualConsumption), [1200, 2400]);
});

test("la facturación anual permanece pendiente aunque falten importes o haya consumo anual", () => {
    const result = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025, consumption: 100 }
    ]));

    assert.equal(result.annual.available, true);
    assert.equal(result.billing.available, false);
    assert.equal(result.billing.annualAmount, null);
    assert.match(result.billing.reason, /ventana anual comparable/);
});

test("la distribución válida reutiliza las ocho categorías y un Censo incompleto no muestra porcentajes parciales", () => {
    const validInput = input([{ index: 1, number: "CFE-100", year: 2025 }], {
        censuses: { services: { "service-1": completeCensus() } }
    });
    const valid = patData.summarizePatDiagnosis(validInput).censusByService[0];
    assert.equal(valid.available, true);
    assert.equal(valid.categories.length, 8);
    assert.ok(Math.abs(valid.categories.reduce((sum, category) => sum + category.percentage, 0) - 100) < 1e-9);

    const pendingInput = input([{ index: 1, number: "CFE-100", year: 2025 }], {
        censuses: { services: { "service-1": completeCensus("otros") } }
    });
    const pending = patData.summarizePatDiagnosis(pendingInput).censusByService[0];
    assert.equal(pending.available, false);
    assert.deepEqual(pending.categories, []);
    assert.match(pending.reason, /incompleto|revisión/);
});

test("sin superficie positiva no se presenta consumo por metro cuadrado", () => {
    const result = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025 }
    ], { general: { superficieConstruida: "" } }));

    assert.equal(result.annual.available, true);
    assert.equal(result.surfaceConsumption.available, false);
    assert.equal(result.surfaceConsumption.value, null);
});

test("la generación usa capacidad y asociación guardadas, y distingue la ausencia del sistema", () => {
    const registered = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025 }
    ], {
        generation: {
            tieneGeneracion: "si",
            tipoSistema: "fotovoltaico",
            capacidadInstalada: "15",
            esquemaOperacion: "Interconectado a la Red (On-Grid)"
        },
        generationAssociation: { serviceId: "service-1" }
    }));
    assert.equal(registered.generation.state, "registered");
    assert.equal(registered.generation.type, "Fotovoltaico");
    assert.equal(registered.generation.installedCapacity, 15);
    assert.equal(registered.generation.association.status, "validated");
    assert.equal(registered.generation.association.service.index, 1);

    const unknownMode = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025 }
    ], {
        generation: {
            tieneGeneracion: "si",
            esquemaOperacion: "Modalidad no reconocida"
        },
        generationAssociation: { serviceId: "service-1" }
    }));
    assert.equal(unknownMode.generation.association.status, "pending");

    const absent = patData.summarizePatDiagnosis(input([], {
        services: { cantidadMedidores: "0" },
        identities: {},
        generation: { tieneGeneracion: "no" }
    }));
    assert.equal(absent.generation.state, "not-registered");
});

test("sin datos suficientes indica pendientes y recalcula al recibir datos de origen actualizados", () => {
    const empty = patData.summarizePatDiagnosis(input([], {
        services: { cantidadMedidores: "0" },
        identities: {},
        general: {},
        generation: {}
    }));
    assert.equal(empty.serviceCount, 0);
    assert.equal(empty.annual.available, false);
    assert.equal(empty.annual.consumption, null);
    assert.equal(empty.services.length, 0);
    assert.equal(empty.generation.state, "pending");

    const original = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025, consumption: 100 }
    ]));
    const updated = patData.summarizePatDiagnosis(input([
        { index: 1, number: "CFE-100", year: 2025, consumption: 200 }
    ]));
    assert.equal(original.annual.consumption, 1200);
    assert.equal(updated.annual.consumption, 2400);
});
