const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const appStateSource = fs.readFileSync(path.join(root, "app_state.js"), "utf8");
const censusSource = fs.readFileSync(path.join(root, "censo_carga.js"), "utf8");
const baselineSource = fs.readFileSync(path.join(root, "linea_base.html"), "utf8");

const categoryDefinitions = [
    ["iluminacion", "ILUMINACIÓN", ["cantidadLuminarios", "lamparasPorLuminario", "potenciaLamparaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["computo", "CÓMPUTO", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["fuerza", "FUERZA", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["aire_ac", "AIRE AC.", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["electrodomesticos", "ELECTRODOMESTICOS", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["voz_datos", "VOZ-DATOS Y VIDEOVIGILANCIA", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["equipos_personales", "EQUIPOS PERSONALES", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]],
    ["otros", "OTROS", ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"]]
];

function extractFunction(source, name) {
    const start = source.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `No se encontró ${name}()`);
    const open = source.indexOf("{", start);
    assert.notEqual(open, -1, `No se encontró el cuerpo de ${name}()`);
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
        if (char === "'" || char === '"' || char === "`") {
            quote = char;
            continue;
        }
        if (char === "{") depth++;
        if (char === "}" && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error(`No se pudo cerrar la función ${name}()`);
}

function makeCensusFixture({ reviewed = true, pendingLastOnly = false, equipmentPresent = false, incomplete = false } = {}) {
    const categoryReview = {};
    const sections = {};
    categoryDefinitions.forEach(([id], index) => {
        categoryReview[id] = {
            reviewed: pendingLastOnly ? index !== 7 : reviewed,
            equipmentPresent: index === 0 && equipmentPresent ? true : false
        };
        if (index === 0 && equipmentPresent) {
            const data = {
                cantidadLuminarios: "2",
                lamparasPorLuminario: "2",
                potenciaLamparaW: "10",
                horasSemanaLaboral: "40",
                horasFinSemana: "8"
            };
            if (incomplete) delete data.horasFinSemana;
            sections[id] = {
                present: true,
                rows: [{ id: "row-1", data, ...(incomplete ? { requiresCompletion: true } : {}) }]
            };
        }
    });
    return {
        serviceId: "service-1",
        categoryReview,
        sections,
        summary: { records: equipmentPresent && !incomplete ? 1 : 0, incomplete: incomplete ? 1 : 0 }
    };
}

function makeCensusStore(census = makeCensusFixture(), { addOrphans = false } = {}) {
    const services = { "service-1": census };
    const unassigned = [];
    if (addOrphans) {
        services["orphan-id"] = { sections: {}, categoryReview: {} };
        unassigned.push({ id: "pending-census", census: { sections: {}, categoryReview: {} } });
    }
    return { version: 1, services, unassigned };
}

function makeCensusValidator() {
    const sections = categoryDefinitions.map(([id, sheet, required]) => ({
        id,
        sheet,
        columns: [
            ...required.map(key => [key, key, key, "number"]),
            ["consumoAnualKwh", "consumoAnualKwh", "Consumo anual", "calculated"]
        ]
    }));
    const context = vm.createContext({
        CENSUS_DATA_KEY: "censosPorServicio",
        SECTIONS: sections,
        sectionById: new Map(sections.map(section => [section.id, section])),
        window: {},
        console
    });
    vm.runInContext([
        extractFunction(censusSource, "valuesForCensusRow"),
        extractFunction(censusSource, "requiredKeysForSection"),
        extractFunction(censusSource, "validatePersistedCensusForService"),
        extractFunction(censusSource, "validatePersistedCensusCompletion"),
        "this.validatePersistedCensusCompletion = validatePersistedCensusCompletion;"
    ].join("\n"), context);
    return censusStore => {
        context.window.AEEHState = {
            getModuleFields(modulePage) {
                return modulePage === "servicios_electricos.html"
                    ? { cantidadMedidores: "1", servicioIdentidad_1: "service-1" }
                    : {};
            },
            getModuleData(modulePage, dataKey) {
                if (modulePage === "servicios_electricos.html" && dataKey === "identidadesServicios") {
                    return { activeCount: 1, activeByIndex: { 1: "service-1" } };
                }
                if (modulePage === "censo_carga.html" && dataKey === "censosPorServicio") return censusStore;
                return null;
            }
        };
        return context.validatePersistedCensusCompletion();
    };
}

function makeBaselineCensusValidator() {
    const categories = categoryDefinitions.map(([id, nombre, requeridos]) => ({ id, nombre, requeridos }));
    const context = vm.createContext({ categoriasCensoBase: categories });
    vm.runInContext([
        extractFunction(baselineSource, "valoresFilaCensoBase"),
        extractFunction(baselineSource, "normalizarIdentidadServicioBase"),
        extractFunction(baselineSource, "leerCampoIdentidadServicioBase"),
        extractFunction(baselineSource, "validarDirectorioIdentidadesBase"),
        extractFunction(baselineSource, "auditarCensoServicioBase"),
        extractFunction(baselineSource, "validarCensosCapturados"),
        "this.validarCensosCapturados = validarCensosCapturados;"
    ].join("\n"), context);
    return censusStore => {
        const fields = vm.runInContext("new Map()", context);
        fields.set("id:cantidadMedidores", { value: "1" });
        fields.set("id:servicioIdentidad_1", { value: "service-1" });
        const services = {
            fields,
            moduleData: { identidadesServicios: { activeCount: 1, activeByIndex: { 1: "service-1" } } }
        };
        const census = { moduleData: { censosPorServicio: censusStore } };
        return context.validarCensosCapturados(census, services);
    };
}

function makeBaselineFinalizationValidator() {
    const categories = categoryDefinitions.map(([id, nombre, requeridos]) => ({ id, nombre, requeridos }));
    let periodsAreValid = true;
    const context = vm.createContext({
        categoriasCensoBase: categories,
        analizarRegistrosMinimosBase() {
            return {
                periodicidad: { clave: "mensual", inicial: 1 },
                validosUnicos: periodsAreValid ? [1] : [],
                incompletos: periodsAreValid ? [] : [{ indice: 1 }],
                duplicados: []
            };
        },
        normalizarPeriodoBase() { return ""; },
        resolverAsociacionGeneracionBase() { return { estado: "sin-generacion" }; }
    });
    vm.runInContext([
        extractFunction(baselineSource, "valoresFilaCensoBase"),
        extractFunction(baselineSource, "normalizarIdentidadServicioBase"),
        extractFunction(baselineSource, "leerCampoIdentidadServicioBase"),
        extractFunction(baselineSource, "validarDirectorioIdentidadesBase"),
        extractFunction(baselineSource, "auditarCensoServicioBase"),
        extractFunction(baselineSource, "validarCensosCapturados"),
        extractFunction(baselineSource, "validarReglasExplicitasDeFinalizacion"),
        "this.validarReglasExplicitasDeFinalizacion = validarReglasExplicitasDeFinalizacion;"
    ].join("\n"), context);
    return (censusStore, serviceCount = "1", validPeriods = true) => {
        periodsAreValid = validPeriods;
        const fields = vm.runInContext("new Map()", context);
        [
            ["id:cantidadMedidores", String(serviceCount)],
            ["id:servicioIdentidad_1", "service-1"],
            ["id:tarifa_1", "1"],
            ["id:numeroFacturaciones_1", "1"]
        ].forEach(([key, value]) => fields.set(key, { value }));
        const services = {
            fields,
            moduleData: { identidadesServicios: { activeCount: 1, activeByIndex: { 1: "service-1" } } }
        };
        const states = new Map([
            ["servicios_electricos.html", services],
            ["sistema_generacion.html", { fields: vm.runInContext("new Map()", context), moduleData: {} }],
            ["censo_carga.html", { fields: vm.runInContext("new Map()", context), moduleData: { censosPorServicio: censusStore } }]
        ]);
        return context.validarReglasExplicitasDeFinalizacion(states);
    };
}

class MemoryStorage {
    constructor(entries = []) {
        this.values = new Map(entries);
        this.writes = 0;
        this.failWrites = false;
        this.failKey = null;
    }
    getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
    setItem(key, value) {
        if (this.failWrites || key === this.failKey) throw new Error("Storage sintético en modo solo lectura");
        this.writes++;
        this.values.set(key, String(value));
    }
    removeItem(key) { this.values.delete(key); }
    clear() { this.values.clear(); }
}

function moduleKey(user, page) {
    return `aeeh.ui.${encodeURIComponent(user)}.${page.toLowerCase()}`;
}

function persistedState(storage, user, page) {
    return JSON.parse(storage.getItem(moduleKey(user, page)) || "{}");
}

function seedPersistedCensus(storage, censusStore, user = "synthetic") {
    const key = moduleKey(user, "censo_carga.html");
    const state = JSON.parse(storage.getItem(key));
    state.moduleData = { ...(state.moduleData || {}), censosPorServicio: censusStore };
    storage.values.set(key, JSON.stringify(state));
}

function saveState(storage, user, page, value) {
    storage.setItem(moduleKey(user, page), JSON.stringify(value));
}

const lineBaseDependencies = [
    "perfil_usuario.html", "datos_generales.html", "geolocalizacion.html",
    "informacion_tecnica.html", "sistema_generacion.html", "servicios_electricos.html",
    "evaluacion_sitio.html", "censo_carga.html"
];

function completedProgress(revision, dependencyRevisions = {}, completionRulesVersion) {
    return {
        version: 1,
        sessionId: "session-a",
        started: true,
        completed: true,
        revision,
        completedRevision: revision,
        dependencyRevisions,
        ...(completionRulesVersion === undefined ? {} : { completionRulesVersion })
    };
}

function seedApplication(storage, { censo = true, baseline = true, user = "synthetic", sessionId = "session-a" } = {}) {
    storage.setItem("usuario", user);
    storage.setItem("aeeh.receipts.sessionId", sessionId);
    const revisions = {
        "perfil_usuario.html": 1,
        "datos_generales.html": 1,
        "geolocalizacion.html": 1,
        "informacion_tecnica.html": 1,
        "sistema_generacion.html": 1,
        "servicios_electricos.html": 4,
        "evaluacion_sitio.html": 1,
        "censo_carga.html": 7,
        "linea_base.html": 11
    };
    Object.entries(revisions).forEach(([page, revision]) => {
        if (page === "censo_carga.html" || page === "linea_base.html") return;
        saveState(storage, user, page, {
            fields: [],
            stageProgress: { version: 1, sessionId, started: true, completed: false, revision, completedRevision: null, dependencyRevisions: {} }
        });
    });
    const censoDependencies = { "servicios_electricos.html": revisions["servicios_electricos.html"] };
    saveState(storage, user, "censo_carga.html", {
        fields: [],
        moduleData: { censosPorServicio: makeCensusStore() },
        stageProgress: censo
            ? completedProgress(revisions["censo_carga.html"], censoDependencies)
            : { version: 1, sessionId, started: true, completed: false, revision: revisions["censo_carga.html"], completedRevision: null, dependencyRevisions: {} }
    });
    const baselineDependencyRevisions = Object.fromEntries(lineBaseDependencies.map(page => [page, revisions[page]]));
    saveState(storage, user, "linea_base.html", {
        fields: [],
        stageProgress: baseline
            ? completedProgress(revisions["linea_base.html"], baselineDependencyRevisions)
            : { version: 1, sessionId, started: true, completed: false, revision: revisions["linea_base.html"], completedRevision: null, dependencyRevisions: {} }
    });
    storage.writes = 0;
    return revisions;
}

function makeButton(page, label) {
    const classes = new Set(["etapa"]);
    const button = {
        dataset: {},
        textContent: label,
        title: "",
        indicator: null,
        attrs: { onclick: `window.location.href='${page}'` },
        classList: {
            toggle(name, force) {
                const enabled = force === undefined ? !classes.has(name) : Boolean(force);
                if (enabled) classes.add(name);
                else classes.delete(name);
            },
            contains(name) { return classes.has(name); }
        },
        getAttribute(name) { return this.attrs[name] ?? null; },
        setAttribute(name, value) { this.attrs[name] = value; },
        querySelector() { return this.indicator; },
        appendChild(child) { this.indicator = child; return child; }
    };
    return button;
}

function makeApp(storage, { user = "synthetic", sessionId = "session-a", currentPage = "censo_carga.html" } = {}) {
    const buttons = [makeButton("censo_carga.html", "Censo de Carga"), makeButton("linea_base.html", "Línea Base")];
    const document = {
        body: {},
        querySelectorAll(selector) {
            if (selector === ".etapas .etapa") return buttons;
            return [];
        },
        createElement(tag) {
            return { tagName: tag.toUpperCase(), dataset: {}, className: "", textContent: "" };
        },
        addEventListener() {}
    };
    const window = {
        location: { pathname: `/${currentPage}`, href: `http://aeeh.test/${currentPage}` },
        addEventListener() {},
        setTimeout() { return 1; },
        clearTimeout() {}
    };
    class MutationObserverMock {
        constructor(callback) { this.callback = callback; }
        observe() {}
    }
    const context = vm.createContext({
        window,
        document,
        sessionStorage: storage,
        URL,
        MutationObserver: MutationObserverMock,
        Node: { ELEMENT_NODE: 1 },
        console: { warn() {}, error() {}, log() {} },
        setTimeout,
        clearTimeout
    });
    vm.runInContext(appStateSource, context);
    return { window, document, buttons, storage, user, sessionId };
}

function buttonFor(app, page) {
    return app.buttons.find(button => button.getAttribute("onclick").includes(page));
}

function assertButtonStatus(app, page, expected) {
    const button = buttonFor(app, page);
    assert.ok(button, `Falta el botón de etapa ${page}`);
    const label = button.indicator?.textContent || button.title;
    assert.match(label, new RegExp(expected, "i"));
    const isCurrent = app.window.location.pathname.toLowerCase().endsWith(page.toLowerCase());
    if (isCurrent) {
        assert.equal(button.getAttribute("aria-current"), "step");
    } else {
        assert.equal(button.classList.contains("completada"), expected === "Completado");
    }
    return button;
}

const validateCensus = makeCensusValidator();
const validateBaselineCensus = makeBaselineCensusValidator();
const validateBaselineFinalization = makeBaselineFinalizationValidator();

test("1. Censo histórico completado sin revisiones se invalida junto con Línea Base dependiente", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const invalidCensus = makeCensusFixture({ reviewed: false });
    const censusStore = makeCensusStore(invalidCensus);
    assert.ok(validateCensus(censusStore).length > 0);
    seedPersistedCensus(storage, censusStore);
    const dataBefore = persistedState(storage, "synthetic", "censo_carga.html");
    const app = makeApp(storage);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assert.equal(app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false), true);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assertButtonStatus(app, "linea_base.html", "En captura");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, false);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, false);
    const dataAfter = persistedState(storage, "synthetic", "censo_carga.html");
    assert.deepEqual(dataAfter.fields, dataBefore.fields);
    assert.deepEqual(dataAfter.moduleData, dataBefore.moduleData);
    assert.equal(dataAfter.stageProgress.revision, dataBefore.stageProgress.revision);
});

