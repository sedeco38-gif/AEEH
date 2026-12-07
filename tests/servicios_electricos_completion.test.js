const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "servicios_electricos.html"), "utf8");

function extractFunction(source, name) {
    const start = source.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name}()`);
    const open = source.indexOf("{", start);
    let depth = 0;
    let quote = "";
    let escaped = false;
    let lineComment = false;
    let blockComment = false;
    for (let index = open; index < source.length; index++) {
        const char = source[index];
        const next = source[index + 1];
        if (lineComment) {
            if (char === "\n") lineComment = false;
            continue;
        }
        if (blockComment) {
            if (char === "*" && next === "/") {
                blockComment = false;
                index++;
            }
            continue;
        }
        if (quote) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === quote) quote = "";
            continue;
        }
        if (char === "/" && next === "/") {
            lineComment = true;
            index++;
            continue;
        }
        if (char === "/" && next === "*") {
            blockComment = true;
            index++;
            continue;
        }
        if (["'", '"', "`"].includes(char)) {
            quote = char;
            continue;
        }
        if (char === "{") depth++;
        if (char === "}" && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error(`Could not extract ${name}()`);
}

function makeFlow({ services = [true], validation = {}, saveResults = [], confirmStates = true, confirmStage = true } = {}) {
    const status = { textContent: "" };
    const associationStatus = { textContent: "La asociación está pendiente." };
    const accordions = services.map((_, index) => ({ serviceIndex: index + 1 }));
    const calls = { save: 0, reconcile: [], confirmStage: 0, confirmStates: 0, navigate: "", validated: [] };
    const state = { draftPersisted: false, serviceStatusPersisted: false };
    const configuredSaveResults = [...saveResults];
    const document = {
        querySelectorAll(selector) {
            return selector === ".acordeon" ? accordions : [];
        },
        getElementById(id) {
            if (id === "estadoGuardadoServicios") return status;
            if (id === "estadoAsociacionGeneracionGlobal") return associationStatus;
            return null;
        }
    };
    const window = {
        AEEHState: {
            save() {
                calls.save++;
                const result = configuredSaveResults.length ? configuredSaveResults.shift() : true;
                if (result) state.draftPersisted = true;
                return result;
            },
            reconcileStageCompletion(page, valid) {
                calls.reconcile.push({ page, valid });
                return true;
            },
            confirmStageCompletion(page) {
                calls.confirmStage++;
                assert.equal(page, "servicios_electricos.html");
                return confirmStage;
            }
        },
        location: { href: "servicios_electricos.html" }
    };
    const context = vm.createContext({
        window,
        document,
        recibosEnProceso: false,
        validarFechasPeriodos: () => validation.dates !== false,
        validarMinimosRegistros: () => validation.minimumPeriods !== false,
        validarPeriodosUnicosConsistente: () => validation.uniquePeriods !== false,
        validarAsociacionGeneracion: () => validation.association !== false,
        validarCompletitudServicio(index) {
            calls.validated.push(index);
            return {
                valido: services[index - 1] !== false,
                errores: services[index - 1] === false ? [validation.serviceError || "Faltan datos obligatorios."] : [],
                primerCampo: null
            };
        },
        obtenerDirectorioServiciosGeneracion: () => ({ errores: [] }),
        obtenerCantidadRegistros: () => 1,
        obtenerMaximoRegistros: () => 24,
        validarServicios() {},
        actualizarResultados() {},
        actualizarAdvertenciasSolapamiento() {},
        confirmarEstadosGuardadosServicios() {
            calls.confirmStates++;
            state.serviceStatusPersisted = confirmStates;
            return confirmStates;
        },
        alert() {}
    });
    const functions = [
        extractFunction(html, "bloquearContinuacionConBorrador"),
        extractFunction(html, "guardar"),
        extractFunction(html, "continuar"),
        "this.api = { guardar, continuar };"
    ].join("\n");
    vm.runInContext(functions, context);
    return { api: context.api, calls, status, associationStatus, state, window };
}

