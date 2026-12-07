(() => {
    "use strict";

    const SERVICE_CONTRACTS = Object.freeze({
        auth: Object.freeze(["getCurrentIdentity", "getSessionState", "beginSession", "endSession", "revokeSession"]),
        users: Object.freeze(["list", "get", "save", "remove"]),
        authorization: Object.freeze(["can", "requirePermission"]),
        expedientes: Object.freeze(["list", "get", "create", "update", "archive"]),
        inmuebles: Object.freeze(["getByExpediente", "save"]),
        censo: Object.freeze(["getByService", "saveByService"]),
        lineaBase: Object.freeze(["get", "save"]),
        media: Object.freeze(["list", "upload", "get", "remove"]),
        audit: Object.freeze(["append", "list"])
    });

    class AEEHServiceError extends Error {
        constructor(message, code = "SERVICE_ERROR", cause) {
            super(message, cause ? { cause } : undefined);
            this.name = "AEEHServiceError";
            this.code = code;
        }
    }

    function cloneValue(value) {
        if (value === null || typeof value !== "object") return value;
        if (typeof Blob !== "undefined" && value instanceof Blob) return value;
        if (value instanceof Uint8Array) return new Uint8Array(value);
        if (Array.isArray(value)) return value.map(cloneValue);
        const copy = {};
        Object.keys(value).forEach(key => { copy[key] = cloneValue(value[key]); });
        return copy;
    }

    function createCollection(initialRecords = []) {
        const records = new Map();
        initialRecords.forEach(record => {
            if (!record || record.synthetic !== true) {
                throw new AEEHServiceError("El adaptador local solo acepta fixtures marcados como sintéticos.", "SYNTHETIC_DATA_REQUIRED");
            }
            if (record.id === undefined || record.id === null) {
                throw new AEEHServiceError("Cada fixture sintético requiere un id estable.", "INVALID_RECORD");
            }
            records.set(String(record.id), cloneValue(record));
        });

        return Object.freeze({
            list(filter = {}) {
                return [...records.values()]
                    .filter(record => Object.entries(filter || {}).every(([key, value]) => record[key] === value))
                    .map(cloneValue);
            },
            get(id) {
                const record = records.get(String(id));
                return record === undefined ? null : cloneValue(record);
            },
            save(record) {
                if (!record || record.synthetic !== true) {
                    throw new AEEHServiceError("El adaptador local solo acepta registros marcados como sintéticos.", "SYNTHETIC_DATA_REQUIRED");
                }
                if (!record || record.id === undefined || record.id === null || String(record.id) === "") {
                    throw new AEEHServiceError("El registro sintético requiere un id estable.", "INVALID_RECORD");
                }
                records.set(String(record.id), cloneValue(record));
                return cloneValue(record);
            },
            remove(id) {
                return records.delete(String(id));
            }
        });
    }

    function createInMemoryAdapter({ mode, fixtures = {}, security = null } = {}) {
        if (mode !== "synthetic") {
            throw new AEEHServiceError(
                "El adaptador en memoria solo admite datos sintéticos y nunca es un modo de producción.",
                "SYNTHETIC_MODE_REQUIRED"
            );
        }

        const stores = {
            users: createCollection(fixtures.users),
            expedientes: createCollection(fixtures.expedientes),
            inmuebles: createCollection(fixtures.inmuebles),
            census: createCollection(fixtures.census),
            baselines: createCollection(fixtures.baselines),
            media: createCollection(fixtures.media),
            audit: createCollection(fixtures.audit)
        };

        function requiredSecurity() {
            if (!security) throw new AEEHServiceError("El servicio de identidad sintética no está configurado.", "IDENTITY_UNAVAILABLE");
            return security;
        }

        let auditSequence = 0;

        const adapter = {
            mode: "synthetic-memory",
            auth: Object.freeze({
                getCurrentIdentity: () => requiredSecurity().getCurrentIdentity(),
                getSessionState: () => requiredSecurity().getSessionState(),
                beginSession: identity => requiredSecurity().beginLocalSession(identity),
                endSession: () => requiredSecurity().endLocalSession(),
                revokeSession: () => requiredSecurity().revokeLocalSession()
            }),
            users: Object.freeze({
                list: filter => stores.users.list(filter),
                get: id => stores.users.get(id),
                save: record => stores.users.save(record),
                remove: id => stores.users.remove(id)
            }),
            authorization: Object.freeze({
                can: permission => requiredSecurity().can(permission),
                requirePermission: permission => requiredSecurity().requirePermission(permission)
            }),
            expedientes: Object.freeze({
                list: filter => stores.expedientes.list(filter),
                get: id => stores.expedientes.get(id),
                create: record => stores.expedientes.save(record),
                update: record => stores.expedientes.save(record),
                archive(id) {
                    const record = stores.expedientes.get(id);
                    if (!record) return null;
                    record.archived = true;
                    return stores.expedientes.save(record);
                }
            }),
            inmuebles: Object.freeze({
                getByExpediente: expedienteId => stores.inmuebles.list({ expedienteId })[0] || null,
                save: record => stores.inmuebles.save(record)
            }),
            censo: Object.freeze({
                getByService: (expedienteId, serviceId) => stores.census.list({ expedienteId, serviceId }),
                saveByService(record) {
                    if (!record || !record.id) {
                        throw new AEEHServiceError("El registro de Censo sintético requiere un id estable.", "INVALID_RECORD");
                    }
                    return stores.census.save(record);
                }
            }),
            lineaBase: Object.freeze({
                get: expedienteId => stores.baselines.get(expedienteId),
                save: record => stores.baselines.save(record)
            }),
            media: Object.freeze({
                list: filter => stores.media.list(filter),
                upload: record => stores.media.save(record),
                get: id => stores.media.get(id),
                remove: id => stores.media.remove(id)
            }),
            audit: Object.freeze({
                append: event => stores.audit.save({
                    ...event,
                    id: event?.id || `synthetic-audit-${++auditSequence}`,
                    synthetic: true
                }),
                list: filter => stores.audit.list(filter)
            })
        };

        return Object.freeze(adapter);
    }

    function createApiAdapter(apiServices) {
        if (!apiServices || typeof apiServices !== "object") {
            throw new TypeError("Se requiere un conjunto de servicios API inyectado.");
        }

        const adapter = { mode: "api" };
        Object.entries(SERVICE_CONTRACTS).forEach(([serviceName, methods]) => {
            const implementation = apiServices[serviceName];
            if (!implementation || methods.some(method => typeof implementation[method] !== "function")) {
                throw new TypeError(`El servicio API ${serviceName} no cumple su contrato.`);
            }
            const service = {};
            methods.forEach(method => {
                service[method] = (...args) => implementation[method](...args);
            });
            adapter[serviceName] = Object.freeze(service);
        });
        return Object.freeze(adapter);
    }

    const api = Object.freeze({
        SERVICE_CONTRACTS,
        AEEHServiceError,
        createInMemoryAdapter,
        createApiAdapter
    });

    if (typeof module === "object" && module.exports) module.exports = api;
    if (typeof window !== "undefined") window.AEEHServices = api;
})();