test("2. Siete revisiones y una pendiente invalidan las dos marcas históricas", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const store = makeCensusStore(makeCensusFixture({ pendingLastOnly: true }));
    assert.ok(validateCensus(store).some(issue => /falta una revisión explícita/i.test(issue)));
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assertButtonStatus(app, "linea_base.html", "En captura");
});

test("Generation dependency changes invalidate Services completion", () => {
    const storage = new MemoryStorage();
    seedApplication(storage, { censo: false, baseline: false });
    const app = makeApp(storage);

    assert.equal(app.window.AEEHState.confirmStageCompletion("servicios_electricos.html"), true);
    assert.equal(app.window.AEEHState.getStageProgress("servicios_electricos.html").status, "completado");
    assert.equal(app.window.AEEHState.setModuleData(
        "sistema_generacion.html",
        "cambioSintetico",
        "modalidad",
        { affectsCompletion: true }
    ), true);

    assert.equal(app.window.AEEHState.getStageProgress("servicios_electricos.html").status, "en-captura");
    assert.equal(persistedState(storage, "synthetic", "servicios_electricos.html").stageProgress.completed, false);
});

test("Failed Services validation invalidates an older completion", () => {
    const storage = new MemoryStorage();
    seedApplication(storage, { censo: false, baseline: false });
    const app = makeApp(storage);

    assert.equal(app.window.AEEHState.confirmStageCompletion("servicios_electricos.html"), true);
    assert.equal(app.window.AEEHState.getStageProgress("servicios_electricos.html").status, "completado");
    assert.equal(app.window.AEEHState.reconcileStageCompletion("servicios_electricos.html", false), true);
    assert.equal(app.window.AEEHState.getStageProgress("servicios_electricos.html").status, "en-captura");
    assert.equal(persistedState(storage, "synthetic", "servicios_electricos.html").stageProgress.completed, false);
});