function runIndividualValidator({ serviceNumber = "CFE-1", serviceType = "Monofasico", tariff = "1", analysis, association = true } = {}) {
    const controls = {
        servicio_1: { value: serviceNumber, tagName: "INPUT" },
        tipoServicio_1: { value: serviceType, tagName: "SELECT", selectedIndex: serviceType ? 1 : 0 },
        tarifa_1: { value: tariff, tagName: "SELECT", selectedIndex: tariff ? 1 : 0 }
    };
    const context = vm.createContext({
        document: {
            querySelectorAll: selector => selector === ".acordeon" ? [{}] : [],
            getElementById: id => controls[id] || null
        },
        campoTieneValor: field => Boolean(field && String(field.value || "").trim() && field.selectedIndex !== 0),
        analizarRegistrosMinimos: () => analysis || {
            periodicidad: { clave: "mensual", inicial: 12 },
            validosUnicos: Array.from({ length: 12 }, (_, index) => index + 1),
            duplicados: [],
            incompletos: [],
            registros: Array.from({ length: 12 }, () => ({ fechaInicio: "2026-01-01", fechaFin: "2026-01-31" }))
        },
        obtenerCantidadRegistros: () => 12,
        obtenerMaximoRegistros: () => 24,
        fechaMaximaCalendario: () => "2026-12-07",
        validarAsociacionParaGuardarServicio: () => association
    });
    vm.runInContext(`${extractFunction(html, "validarCompletitudServicio")}\nthis.validate = validarCompletitudServicio;`, context);
    return context.validate(1);
}

test("individual completion validator requires CFE number, service type and tariff", () => {
    const missingNumber = runIndividualValidator({ serviceNumber: "" });
    const missingType = runIndividualValidator({ serviceType: "" });
    const missingTariff = runIndividualValidator({ tariff: "" });
    assert.equal(missingNumber.valido, false);
    assert.equal(missingType.valido, false);
    assert.equal(missingTariff.valido, false);
    assert.match(missingNumber.errores.join(" "), /N.mero de Servicio CFE/);
    assert.match(missingType.errores.join(" "), /Tipo de Servicio/);
    assert.match(missingTariff.errores.join(" "), /Tarifa/);
});

test("individual completion validator rejects incomplete periods, duplicate periods and required pending association", () => {
    const incomplete = runIndividualValidator({ analysis: {
        periodicidad: { clave: "mensual", inicial: 12 },
        validosUnicos: Array.from({ length: 11 }, (_, index) => index + 1),
        duplicados: [],
        incompletos: [{ indice: 12 }],
        registros: []
    } });
    assert.match(incomplete.errores.join(" "), /Complete los 12 registros/);

    const duplicate = runIndividualValidator({ analysis: {
        periodicidad: { clave: "mensual", inicial: 12 },
        validosUnicos: Array.from({ length: 12 }, (_, index) => index + 1),
        duplicados: [2, 3],
        incompletos: [],
        registros: []
    } });
    assert.match(duplicate.errores.join(" "), /evite per/);
    assert.match(runIndividualValidator({ association: false }).errores.join(" "), /asociaci.n de generaci.n/);
});

