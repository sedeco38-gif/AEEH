const test = require("node:test");
const assert = require("node:assert/strict");
const { calcularDesdeCampos } = require("../consumo_anual.js");

function isoDate(date) {
    return date.toISOString().slice(0, 10);
}

function plusMonths(iso, months) {
    const [year, month, day] = iso.split("-").map(Number);
    const targetMonth = month - 1 + months;
    const targetYear = year + Math.floor(targetMonth / 12);
    const targetMonthIndex = targetMonth % 12;
    const lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
    return isoDate(new Date(Date.UTC(targetYear, targetMonthIndex, Math.min(day, lastDay))));
}

function periodsByBoundaries(boundaries, consumption = 10) {
    return boundaries.slice(0, -1).map((start, index) => ({
        start,
        end: isoDate(new Date(Date.parse(`${boundaries[index + 1]}T00:00:00Z`) - 86400000)),
        consumption
    }));
}

function monthlyPeriods(start, count, consumption = 10) {
    const boundaries = Array.from({ length: count + 1 }, (_, index) => plusMonths(start, index));
    return periodsByBoundaries(boundaries, consumption);
}

function bimonthlyPeriods(start, count, consumption = 10) {
    const boundaries = Array.from({ length: count + 1 }, (_, index) => plusMonths(start, index * 2));
    return periodsByBoundaries(boundaries, consumption);
}

function serviceFields(index, serviceNumber, tariff, periods) {
    const fields = {
        [`servicio_${index}`]: serviceNumber,
        [`tarifa_${index}`]: tariff,
        [`numeroFacturaciones_${index}`]: String(periods.length)
    };
    periods.forEach((period, periodIndex) => {
        const n = periodIndex + 1;
        fields[`fechaInicio_${index}_${n}`] = period.start || "";
        fields[`fechaFin_${index}_${n}`] = period.end || "";
        fields[`consumo_${index}_${n}`] = period.consumption === null ? "" : String(period.consumption);
        fields[`periodo_${index}_${n}`] = period.label || "";
    });
    return fields;
}

function fieldsFor(services, overrides = {}) {
    const serviceFields = { cantidadMedidores: String(services.length) };
    services.forEach((service, index) => {
        Object.assign(serviceFields, serviceFieldsFor(index + 1, service));
    });
    return {
        servicios: { ...serviceFields, ...overrides.servicios },
        superficieConstruida: overrides.superficieConstruida ?? "2000",
        numeroTrabajadores: overrides.numeroTrabajadores ?? "150"
    };
}

function serviceFieldsFor(index, service) {
    return serviceFields(index, service.number, service.tariff, service.periods);
}

function oneMonthlyService(periods = monthlyPeriods("2025-01-15", 12)) {
    return fieldsFor([{ number: "CFE-1", tariff: "1", periods }]);
}

test("valida 12 ciclos mensuales y calcula ambos indicadores", () => {
    const periods = monthlyPeriods("2025-01-15", 12, 10000);
    const resultado = calcularDesdeCampos({
        ...oneMonthlyService(periods),
        superficieConstruida: "2000",
        numeroTrabajadores: "150"
    });
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.inicio, "2025-01-15");
    assert.equal(resultado.fin, "2026-01-14");
    assert.equal(resultado.consumoAnual, 120000);
    assert.equal(resultado.porMetroCuadrado, 60);
    assert.equal(resultado.porTrabajador, 800);
});

test("valida seis ciclos bimestrales consecutivos", () => {
    const resultado = calcularDesdeCampos(fieldsFor([
        { number: "CFE-1", tariff: "GDBT", periods: bimonthlyPeriods("2025-01-15", 6, 20000) }
    ]));
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.consumoAnual, 120000);
});