test("3. Una fila manual incompleta impide conservar la completitud", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const store = makeCensusStore(makeCensusFixture({ equipmentPresent: true, incomplete: true }));
    assert.ok(validateCensus(store).some(issue => /faltan datos obligatorios/i.test(issue)));
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assertButtonStatus(app, "linea_base.html", "En captura");
});

test("4. Ocho declaraciones explícitas sin equipos conservan una confirmación válida", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const store = makeCensusStore(makeCensusFixture());
    assert.equal(validateCensus(store).length, 0);
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("censo_carga.html", true), true);
    assertButtonStatus(app, "censo_carga.html", "Completado");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, true);
});

test("5. Datos completos sin revisión explícita siguen pendientes", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const store = makeCensusStore(makeCensusFixture({ reviewed: false, equipmentPresent: true }));
    assert.ok(validateCensus(store).length > 0);
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, false);
});

test("6. Censo válido y confirmado conserva su marca y su estado visual tras reconciliar", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const store = makeCensusStore(makeCensusFixture({ equipmentPresent: true }));
    assert.equal(validateCensus(store).length, 0);
    assert.equal(validateBaselineFinalization(store).length, 0);
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("censo_carga.html", true), true);
    assertButtonStatus(app, "censo_carga.html", "Completado");
    const progress = persistedState(storage, "synthetic", "censo_carga.html").stageProgress;
    assert.equal(progress.completed, true);
    assert.equal(progress.completionRulesVersion, 1);
    assert.equal(progress.revision, 7);
});

