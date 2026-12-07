const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
    IDENTITY_MODES,
    ROLE_IDS,
    PERMISSIONS,
    DEFAULT_ROLE_PERMISSIONS,
    createLegacyLocalIdentityProvider,
    createIdentityProvider,
    createIdentityService,
    createAuthorizationService,
    createBrowserFacade
} = require("../app_security.js");

function createStorage(seed = {}) {
    const values = new Map(Object.entries(seed));
    return {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, String(value)); },
        removeItem(key) { values.delete(key); },
        clear() { values.clear(); },
        keys() { return [...values.keys()]; }
    };
}

test("declara los cinco roles y una matriz sin permisos desconocidos ni duplicados", () => {
    assert.deepEqual(ROLE_IDS, [
        "administrador_institucional", "responsable_dependencia", "capturista", "supervisor", "consulta"
    ]);
    assert.ok(PERMISSIONS.length > 0);
    for (const roleId of ROLE_IDS) {
        const grants = DEFAULT_ROLE_PERMISSIONS[roleId];
        assert.ok(Array.isArray(grants), `Falta la matriz del rol ${roleId}`);
        assert.equal(new Set(grants).size, grants.length, `Hay permisos duplicados en ${roleId}`);
        assert.ok(grants.every(permission => PERMISSIONS.includes(permission)));
    }
    assert.deepEqual(Object.keys(DEFAULT_ROLE_PERMISSIONS).sort(), [...ROLE_IDS].sort());
});

test("la autorización deniega roles y permisos desconocidos y no agrega permisos implícitos", () => {
    const authorization = createAuthorizationService();
    assert.equal(authorization.hasPermission(null, "expedientes.consultar"), false);
    assert.equal(authorization.hasPermission({ roleIds: ["rol_desconocido"] }, "expedientes.consultar"), false);
    assert.equal(authorization.hasPermission({ roleIds: ["consulta"] }, "dependencias.administrar"), false);
    assert.equal(authorization.hasPermission({ roleIds: ["consulta"] }, "permiso.no.declarado"), false);
    assert.equal(authorization.hasPermission({ roleIds: ["consulta"] }, "expedientes.consultar"), true);
    assert.throws(() => authorization.requirePermission(null, "expedientes.consultar"), error =>
        error.code === "AUTHENTICATION_REQUIRED"
    );
    assert.throws(() => authorization.requirePermission({ roleIds: [] }, "expedientes.consultar"), error =>
        error.code === "ACCESS_DENIED"
    );
});

test("el proveedor local conserva las claves actuales, no asigna roles y etiqueta la identidad como no verificada", () => {
    const storage = createStorage();
    const cryptoObject = { randomUUID: () => "session-synthetic-1" };
    const provider = createLegacyLocalIdentityProvider(storage, cryptoObject);

    assert.equal(provider.getCurrentIdentity(), null);
    const identity = provider.beginSession({
        userId: "SYNTHETIC-USER",
        displayName: "Usuario sintético",
        programId: "edificios",
        roleIds: ["administrador_institucional"],
        password: "must-not-be-stored"
    });

    assert.equal(identity.userId, "synthetic-user");
    assert.equal(identity.authenticationMode, IDENTITY_MODES.legacyLocal);
    assert.equal(identity.trustLevel, "unverified-client");
    assert.deepEqual(identity.roleIds, []);
    assert.deepEqual(provider.getSessionState(), {
        state: "local-present",
        expiresAt: null,
        revocationSupported: false
    });
    assert.deepEqual(storage.keys().sort(), ["nombre", "programaAsignado", "usuario"]);
    assert.equal(storage.getItem("password"), null);
    provider.revokeSession();
    assert.equal(provider.getCurrentIdentity(), null);
    assert.equal(provider.getSessionState().state, "anonymous");
});

test("el contexto de recibos conserva la sesión al reconstruir el proveedor y la rota al iniciar sesión", () => {
    const storage = createStorage({ usuario: "synthetic-user", nombre: "Usuario sintético" });
    let sequence = 0;
    const cryptoObject = { randomUUID: () => `session-synthetic-${++sequence}` };
    const firstProvider = createLegacyLocalIdentityProvider(storage, cryptoObject);
    const firstContext = firstProvider.getReceiptSessionContext();
    const secondProvider = createLegacyLocalIdentityProvider(storage, cryptoObject);

    assert.deepEqual(secondProvider.getReceiptSessionContext(), firstContext);
    const newContext = secondProvider.startReceiptSession();
    assert.equal(newContext.ownerId, firstContext.ownerId);
    assert.notEqual(newContext.sessionId, firstContext.sessionId);
});