test("acepta cortes internos distintos cuando la ventana común coincide", () => {
    const mensual = monthlyPeriods("2025-01-15", 12, 100);
    const bimestral = bimonthlyPeriods("2025-01-15", 6, 200);
    const resultado = calcularDesdeCampos(fieldsFor([
        { number: "CFE-1", tariff: "1", periods: mensual },
        { number: "CFE-2", tariff: "GDBT", periods: bimestral }
    ]));
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.consumoAnual, 2400);
});

test("rechaza un hueco de un día", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    periods[4].start = isoDate(new Date(Date.parse(`${periods[4].start}T00:00:00Z`) + 86400000));
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
    assert.match(resultado.razon, /hueco|no tiene exactamente/i);
});

test("rechaza periodos duplicados", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    periods[11] = { ...periods[10] };
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
});

test("rechaza periodos traslapados", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    periods[1].start = periods[0].end;
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
});

test("no prorratea un recibo que rebasa los límites de la ventana", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    periods[0].start = "2025-01-14";
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
});

test("no mezcla ventanas individuales distintas", () => {
    const resultado = calcularDesdeCampos(fieldsFor([
        { number: "CFE-1", tariff: "1", periods: monthlyPeriods("2025-01-15", 12) },
        { number: "CFE-2", tariff: "1", periods: monthlyPeriods("2025-01-16", 12) }
    ]));
    assert.equal(resultado.disponible, false);
});

test("selecciona la ventana común válida más reciente con más de 12 meses", () => {
    const resultado = calcularDesdeCampos(oneMonthlyService(monthlyPeriods("2024-01-15", 24)));
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.inicio, "2025-01-15");
    assert.equal(resultado.fin, "2026-01-14");
});

test("excluye periodos históricos sin fechas y no los mezcla en el anual", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    periods.push({ start: "", end: "", consumption: 900000, label: "Periodo histórico" });
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.consumoAnual, 120);
});

test("bloquea números CFE repetidos o vacíos", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    const repetidos = calcularDesdeCampos(fieldsFor([
        { number: "CFE-1", tariff: "1", periods },
        { number: " CFE-1 ", tariff: "1", periods }
    ]));
    assert.equal(repetidos.disponible, false);
    assert.match(repetidos.razon, /repetido/i);

    const vacio = calcularDesdeCampos(fieldsFor([
        { number: "", tariff: "1", periods }
    ]));
    assert.equal(vacio.disponible, false);
    assert.match(vacio.razon, /falta el número/i);
});

test("suma servicios con números CFE distintos", () => {
    const resultado = calcularDesdeCampos(fieldsFor([
        { number: "CFE-1", tariff: "1", periods: monthlyPeriods("2025-01-15", 12, 100) },
        { number: "CFE-2", tariff: "1", periods: monthlyPeriods("2025-01-15", 12, 200) }
    ]));
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.consumoAnual, 3600);
});

test("valida superficie y trabajadores vacíos, inválidos o iguales a cero de forma independiente", () => {
    const entrada = oneMonthlyService();
    for (const superficie of ["", "inválido", "0"]) {
        const resultado = calcularDesdeCampos({
            ...entrada,
            superficieConstruida: superficie,
            numeroTrabajadores: "150"
        });
        assert.equal(resultado.disponible, true);
        assert.equal(resultado.porMetroCuadrado, null);
        assert.equal(resultado.porTrabajador, 0.8);
    }

    for (const trabajadores of ["", "inválido", "0"]) {
        const resultado = calcularDesdeCampos({
            ...entrada,
            superficieConstruida: "2000",
            numeroTrabajadores: trabajadores
        });
        assert.equal(resultado.porMetroCuadrado, 0.06);
        assert.equal(resultado.porTrabajador, null);
    }
});

test("no genera indicador anual si falta el consumo o la cobertura", () => {
    const periods = monthlyPeriods("2025-01-15", 12);
    periods[3].consumption = null;
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
    assert.equal(resultado.consumoAnual, null);
    assert.equal(resultado.porMetroCuadrado, null);
    assert.equal(resultado.porTrabajador, null);
});