test("7. Cambio funcional persistido invalida Censo y Línea Base dependiente", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const app = makeApp(storage);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("censo_carga.html", true), true);
    const priorRevision = persistedState(storage, "synthetic", "censo_carga.html").stageProgress.revision;
    const changedStore = makeCensusStore(makeCensusFixture({ reviewed: false }));
    assert.equal(app.window.AEEHState.setModuleData("censo_carga.html", "censosPorServicio", changedStore), true);
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.revision, priorRevision + 1);
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, false);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, false);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assertButtonStatus(app, "linea_base.html", "En captura");
});

test("8. Un Censo inválido no inventa completitud para una Línea Base sin marca", () => {
    const storage = new MemoryStorage();
    seedApplication(storage, { baseline: false });
    seedPersistedCensus(storage, makeCensusStore(makeCensusFixture({ reviewed: false })));
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, false);
    assertButtonStatus(app, "linea_base.html", "En captura");
});

test("9. Reparación técnica con affectsCompletion:false conserva la confirmación", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    seedPersistedCensus(storage, makeCensusStore(makeCensusFixture()));
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", true);
    const before = persistedState(storage, "synthetic", "censo_carga.html").stageProgress;
    const repaired = makeCensusStore(makeCensusFixture());
    repaired.services["service-1"].sections.otros = {
        present: true,
        rows: [{ id: "repaired-id", data: {} }]
    };
    assert.equal(app.window.AEEHState.setModuleData("censo_carga.html", "censosPorServicio", repaired, { affectsCompletion: false }), true);
    const after = persistedState(storage, "synthetic", "censo_carga.html").stageProgress;
    assert.equal(after.revision, before.revision);
    assert.equal(after.completed, true);
    assertButtonStatus(app, "censo_carga.html", "Completado");
});

