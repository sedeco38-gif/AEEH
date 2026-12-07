(() => {
    "use strict";

    const IDENTITY_MODES = Object.freeze({
        legacyLocal: "legacy-local",
        institutionalOidc: "institutional-oidc",
        aeehManaged: "aeeh-managed"
    });

    const ROLE_IDS = Object.freeze([
        "administrador_institucional",
        "responsable_dependencia",
        "capturista",
        "supervisor",
        "consulta"
    ]);

    const PERMISSIONS = Object.freeze([
        "expedientes.consultar",
        "expedientes.crear",
        "informacion.editar",
        "informacion_tecnica.capturar",
        "expedientes.revisar",
        "reportes.consultar",
        "usuarios.administrar",
        "dependencias.administrar",
        "auditoria.consultar"
    ]);

    // Matriz de referencia para diseño y pruebas. No representa permisos institucionales aprobados.
    const DEFAULT_ROLE_PERMISSIONS = Object.freeze({
        administrador_institucional: Object.freeze([
            "expedientes.consultar", "reportes.consultar",
            "usuarios.administrar", "dependencias.administrar", "auditoria.consultar"
        ]),
        responsable_dependencia: Object.freeze([
            "expedientes.consultar", "expedientes.crear", "informacion.editar",
            "informacion_tecnica.capturar", "expedientes.revisar", "reportes.consultar"
        ]),
        capturista: Object.freeze([
            "expedientes.consultar", "expedientes.crear", "informacion.editar",
            "informacion_tecnica.capturar", "reportes.consultar"
        ]),
        supervisor: Object.freeze([
            "expedientes.consultar", "expedientes.revisar", "reportes.consultar"
        ]),
        consulta: Object.freeze([
            "expedientes.consultar", "reportes.consultar"
        ])
    });

    const RECEIPT_SESSION_KEY = "aeeh.receipts.sessionId";

    class AEEHSecurityError extends Error {
        constructor(message, code, cause) {
            super(message, cause ? { cause } : undefined);
            this.name = "AEEHSecurityError";
            this.code = code;
        }
    }

    function normalizeUserId(value) {
        return String(value || "").trim().toLowerCase();
    }

    function createId(cryptoObject) {
        if (cryptoObject?.randomUUID) return cryptoObject.randomUUID();
        if (!cryptoObject?.getRandomValues) {
            throw new Error("Este navegador no permite generar identificadores seguros.");
        }

        const bytes = cryptoObject.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    function createLegacyLocalIdentityProvider(storage, cryptoObject) {
        if (!storage || typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
            throw new TypeError("Se requiere un adaptador de almacenamiento de sesión.");
        }

        function getCurrentIdentity() {
            const userId = normalizeUserId(storage.getItem("usuario"));
            if (!userId) return null;

            return Object.freeze({
                userId,
                displayName: String(storage.getItem("nombre") || ""),
                programId: String(storage.getItem("programaAsignado") || "") || null,
                dependencyId: null,
                roleIds: Object.freeze([]),
                authenticationMode: IDENTITY_MODES.legacyLocal,
                trustLevel: "unverified-client"
            });
        }

        function beginSession(identity) {
            const userId = normalizeUserId(identity?.userId);
            if (!userId) throw new Error("Se requiere un identificador local de usuario.");
            storage.setItem("usuario", userId);
            storage.setItem("nombre", String(identity?.displayName || ""));
            storage.setItem("programaAsignado", String(identity?.programId || ""));
            return getCurrentIdentity();
        }

        function setProgramContext(programId) {
            storage.setItem("programaAsignado", String(programId || ""));
            return getCurrentIdentity();
        }

        function getReceiptSessionContext() {
            const identity = getCurrentIdentity();
            if (!identity) {
                throw new Error("No hay una identidad de usuario activa para proteger los recibos.");
            }

            let sessionId = storage.getItem(RECEIPT_SESSION_KEY);
            if (!sessionId) {
                sessionId = createId(cryptoObject);
                storage.setItem(RECEIPT_SESSION_KEY, sessionId);
            }
            return { ownerId: identity.userId, sessionId };
        }

        function startReceiptSession() {
            const identity = getCurrentIdentity();
            if (!identity) {
                throw new Error("No hay una identidad de usuario activa para proteger los recibos.");
            }
            const sessionId = createId(cryptoObject);
            storage.setItem(RECEIPT_SESSION_KEY, sessionId);
            return { ownerId: identity.userId, sessionId };
        }

        function endSession() {
            storage.clear();
        }

        function revokeSession() {
            storage.clear();
            return true;
        }

        function getSessionState() {
            return Object.freeze({
                state: getCurrentIdentity() ? "local-present" : "anonymous",
                expiresAt: null,
                revocationSupported: false
            });
        }

        return Object.freeze({
            mode: IDENTITY_MODES.legacyLocal,
            getCurrentIdentity,
            getSessionState,
            beginSession,
            setProgramContext,
            getReceiptSessionContext,
            startReceiptSession,
            endSession,
            revokeSession
        });
    }

    function createIdentityProvider(mode, implementation) {
        if (!Object.values(IDENTITY_MODES).includes(mode) || mode === IDENTITY_MODES.legacyLocal) {
            throw new TypeError("La modalidad futura debe ser OIDC institucional o cuentas administradas por AEEH.");
        }
        ["getCurrentIdentity", "getSessionState", "beginSession", "endSession", "revokeSession"].forEach(method => {
            if (typeof implementation?.[method] !== "function") {
                throw new TypeError(`El proveedor de identidad debe implementar ${method}().`);
            }
        });
        return Object.freeze({ ...implementation, mode });
    }

    function createAuthorizationService(rolePermissions = DEFAULT_ROLE_PERMISSIONS) {
        Object.keys(rolePermissions || {}).forEach(roleId => {
            if (!ROLE_IDS.includes(roleId)) throw new TypeError(`El rol ${roleId} no está declarado.`);
        });
        const matrix = {};
        ROLE_IDS.forEach(roleId => {
            if (rolePermissions?.[roleId] !== undefined && !Array.isArray(rolePermissions[roleId])) {
                throw new TypeError(`Los permisos del rol ${roleId} deben ser una lista.`);
            }
            const candidate = Array.isArray(rolePermissions?.[roleId]) ? rolePermissions[roleId] : [];
            if (candidate.some(permission => !PERMISSIONS.includes(permission))) {
                throw new TypeError(`El rol ${roleId} contiene permisos no declarados.`);
            }
            if (new Set(candidate).size !== candidate.length) {
                throw new TypeError(`El rol ${roleId} contiene permisos duplicados.`);
            }
            matrix[roleId] = Object.freeze([...candidate]);
        });

        function permissionsFor(identity) {
            const roleIds = Array.isArray(identity?.roleIds) ? identity.roleIds : [];
            return Object.freeze([...new Set(roleIds.flatMap(roleId => matrix[roleId] || []))]);
        }

        function hasPermission(identity, permission) {
            if (!PERMISSIONS.includes(permission)) return false;
            return permissionsFor(identity).includes(permission);
        }

        function requirePermission(identity, permission) {
            if (!identity) {
                throw new AEEHSecurityError("Se requiere una identidad para solicitar esta capacidad.", "AUTHENTICATION_REQUIRED");
            }
            if (!hasPermission(identity, permission)) {
                throw new AEEHSecurityError("La capacidad solicitada no está autorizada.", "ACCESS_DENIED");
            }
            return true;
        }

        return Object.freeze({ hasPermission, requirePermission, permissionsFor });
    }

    function createIdentityService(provider, authorizationService = createAuthorizationService()) {
        if (!provider || typeof provider.getCurrentIdentity !== "function" ||
            typeof provider.getSessionState !== "function" ||
            typeof provider.beginSession !== "function" || typeof provider.endSession !== "function" ||
            typeof provider.revokeSession !== "function") {
            throw new TypeError("El proveedor de identidad no cumple el contrato requerido.");
        }

        return Object.freeze({
            mode: provider.mode,
            getCurrentIdentity: () => provider.getCurrentIdentity(),
            getSessionState: () => provider.getSessionState(),
            getPermissions: () => authorizationService.permissionsFor(provider.getCurrentIdentity()),
            beginSession: identity => provider.beginSession(identity),
            endSession: () => provider.endSession(),
            revokeSession: () => provider.revokeSession(),
            can: permission => authorizationService.hasPermission(provider.getCurrentIdentity(), permission),
            requirePermission: permission => authorizationService.requirePermission(provider.getCurrentIdentity(), permission)
        });
    }

    function createBrowserFacade(browserWindow) {
        const provider = createLegacyLocalIdentityProvider(browserWindow.sessionStorage, browserWindow.crypto);
        const identityService = createIdentityService(provider);
        return Object.freeze({
            identityModes: IDENTITY_MODES,
            roles: ROLE_IDS,
            permissions: PERMISSIONS,
            SecurityError: AEEHSecurityError,
            rolePermissions: DEFAULT_ROLE_PERMISSIONS,
            createIdentityProvider,
            createIdentityService,
            createAuthorizationService,
            getCurrentIdentity: identityService.getCurrentIdentity,
            getSessionState: identityService.getSessionState,
            getCurrentContext() {
                const currentIdentity = identityService.getCurrentIdentity();
                return Object.freeze({
                    identity: currentIdentity ? Object.freeze({
                        userId: currentIdentity.userId,
                        displayName: currentIdentity.displayName,
                        authenticationMode: currentIdentity.authenticationMode,
                        trustLevel: currentIdentity.trustLevel
                    }) : null,
                    institutionalContext: currentIdentity ? Object.freeze({
                        dependencyId: currentIdentity.dependencyId || null,
                        programId: currentIdentity.programId || null
                    }) : null,
                    roleIds: Object.freeze(currentIdentity?.roleIds ? [...currentIdentity.roleIds] : []),
                    permissions: identityService.getPermissions(),
                    session: identityService.getSessionState(),
                    source: IDENTITY_MODES.legacyLocal,
                    authoritative: false
                });
            },
            beginLocalSession: identity => identityService.beginSession(identity),
            setLocalProgramContext: programId => provider.setProgramContext(programId),
            getReceiptSessionContext: () => provider.getReceiptSessionContext(),
            startReceiptSession: () => provider.startReceiptSession(),
            endLocalSession: () => identityService.endSession(),
            revokeLocalSession: () => identityService.revokeSession(),
            can: permission => identityService.can(permission),
            requirePermission: permission => identityService.requirePermission(permission),
            isProductionAuthentication: () => false
        });
    }

    const api = Object.freeze({
        IDENTITY_MODES,
        AEEHSecurityError,
        ROLE_IDS,
        PERMISSIONS,
        DEFAULT_ROLE_PERMISSIONS,
        createLegacyLocalIdentityProvider,
        createIdentityProvider,
        createAuthorizationService,
        createIdentityService,
        createBrowserFacade
    });

    if (typeof module === "object" && module.exports) module.exports = api;
    if (typeof window !== "undefined" && window.sessionStorage) {
        window.AEEHSecurity = createBrowserFacade(window);
    }
})();