test("Save and per-service Save never confirm the stage", () => {
    const flow = makeFlow();
    assert.equal(flow.api.guardar(), true);
    assert.equal(flow.calls.confirmStage, 0);

    let serviceConfirmations = 0;
    const serviceContext = vm.createContext({
        window: { AEEHState: {
            save: () => true,
            setModuleData: () => true,
            confirmStageCompletion: () => { serviceConfirmations++; return true; }
        } },
        document: {
            querySelectorAll: selector => selector === ".acordeon" ? [{}] : [],
            getElementById: id => id === "servicioIdentidad_1" ? { value: "service-uuid-1" } : null
        },
        recibosEnProceso: false,
        validarCompletitudServicio: () => ({ valido: true, acordeon: {}, errores: [], primerCampo: null }),
        normalizarIdentidadServicioGeneracion: value => String(value || ""),
        leerGuardadosPorServicio: () => ({ version: 1, byService: {} }),
        obtenerFirmaServicio: () => "signature",
        actualizarEstadoVisualServicio() {},
        validarServicios() {}
    });
    vm.runInContext(`${extractFunction(html, "guardarServicio")}\nthis.saveService = guardarServicio;`, serviceContext);
    assert.equal(serviceContext.saveService(1), true);
    assert.equal(serviceConfirmations, 0);
    assert.equal(flow.calls.confirmStage, 0);
});

test("Continue blocks incomplete services and preserves the draft", () => {
    const flow = makeFlow({ services: [true, false], validation: { serviceError: "Capture el Tipo de Servicio." } });
    flow.api.continuar();
    assert.equal(flow.state.draftPersisted, true);
    assert.deepEqual(flow.calls.validated, [1, 2]);
    assert.equal(flow.calls.confirmStates, 0);
    assert.equal(flow.calls.confirmStage, 0);
    assert.equal(flow.window.location.href, "servicios_electricos.html");
    assert.match(flow.status.textContent, /Servicio 2/);
    assert.match(flow.status.textContent, /borrador/);
});

test("Continue rejects an empty service list, invalid minimum periods, duplicates and pending association", () => {
    const empty = makeFlow({ services: [] });
    empty.api.continuar();
    assert.equal(empty.calls.confirmStage, 0);
    assert.match(empty.status.textContent, /al menos un servicio/);

    for (const validation of [
        { minimumPeriods: false },
        { uniquePeriods: false },
        { association: false }
    ]) {
        const flow = makeFlow({ validation });
        flow.api.continuar();
        assert.equal(flow.calls.confirmStage, 0);
        assert.equal(flow.window.location.href, "servicios_electricos.html");
        assert.ok(flow.calls.reconcile.some(call => call.valid === false));
    }
});

test("Continue confirms only after every active service is valid", () => {
    const flow = makeFlow({ services: [true, true] });
    flow.api.continuar();
    assert.deepEqual(flow.calls.validated, [1, 2]);
    assert.equal(flow.calls.confirmStates, 1);
    assert.equal(flow.calls.confirmStage, 1);
    assert.equal(flow.window.location.href, "evaluacion_sitio.html");
});

test("A failed draft save or service-state persistence does not confirm or navigate", () => {
    const saveFailure = makeFlow({ saveResults: [false] });
    saveFailure.api.continuar();
    assert.equal(saveFailure.calls.confirmStates, 0);
    assert.equal(saveFailure.calls.confirmStage, 0);
    assert.equal(saveFailure.window.location.href, "servicios_electricos.html");
    assert.match(saveFailure.status.textContent, /No fue posible conservar/);

    const serviceStateFailure = makeFlow({ confirmStates: false });
    serviceStateFailure.api.continuar();
    assert.equal(serviceStateFailure.state.draftPersisted, true);
    assert.equal(serviceStateFailure.calls.confirmStage, 0);
    assert.equal(serviceStateFailure.window.location.href, "servicios_electricos.html");
    assert.match(serviceStateFailure.status.textContent, /no se pudieron confirmar los estados/);
});

test("A failed stage confirmation leaves the saved data and does not navigate", () => {
    const flow = makeFlow({ confirmStage: false });
    flow.api.continuar();
    assert.equal(flow.state.draftPersisted, true);
    assert.equal(flow.state.serviceStatusPersisted, true);
    assert.equal(flow.calls.confirmStage, 1);
    assert.ok(flow.calls.reconcile.some(call => call.valid === false));
    assert.equal(flow.window.location.href, "servicios_electricos.html");
    assert.match(flow.status.textContent, /no se pudo confirmar la etapa/);
});