test("10. Dos etapas válidas solo conservan sus marcas tras validación y confirmación", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const store = makeCensusStore(makeCensusFixture());
    assert.equal(validateCensus(store).length, 0);
    assert.equal(validateBaselineFinalization(store).length, 0);
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("censo_carga.html", true), true);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("linea_base.html", true), true);
    assertButtonStatus(app, "censo_carga.html", "Completado");
    assertButtonStatus(app, "linea_base.html", "Completado");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, true);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, true);
});

test("11. La reconciliación queda aislada por usuario y sesión", () => {
    const storageOne = new MemoryStorage();
    seedApplication(storageOne, { user: "user-one" });
    const appOne = makeApp(storageOne, { user: "user-one" });
    appOne.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assert.equal(persistedState(storageOne, "user-one", "censo_carga.html").stageProgress.completed, false);

    const storageTwo = new MemoryStorage();
    seedApplication(storageTwo, { user: "user-two" });
    const appTwo = makeApp(storageTwo, { user: "user-two" });
    assertButtonStatus(appTwo, "censo_carga.html", "En captura");
    assert.equal(persistedState(storageTwo, "user-two", "censo_carga.html").stageProgress.completed, true);

    const newSessionStorage = new MemoryStorage();
    seedApplication(newSessionStorage, { sessionId: "session-a" });
    newSessionStorage.setItem("aeeh.receipts.sessionId", "session-b");
    const newSessionApp = makeApp(newSessionStorage, { sessionId: "session-b" });
    assertButtonStatus(newSessionApp, "censo_carga.html", "En captura");
    assert.equal(persistedState(newSessionStorage, "synthetic", "censo_carga.html").stageProgress.completed, false);
});

