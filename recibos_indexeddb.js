(() => {
    const databaseName = "aeeh-service-receipts";
    const databaseVersion = 1;
    const storeName = "receipts";
    const maxFileBytes = 5 * 1024 * 1024;
    const maxExpedienteBytes = 100 * 1024 * 1024;
    let databasePromise = null;
    let writeQueue = Promise.resolve();

    function createId() {
        if (window.crypto?.randomUUID) return window.crypto.randomUUID();
        if (!window.crypto?.getRandomValues) {
            throw new Error("Este navegador no permite generar identificadores seguros.");
        }

        const bytes = window.crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    function getSessionContext() {
        let ownerId;
        let sessionId;

        try {
            const context = window.AEEHSecurity?.getReceiptSessionContext?.();
            ownerId = String(context?.ownerId || "").trim().toLowerCase();
            if (!ownerId) {
                throw new Error("No hay una identidad de usuario activa para proteger los recibos.");
            }
            sessionId = String(context.sessionId || "");
            if (!sessionId) throw new Error("No hay una sesión de recibos activa.");
        } catch (error) {
            if (error instanceof Error && error.message.includes("identidad de usuario")) throw error;
            throw new Error("No fue posible establecer la identidad segura de esta sesión.", { cause: error });
        }

        return { ownerId, sessionId };
    }

    function startSession() {
        let ownerId;
        try {
            const context = window.AEEHSecurity?.startReceiptSession?.();
            ownerId = String(context?.ownerId || "").trim().toLowerCase();
            if (!ownerId) throw new Error("No hay una identidad de usuario activa para proteger los recibos.");
            const sessionId = String(context.sessionId || "");
            if (!sessionId) throw new Error("No hay una sesión de recibos activa.");
            return { ownerId, sessionId };
        } catch (error) {
            if (error instanceof Error && error.message.includes("identidad de usuario")) throw error;
            throw new Error("No fue posible iniciar una sesi\u00f3n segura para los recibos.", { cause: error });
        }
    }

    function assertCurrentContext(expected) {
        const current = getSessionContext();
        if (current.ownerId !== expected.ownerId || current.sessionId !== expected.sessionId) {
            throw new Error("La sesi\u00f3n de recibos cambi\u00f3; vuelva a intentar la operaci\u00f3n.");
        }
        return current;
    }

    function assertRequestedSession(context, requestedSessionId) {
        if (requestedSessionId !== undefined && requestedSessionId !== null &&
            requestedSessionId !== context.sessionId) {
            throw new Error("El recibo no pertenece a la sesi\u00f3n activa.");
        }
    }

    function normalizeStorageError(error) {
        if (error?.name === "QuotaExceededError") {
            return new Error("Se alcanzó la cuota de almacenamiento disponible para los recibos.", { cause: error });
        }
        return error instanceof Error ? error : new Error("No fue posible acceder al almacenamiento de recibos.");
    }

    function openDatabase() {
        if (databasePromise) return databasePromise;
        if (!window.indexedDB) {
            return Promise.reject(new Error("IndexedDB no está disponible en este navegador."));
        }

        databasePromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = window.indexedDB.open(databaseName, databaseVersion);
            } catch (error) {
                reject(normalizeStorageError(error));
                return;
            }

            request.onupgradeneeded = () => {
                const database = request.result;
                if (!database.objectStoreNames.contains(storeName)) {
                    const store = database.createObjectStore(storeName, {
                        keyPath: ["ownerId", "sessionId", "serviceId", "periodId"]
                    });
                    store.createIndex("byOwner", "ownerId", { unique: false });
                    store.createIndex("byOwnerSession", ["ownerId", "sessionId"], { unique: false });
                    store.createIndex("byDocumentId", "documentId", { unique: true });
                }
            };

            request.onsuccess = () => {
                const database = request.result;
                database.onversionchange = () => {
                    database.close();
                    databasePromise = null;
                };
                resolve(database);
            };

            request.onerror = () => {
                databasePromise = null;
                reject(normalizeStorageError(request.error));
            };

            request.onblocked = () => {
                databasePromise = null;
                reject(new Error("La base de datos de recibos está bloqueada por otra página."));
            };
        });

        return databasePromise;
    }

    function metadataOnly(record) {
        if (!record) return null;
        const { blob, ...metadata } = record;
        return metadata;
    }

    function readByIndex(indexName, query) {
        return openDatabase().then(database => new Promise((resolve, reject) => {
            const records = [];
            let transaction;
            try {
                transaction = database.transaction(storeName, "readonly");
                const request = transaction.objectStore(storeName)
                    .index(indexName)
                    .openCursor(window.IDBKeyRange.only(query));

                request.onsuccess = () => {
                    const cursor = request.result;
                    if (!cursor) return;
                    records.push(metadataOnly(cursor.value));
                    cursor.continue();
                };
                request.onerror = () => reject(normalizeStorageError(request.error));
                transaction.oncomplete = () => resolve(records);
                transaction.onabort = () => reject(normalizeStorageError(transaction.error));
                transaction.onerror = () => reject(normalizeStorageError(transaction.error));
            } catch (error) {
                reject(normalizeStorageError(error));
            }
        }));
    }

    async function listOwnerRecords() {
        return listSessionRecords();
    }

    async function listSessionRecords() {
        const context = getSessionContext();
        const records = await readByIndex("byOwnerSession", [context.ownerId, context.sessionId]);
        assertCurrentContext(context);
        return records;
    }

    async function getReceipt(serviceId, periodId, sessionIdOverride) {
        const context = getSessionContext();
        assertRequestedSession(context, sessionIdOverride);
        const database = await openDatabase();
        assertCurrentContext(context);

        return new Promise((resolve, reject) => {
            let transaction;
            try {
                transaction = database.transaction(storeName, "readonly");
                const request = transaction.objectStore(storeName)
                    .get([context.ownerId, context.sessionId, String(serviceId), String(periodId)]);
                let record = null;
                request.onsuccess = () => {
                    record = metadataOnly(request.result);
                };
                request.onerror = () => reject(normalizeStorageError(request.error));
                transaction.oncomplete = () => {
                    try {
                        assertCurrentContext(context);
                        resolve(record);
                    } catch (error) {
                        reject(error);
                    }
                };
                transaction.onabort = () => reject(normalizeStorageError(transaction.error));
                transaction.onerror = () => reject(normalizeStorageError(transaction.error));
            } catch (error) {
                reject(normalizeStorageError(error));
            }
        });
    }

    async function getReceiptBlob({ serviceId, periodId, documentId, sessionId }) {
        const context = getSessionContext();
        assertRequestedSession(context, sessionId);
        const database = await openDatabase();
        assertCurrentContext(context);

        return new Promise((resolve, reject) => {
            let transaction;
            let result = null;
            try {
                transaction = database.transaction(storeName, "readonly");
                const request = transaction.objectStore(storeName)
                    .get([context.ownerId, context.sessionId, String(serviceId), String(periodId)]);
                request.onsuccess = () => {
                    const record = request.result;
                    if (record && record.documentId === documentId) result = record;
                };
                request.onerror = () => reject(normalizeStorageError(request.error));
                transaction.oncomplete = () => {
                    try {
                        assertCurrentContext(context);
                    } catch (error) {
                        reject(error);
                        return;
                    }
                    if (!result) {
                        reject(new Error("El recibo ya no está disponible en esta sesión."));
                        return;
                    }
                    resolve({ metadata: metadataOnly(result), blob: result.blob });
                };
                transaction.onabort = () => reject(normalizeStorageError(transaction.error));
                transaction.onerror = () => reject(normalizeStorageError(transaction.error));
            } catch (error) {
                reject(normalizeStorageError(error));
            }
        });
    }

    async function readSignature(file) {
        const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
        const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 2048)).arrayBuffer());
        const extension = file.name.split(".").pop()?.toLowerCase() || "";
        const mimeType = String(file.type || "").trim().toLowerCase();
        const startsWith = (bytes, signature) => signature.every((value, index) => bytes[index] === value);
        const headerText = new TextDecoder().decode(head);
        const footerText = new TextDecoder().decode(tail);

        if (extension === "pdf" && mimeType === "application/pdf" &&
            headerText.includes("%PDF-") && footerText.includes("%%EOF")) {
            return "application/pdf";
        }

        const isJpeg = (extension === "jpg" || extension === "jpeg") &&
            mimeType === "image/jpeg" &&
            startsWith(head, [0xff, 0xd8, 0xff]);
        if (isJpeg) return "image/jpeg";

        const isPng = extension === "png" && mimeType === "image/png" &&
            startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        if (isPng) return "image/png";

        throw new Error("El formato, la extensión, el MIME o la firma del archivo no coinciden. Use un PDF, JPG o PNG válido.");
    }

    async function validateFile(file) {
        if (!file || typeof file.slice !== "function") {
            throw new Error("Seleccione un archivo válido.");
        }
        if (!file.size) throw new Error("El archivo está vacío.");
        if (file.size > maxFileBytes) throw new Error("El tamaño máximo permitido por recibo es de 5 MB.");

        const mimeType = await readSignature(file);
        if (mimeType.startsWith("image/")) {
            if (typeof createImageBitmap === "function") {
                let bitmap;
                try {
                    bitmap = await createImageBitmap(file);
                    if (!bitmap.width || !bitmap.height) throw new Error("La imagen no tiene dimensiones válidas.");
                } catch (error) {
                    throw new Error("El archivo no contiene una imagen decodificable.", { cause: error });
                } finally {
                    bitmap?.close();
                }
            } else {
                const url = URL.createObjectURL(file);
                try {
                    await new Promise((resolve, reject) => {
                        const image = new Image();
                        image.onload = () => image.naturalWidth && image.naturalHeight
                            ? resolve()
                            : reject(new Error("La imagen no tiene dimensiones válidas."));
                        image.onerror = () => reject(new Error("El archivo no contiene una imagen decodificable."));
                        image.src = url;
                    });
                } catch (error) {
                    throw new Error("El archivo no contiene una imagen decodificable.", { cause: error });
                } finally {
                    URL.revokeObjectURL(url);
                }
            }
        }

        return { mimeType, sizeBytes: file.size };
    }

    async function checkQuota(fileSize, previousSize, currentTotal) {
        const expedienteTotal = currentTotal - (previousSize || 0) + fileSize;
        if (expedienteTotal > maxExpedienteBytes) {
            throw new Error("El expediente alcanzó el límite inicial de 100 MB para recibos.");
        }

        const storage = navigator.storage;
        if (typeof storage?.estimate !== "function") return;

        let estimate;
        try {
            estimate = await storage.estimate();
        } catch (error) {
            throw new Error("No fue posible comprobar la cuota de almacenamiento del navegador.", { cause: error });
        }

        if (Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage)) {
            const incremento = Math.max(0, fileSize - (previousSize || 0));
            if (estimate.usage + incremento > estimate.quota * 0.95) {
                throw new Error("No hay cuota de almacenamiento suficiente para guardar este recibo.");
            }
        }
    }

    function enqueueWrite(operation) {
        const next = writeQueue.then(operation);
        writeQueue = next.catch(() => {});
        return next;
    }

    async function saveReceipt({ serviceId, periodId, file, serviceNumber = "", periodLabel = "" }) {
        if (!serviceId || !periodId) {
            throw new Error("El recibo debe estar asociado a una identidad de servicio y periodo.");
        }
        const context = getSessionContext();
        const validation = await validateFile(file);
        assertCurrentContext(context);

        return enqueueWrite(async () => {
            assertCurrentContext(context);
            const [existing, records] = await Promise.all([
                getReceipt(serviceId, periodId),
                listSessionRecords()
            ]);
            assertCurrentContext(context);
            const currentTotal = records.reduce((total, record) => total + (record.sizeBytes || 0), 0);
            await checkQuota(validation.sizeBytes, existing?.sizeBytes || 0, currentTotal);
            assertCurrentContext(context);

            const record = {
                ownerId: context.ownerId,
                sessionId: context.sessionId,
                serviceId: String(serviceId),
                periodId: String(periodId),
                documentId: createId(),
                fileName: String(file.name),
                mimeType: validation.mimeType,
                sizeBytes: validation.sizeBytes,
                addedAt: new Date().toISOString(),
                serviceNumber: String(serviceNumber || ""),
                periodLabel: String(periodLabel || ""),
                blob: new Blob([file], { type: validation.mimeType })
            };

            const database = await openDatabase();
            assertCurrentContext(context);
            await new Promise((resolve, reject) => {
                let transaction;
                let contextError = null;
                try {
                    transaction = database.transaction(storeName, "readwrite");
                    const request = transaction.objectStore(storeName).put(record);
                    request.onsuccess = () => {
                        try {
                            assertCurrentContext(context);
                        } catch (error) {
                            contextError = error;
                            transaction.abort();
                        }
                    };
                    transaction.oncomplete = resolve;
                    transaction.onabort = () => reject(contextError || normalizeStorageError(transaction.error));
                    transaction.onerror = () => reject(normalizeStorageError(transaction.error));
                } catch (error) {
                    reject(normalizeStorageError(error));
                }
            });

            return metadataOnly(record);
        });
    }

    async function deleteReceipt({ serviceId, periodId, documentId, sessionId }) {
        const context = getSessionContext();
        assertRequestedSession(context, sessionId);
        if (!serviceId || !periodId || !documentId) {
            throw new Error("No se puede eliminar un recibo sin identificar servicio, periodo y documento.");
        }

        return enqueueWrite(async () => {
            assertCurrentContext(context);
            const database = await openDatabase();
            assertCurrentContext(context);
            return new Promise((resolve, reject) => {
                let transaction;
                let missing = false;
                try {
                    transaction = database.transaction(storeName, "readwrite");
                    const store = transaction.objectStore(storeName);
                    const request = store.get([context.ownerId, context.sessionId, String(serviceId), String(periodId)]);
                    request.onsuccess = () => {
                        try {
                            assertCurrentContext(context);
                        } catch (error) {
                            transaction.abort();
                            return;
                        }
                        if (!request.result || request.result.documentId !== documentId) {
                            missing = true;
                            transaction.abort();
                            return;
                        }
                        const deletion = store.delete([
                            context.ownerId,
                            context.sessionId,
                            String(serviceId),
                            String(periodId)
                        ]);
                        deletion.onsuccess = () => {
                            try {
                                assertCurrentContext(context);
                            } catch (error) {
                                transaction.abort();
                            }
                        };
                    };
                    transaction.oncomplete = () => resolve(true);
                    transaction.onabort = () => {
                        reject(missing
                            ? new Error("El recibo ya no existe o cambió desde que se mostró.")
                            : normalizeStorageError(transaction.error));
                    };
                    transaction.onerror = () => reject(normalizeStorageError(transaction.error));
                } catch (error) {
                    reject(normalizeStorageError(error));
                }
            });
        });
    }

    window.AEEHReceipts = {
        createId,
        getSessionContext,
        startSession,
        initialize: openDatabase,
        validateFile,
        listOwnerRecords,
        listSessionRecords,
        getReceipt,
        getReceiptBlob,
        saveReceipt,
        deleteReceipt,
        maxFileBytes,
        maxExpedienteBytes
    };
})();
