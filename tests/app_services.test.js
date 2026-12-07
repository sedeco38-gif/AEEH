const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
    SERVICE_CONTRACTS,
    AEEHServiceError,
    createInMemoryAdapter,
    createApiAdapter
} = require("../app_services.js");

function fakeServices() {
    const calls = [];
    const services = {};
    Object.entries(SERVICE_CONTRACTS).forEach(([serviceName, methods]) => {
        services[serviceName] = {};
        methods.forEach(method => {
            services[serviceName][method] = (...args) => {
                calls.push({ serviceName, method, args });
                if (serviceName === "expedientes" && method === "update") {
                    throw new Error("API synthetic failure");
                }
                return { serviceName, method, args };
            };
        });
    });
    return { services, calls };
}

test("el adaptador en memoria exige modo sintético y no acepta fixtures no marcados", () => {
    assert.throws(() => createInMemoryAdapter(), error =>
        error instanceof AEEHServiceError && error.code === "SYNTHETIC_MODE_REQUIRED"
    );
    assert.throws(() => createInMemoryAdapter({ mode: "synthetic", fixtures: { users: [{ id: "user-1" }] } }), error =>
        error instanceof AEEHServiceError && error.code === "SYNTHETIC_DATA_REQUIRED"
    );
});

test("el adaptador sintético conserva sus datos solo en memoria y los aísla entre instancias", () => {
    const security = {
        getCurrentIdentity: () => null,
        getSessionState: () => ({ state: "anonymous" }),
        beginLocalSession: () => null,
        endLocalSession: () => true,
        revokeLocalSession: () => true,
        can: () => false,
        requirePermission: () => { throw new Error("ACCESS_DENIED"); }
    };
    const first = createInMemoryAdapter({ mode: "synthetic", security });
    const created = first.expedientes.create({ id: "synthetic-case-1", synthetic: true, name: "Prueba aislada" });
    assert.equal(created.name, "Prueba aislada");
    assert.equal(first.expedientes.get("synthetic-case-1").id, "synthetic-case-1");

    const second = createInMemoryAdapter({ mode: "synthetic", security });
    assert.equal(second.expedientes.get("synthetic-case-1"), null);
    assert.equal(first.authorization.can("expedientes.consultar"), false);
    assert.equal(first.mode, "synthetic-memory");
});

test("el adaptador sintético rechaza escrituras que no llevan la marca de datos sintéticos", () => {
    const adapter = createInMemoryAdapter({
        mode: "synthetic",
        security: { getCurrentIdentity: () => null, getSessionState: () => ({ state: "anonymous" }), beginLocalSession: () => null, endLocalSession: () => true, revokeLocalSession: () => true, can: () => false, requirePermission: () => { throw new Error("ACCESS_DENIED"); } }
    });
    assert.throws(() => adapter.expedientes.create({ id: "possibly-real" }), error =>
        error instanceof AEEHServiceError && error.code === "SYNTHETIC_DATA_REQUIRED"
    );
});

test("el adaptador API exige el contrato completo y propaga errores sin fallback local", () => {
    const { services, calls } = fakeServices();
    const api = createApiAdapter(services);
    assert.equal(api.mode, "api");
    assert.deepEqual(api.expedientes.get("case-1"), {
        serviceName: "expedientes", method: "get", args: ["case-1"]
    });
    assert.equal(calls.length, 1);
    assert.throws(() => api.expedientes.update({ id: "case-2" }), /API synthetic failure/);
    assert.throws(() => createApiAdapter({ auth: {} }), /no cumple su contrato/);
});

test("los contratos no dependen de un motor de base de datos ni realizan llamadas HTTP", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "app_services.js"), "utf8");
    assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|indexedDB)\s*\(/);
    assert.doesNotMatch(source, /require\(["'](?:pg|mongodb|mysql2|sequelize|mongoose)["']\)/);
    for (const serviceName of ["auth", "users", "authorization", "expedientes", "inmuebles", "censo", "lineaBase", "media", "audit"]) {
        assert.ok(SERVICE_CONTRACTS[serviceName], `Falta el contrato ${serviceName}`);
    }
});