test("12. La reconciliación persiste después de recrear la instancia de la aplicación", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    seedPersistedCensus(storage, makeCensusStore(makeCensusFixture({ reviewed: false })));
    const firstLoad = makeApp(storage);
    firstLoad.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    const secondLoad = makeApp(storage);
    assertButtonStatus(secondLoad, "censo_carga.html", "En captura");
    assertButtonStatus(secondLoad, "linea_base.html", "En captura");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, false);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, false);
});

test("13. Reconciliar de nuevo sin cambios no escribe metadatos repetidamente", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    seedPersistedCensus(storage, makeCensusStore(makeCensusFixture({ reviewed: false })));
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    const writesAfterFirst = storage.writes;
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assert.equal(storage.writes, writesAfterFirst);
});

test("14. La invalidación de Censo no altera el progreso de etapas ajenas", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    seedPersistedCensus(storage, makeCensusStore(makeCensusFixture({ reviewed: false })));
    const profileBefore = persistedState(storage, "synthetic", "perfil_usuario.html").stageProgress;
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assert.deepEqual(persistedState(storage, "synthetic", "perfil_usuario.html").stageProgress, profileBefore);
});

test("15. Un cambio de revisión en una dependencia invalida Línea Base", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("linea_base.html", true);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, true);
    assert.equal(app.window.AEEHState.setModuleData("censo_carga.html", "censosPorServicio", makeCensusStore(makeCensusFixture({ reviewed: false }))), true);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, false);
    assertButtonStatus(app, "linea_base.html", "En captura");
});

test("16. Censos huérfanos no bloquean las categorías activas válidas", () => {
    const store = makeCensusStore(makeCensusFixture({ equipmentPresent: true }), { addOrphans: true });
    assert.equal(validateCensus(store).length, 0);
    assert.equal(validateBaselineCensus(store).length, 0);
    assert.equal(validateBaselineFinalization(store).length, 0);
    const storage = new MemoryStorage();
    seedApplication(storage);
    seedPersistedCensus(storage, store);
    const app = makeApp(storage);
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", validateCensus(store).length === 0);
    assertButtonStatus(app, "censo_carga.html", "Completado");
});

test("17. La confirmación normal registra la versión estricta en Servicios, Censo y Línea Base", () => {
    const storage = new MemoryStorage();
    seedApplication(storage, { censo: false, baseline: false });
    const app = makeApp(storage);
    assert.equal(app.window.AEEHState.confirmStageCompletion("servicios_electricos.html"), true);
    assert.equal(app.window.AEEHState.confirmStageCompletion("censo_carga.html"), true);
    assert.equal(app.window.AEEHState.confirmStageCompletion("linea_base.html"), true);
    assert.equal(persistedState(storage, "synthetic", "servicios_electricos.html").stageProgress.completionRulesVersion, 1);
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completionRulesVersion, 1);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completionRulesVersion, 1);
    assert.equal(
        Object.hasOwn(persistedState(storage, "synthetic", "perfil_usuario.html").stageProgress, "completionRulesVersion"),
        false
    );
});