test("no inventa aniversario cuando el 29 de febrero no existe al año siguiente", () => {
    const periods = monthlyPeriods("2024-02-29", 12);
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
    assert.equal(resultado.consumoAnual, null);
});

test("conserva el 31 de enero como aniversario sin usar duraciones fijas", () => {
    const resultado = calcularDesdeCampos(oneMonthlyService(monthlyPeriods("2025-01-31", 12)));
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.fin, "2026-01-30");
});

test("recalcula con los campos vigentes después de cambiar los datos", () => {
    const entrada = oneMonthlyService();
    const inicial = calcularDesdeCampos(entrada);
    entrada.servicios.consumo_1_1 = "110";
    const actualizado = calcularDesdeCampos(entrada);
    assert.equal(actualizado.consumoAnual, inicial.consumoAnual + 100);
});

test("valida individualmente 12 periodos que suman 743 kWh y aplica la fórmula aprobada", () => {
    const periods = monthlyPeriods("2025-01-01", 12, 60);
    periods[11].consumption = 83;
    const resultado = calcularDesdeCampos({
        ...oneMonthlyService(periods),
        superficieConstruida: "1000"
    });
    assert.equal(resultado.disponible, true);
    assert.equal(resultado.consumoAnual, 743);
    assert.equal(resultado.porMetroCuadrado, 0.743);
    assert.equal(resultado.servicios[0].disponible, true);
    assert.equal(resultado.servicios[0].consumoAnual, 743);
    assert.equal(resultado.servicios[0].porMetroCuadrado, 0.743);
});

test("conserva el indicador individual si otro servicio impide consolidar la ventana común", () => {
    const completos = monthlyPeriods("2025-01-01", 12, 10);
    const resultado = calcularDesdeCampos(fieldsFor([
        { number: "CFE-1", tariff: "1", periods: completos },
        { number: "CFE-2", tariff: "1", periods: [] }
    ]));
    assert.equal(resultado.disponible, false);
    assert.match(resultado.razon, /servicio 2 no tiene exactamente 12 periodos/i);
    assert.equal(resultado.servicios[0].disponible, true);
    assert.equal(resultado.servicios[0].consumoAnual, 120);
    assert.equal(resultado.servicios[1].disponible, false);
});

test("el resultado individual informa el servicio y rechaza huecos sin prorratear", () => {
    const periods = monthlyPeriods("2025-01-01", 12, 10);
    periods[6].start = "2025-07-02";
    const resultado = calcularDesdeCampos(oneMonthlyService(periods));
    assert.equal(resultado.disponible, false);
    assert.equal(resultado.servicios[0].disponible, false);
    assert.match(resultado.servicios[0].razon, /hueco|no tiene exactamente/i);
    assert.equal(resultado.servicios[0].consumoAnual, null);
});

test("el indicador individual también valida periodos bimestrales", () => {
    const resultado = calcularDesdeCampos(fieldsFor([
        { number: "CFE-BIM", tariff: "GDBT", periods: bimonthlyPeriods("2025-01-01", 6, 20) }
    ]));
    assert.equal(resultado.servicios[0].disponible, true);
    assert.equal(resultado.servicios[0].consumoAnual, 120);
    assert.equal(resultado.servicios[0].porMetroCuadrado, 0.06);
});

test("superficie vacía, cero, negativa o inválida deja pendiente solo el indicador por superficie", () => {
    for (const superficie of ["", "0", "-5", "inválida"]) {
        const resultado = calcularDesdeCampos({
            ...oneMonthlyService(monthlyPeriods("2025-01-01", 12, 10)),
            superficieConstruida: superficie
        });
        assert.equal(resultado.disponible, true);
        assert.equal(resultado.servicios[0].disponible, true);
        assert.equal(resultado.servicios[0].consumoAnual, 120);
        assert.equal(resultado.servicios[0].porMetroCuadrado, null);
        assert.match(resultado.servicios[0].razonMetroCuadrado, /superficie/i);
    }
});