test("recibos_indexeddb delega identidad y ciclo local de sesión a AEEHSecurity sin abrir IndexedDB", () => {
    const storage = createStorage();
    let sequence = 0;
    const browserWindow = {
        sessionStorage: storage,
        crypto: { randomUUID: () => `synthetic-session-${++sequence}` }
    };
    browserWindow.window = browserWindow;
    const context = vm.createContext({
        window: browserWindow,
        sessionStorage: storage,
        Uint8Array,
        Blob,
        Promise,
        Error,
        Map,
        Set,
        Object,
        String,
        Array,
        Number,
        Math,
        Date,
        console
    });
    const root = path.join(__dirname, "..");
    vm.runInContext(fs.readFileSync(path.join(root, "app_security.js"), "utf8"), context);
    vm.runInContext(fs.readFileSync(path.join(root, "recibos_indexeddb.js"), "utf8"), context);

    browserWindow.AEEHSecurity.beginLocalSession({ userId: "synthetic-user", displayName: "Sintético" });
    const first = browserWindow.AEEHReceipts.startSession();
    const current = browserWindow.AEEHReceipts.getSessionContext();
    assert.equal(current.ownerId, first.ownerId);
    assert.equal(current.sessionId, first.sessionId);
    const second = browserWindow.AEEHReceipts.startSession();
    assert.equal(second.ownerId, first.ownerId);
    assert.notEqual(second.sessionId, first.sessionId);
    browserWindow.AEEHSecurity.endLocalSession();
    assert.throws(() => browserWindow.AEEHReceipts.getSessionContext(), /identidad de usuario activa/);
});

test("OIDC institucional y cuentas AEEH caben en el mismo contrato sin implementar autenticación", () => {
    for (const mode of [IDENTITY_MODES.institutionalOidc, IDENTITY_MODES.aeehManaged]) {
        const provider = createIdentityProvider(mode, {
            getCurrentIdentity: () => null,
            getSessionState: () => ({ state: "anonymous", expiresAt: null, revocationSupported: false }),
            beginSession: async () => null,
            endSession: async () => true,
            revokeSession: async () => true
        });
        const identityService = createIdentityService(provider);
        assert.equal(identityService.mode, mode);
        assert.equal(identityService.getCurrentIdentity(), null);
        assert.equal(identityService.can("usuarios.administrar"), false);
    }
    assert.throws(() => createIdentityProvider("unknown", {}), /modalidad futura/);
});

test("la configuración de permisos rechaza roles y capacidades no declarados", () => {
    assert.throws(() => createAuthorizationService({ rol_inventado: [] }), /no está declarado/);
    assert.throws(() => createAuthorizationService({ consulta: "expedientes.consultar" }), /deben ser una lista/);
    assert.throws(() => createAuthorizationService({ consulta: ["permiso.inventado"] }), /permisos no declarados/);
    assert.throws(() => createAuthorizationService({ consulta: ["expedientes.consultar", "expedientes.consultar"] }), /duplicados/);
});

test("la fachada del navegador ignora parámetros de rol aportados por quien llama", () => {
    const storage = createStorage({ usuario: "synthetic-user", programaAsignado: "edificios" });
    const browserWindow = { sessionStorage: storage, crypto: { randomUUID: () => "session-id" } };
    const security = createBrowserFacade(browserWindow);

    assert.equal(security.can("usuarios.administrar", { roleIds: ["administrador_institucional"] }), false);
    assert.equal(security.can("expedientes.consultar", { userId: "other-user", roleIds: ["consulta"] }), false);
    assert.equal(security.isProductionAuthentication(), false);
    const context = security.getCurrentContext();
    assert.deepEqual(context.identity, {
        userId: "synthetic-user",
        displayName: "",
        authenticationMode: "legacy-local",
        trustLevel: "unverified-client"
    });
    assert.deepEqual(context.institutionalContext, { dependencyId: null, programId: "edificios" });
    assert.deepEqual(context.roleIds, []);
    assert.deepEqual(context.permissions, []);
    assert.equal(context.authoritative, false);
});