test("18. Un expediente sin servicios no puede conservar la completitud estricta del Censo", () => {
    const pending = validateBaselineFinalization(makeCensusStore(makeCensusFixture()), "0");
    assert.ok(pending.some(issue => issue.modulo === "Censo de Carga"));
    assert.ok(pending.some(issue => issue.modulo === "Servicios Eléctricos"));
});

test("19. Un fallo de escritura no presenta como completo un registro pendiente de reconciliar", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const key = moduleKey("synthetic", "censo_carga.html");
    const state = JSON.parse(storage.getItem(key));
    state.stageProgress.started = false;
    storage.values.set(key, JSON.stringify(state));
    storage.failWrites = true;
    const app = makeApp(storage);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, true);
});

test("20. La reconciliación se conecta a apertura, pageshow y validación final de ambos módulos", () => {
    assert.match(censusSource, /restoreProcessedData\(\);\s*reconcileHistoricalCensusCompletion\(\);/);
    assert.match(censusSource, /if \(event\.persisted\) reconcileHistoricalCensusCompletion\(\);/);
    assert.match(censusSource, /if \(pending\.length\) \{\s*window\.AEEHState\?\.reconcileStageCompletion\?\.\("censo_carga\.html", false\);/);
    assert.match(baselineSource, /function actualizarLineaBase\(\) \{\s*reconciliarCompletitudHistorica\(\);/);
    assert.match(baselineSource, /window\.AEEHState\?\.reconcileStageCompletion\?\.\("linea_base\.html", pendientes\.length === 0\);/);
    assert.match(appStateSource, /const completionRuleVersions = \{\s*"censo_carga\.html": 1,\s*"linea_base\.html": 1/);
});

test("21. Una validación propia fallida de Línea Base invalida solo Línea Base si Censo es válido", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const validStore = makeCensusStore(makeCensusFixture());
    seedPersistedCensus(storage, validStore);
    assert.equal(validateCensus(validStore).length, 0);
    const baselineIssues = validateBaselineFinalization(validStore, "1", false);
    assert.ok(baselineIssues.some(issue => issue.modulo.startsWith("Servicios")));
    assert.equal(baselineIssues.some(issue => issue.modulo === "Censo de Carga"), false);
    const app = makeApp(storage);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("censo_carga.html", true), true);
    assert.equal(app.window.AEEHState.reconcileStageCompletion("linea_base.html", false), true);
    assertButtonStatus(app, "censo_carga.html", "Completado");
    assertButtonStatus(app, "linea_base.html", "En captura");
    assert.equal(persistedState(storage, "synthetic", "censo_carga.html").stageProgress.completed, true);
    assert.equal(persistedState(storage, "synthetic", "linea_base.html").stageProgress.completed, false);
});

test("22. Censo inválido no reaparece como Línea Base completada si falla la escritura dependiente", () => {
    const storage = new MemoryStorage();
    seedApplication(storage);
    const censoState = persistedState(storage, "synthetic", "censo_carga.html");
    const lineaBaseState = persistedState(storage, "synthetic", "linea_base.html");
    censoState.stageProgress.completionRulesVersion = 1;
    censoState.stageProgress.completionValidationPassed = true;
    censoState.moduleData.censosPorServicio = makeCensusStore(makeCensusFixture({ reviewed: false }));
    lineaBaseState.stageProgress.completionRulesVersion = 1;
    lineaBaseState.stageProgress.completionValidationPassed = true;
    storage.values.set(moduleKey("synthetic", "censo_carga.html"), JSON.stringify(censoState));
    storage.values.set(moduleKey("synthetic", "linea_base.html"), JSON.stringify(lineaBaseState));
    storage.failKey = moduleKey("synthetic", "linea_base.html");

    const app = makeApp(storage);
    assertButtonStatus(app, "linea_base.html", "Completado");
    app.window.AEEHState.reconcileStageCompletion("censo_carga.html", false);
    assertButtonStatus(app, "censo_carga.html", "En captura");
    assertButtonStatus(app, "linea_base.html", "En captura");
});

