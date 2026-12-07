(() => {
    const identity = window.AEEHSecurity?.getCurrentIdentity?.();
    const user = identity?.userId || sessionStorage.getItem("usuario") || "anonimo";
    const path = window.location.pathname;
    const page = path.split("/").pop() || "index.html";
    const namespace = /\/Resp\//i.test(path) ? `Resp/${page}` : page;
    const storageKey = `aeeh.ui.${encodeURIComponent(user)}.${namespace.toLowerCase()}`;
    const sessionIdStorageKey = "aeeh.receipts.sessionId";
    const ignoredTypes = new Set(["hidden", "password", "button", "submit", "reset"]);
    const preservedSelectValues = new Map();
    let saveTimer;

    function controls() {
        return Array.from(document.querySelectorAll("input, select, textarea"))
            .filter(control => !control.hasAttribute("data-app-state-ignore") &&
                !ignoredTypes.has((control.type || "").toLowerCase()) &&
                !control.disabled &&
                (!control.readOnly || control.hasAttribute("data-app-state")));
    }

    function controlKey(control, index) {
        return control.id ? `id:${control.id}` : `field:${index}`;
    }

    // Opt-in values are written to the normal fields array until the owning module releases them.
    function preserveSelectValue(controlId, value) {
        const control = document.getElementById(String(controlId || ""));
        if (!control || control.tagName !== "SELECT" || !control.id || control.disabled || value === undefined) {
            return false;
        }

        preservedSelectValues.set(`id:${control.id}`, value);
        return true;
    }

    function releasePreservedSelectValue(controlId) {
        const control = document.getElementById(String(controlId || ""));
        const selectedOption = control?.tagName === "SELECT" ? control.selectedOptions[0] : null;
        if (!control?.id || !selectedOption || selectedOption.disabled || !selectedOption.value) {
            return false;
        }

        return preservedSelectValues.delete(`id:${control.id}`);
    }

    function readState() {
        try {
            const state = readStoredState(storageKey);
            return new Map((Array.isArray(state.fields) ? state.fields : [])
                .filter(field => typeof field?.key === "string")
                .map(field => [field.key, field]));
        } catch (error) {
            return new Map();
        }
    }

    function showFileNote(control, fileName) {
        const parent = control.parentElement;
        if (!parent) return;

        let note = parent.querySelector("[data-app-file-note]");
        if (!fileName) {
            note?.remove();
            return;
        }

        if (!note) {
            note = document.createElement("small");
            note.className = "app-file-note";
            note.dataset.appFileNote = "true";
            control.insertAdjacentElement("afterend", note);
        }
        note.textContent = `Archivo seleccionado anteriormente: ${fileName}. Vuelva a seleccionarlo para adjuntarlo.`;
    }

    function applyField(control, field) {
        if (control.type === "file") {
            if (control.hasAttribute("data-app-state-file-preview")) {
                showFileNote(control, "");
            } else {
                showFileNote(control, field.fileName || "");
            }
            return;
        }

        if (control.type === "checkbox" || control.type === "radio") {
            control.checked = Boolean(field.checked);
        } else if (control.multiple && control.tagName === "SELECT") {
            const selectedValues = new Set(field.value || []);
            Array.from(control.options).forEach(option => {
                option.selected = selectedValues.has(option.value);
            });
        } else if (field.value !== undefined) {
            control.value = field.value;
        }
    }

    function restoreState(addedNodes) {
        const fields = readState();
        if (!fields.size) return;

        const allControls = controls();
        const candidates = addedNodes
            ? allControls.filter(control => addedNodes.some(node => node === control || node.contains?.(control)))
            : allControls;

        candidates.forEach(control => {
            const index = allControls.indexOf(control);
            const field = fields.get(controlKey(control, index)) || fields.get(`field:${index}`);
            if (field) applyField(control, field);
        });
    }

    function keyForPath(targetPath) {
        const targetPage = targetPath.split("/").pop() || "index.html";
        const targetNamespace = /\/Resp\//i.test(targetPath) ? `Resp/${targetPage}` : targetPage;
        return `aeeh.ui.${encodeURIComponent(user)}.${targetNamespace.toLowerCase()}`;
    }

    const stageDependencies = {
        "geolocalizacion.html": ["datos_generales.html"],
        "servicios_electricos.html": ["sistema_generacion.html"],
        "censo_carga.html": ["servicios_electricos.html"],
        "linea_base.html": [
            "perfil_usuario.html", "datos_generales.html", "geolocalizacion.html",
            "informacion_tecnica.html", "sistema_generacion.html", "servicios_electricos.html",
            "evaluacion_sitio.html", "censo_carga.html"
        ]
    };
    // Increment a module's rule version whenever its completion criteria change.
    // Until the owning module revalidates a historical completion, the menu must
    // not present that old confirmation as current.
    const completionRuleVersions = {
        "censo_carga.html": 1,
        "linea_base.html": 1,
        "servicios_electricos.html": 1
    };
    const legacyModuleDataKeysWithoutCapture = new Set([
        "periodIdsByService", "identidadesServicios", "estadoGuardadoPorServicio"
    ]);

    function readStoredState(targetKey) {
        const serialized = sessionStorage.getItem(targetKey);
        if (serialized === null) return {};
        const state = JSON.parse(serialized);
        if (!state || typeof state !== "object" || Array.isArray(state)) {
            throw new Error("El estado del módulo no tiene un formato válido.");
        }
        return state;
    }

    function getCurrentSessionId() {
        try {
            return sessionStorage.getItem(sessionIdStorageKey) || null;
        } catch (error) {
            return null;
        }
    }

    function stableSerialize(value) {
        if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
        if (value && typeof value === "object") {
            return `{${Object.keys(value).sort().map(key =>
                `${JSON.stringify(key)}:${stableSerialize(value[key])}`
            ).join(",")}}`;
        }
        if (value === undefined) return '"[undefined]"';
        return JSON.stringify(value);
    }

    function stableFields(fields) {
        return (Array.isArray(fields) ? fields : [])
            .filter(field => typeof field?.key === "string" && field.key.startsWith("id:") &&
                field.key !== "id:censoSchemaVersion" &&
                field.key !== "id:censoHojasProcesadas" &&
                !field.key.startsWith("id:censoResultado_"))
            .map(field => {
                const stableField = {};
                ["key", "type", "value", "checked", "fileName", "previewFiles"].forEach(key => {
                    if (Object.prototype.hasOwnProperty.call(field, key)) stableField[key] = field[key];
                });
                return stableField;
            })
            .sort((first, second) => first.key.localeCompare(second.key));
    }

    function stableFieldsChanged(previousFields, nextFields, technicalFieldChanges = []) {
        const previousByKey = new Map(stableFields(previousFields).map(field => [field.key, field]));
        const nextByKey = new Map(stableFields(nextFields).map(field => [field.key, field]));

        (Array.isArray(technicalFieldChanges) ? technicalFieldChanges : []).forEach(change => {
            const key = String(change?.key || "");
            const isCensusRowMetadata = /^id:censoRows_[a-z0-9_]+$/i.test(key);
            const isCensusServiceSelection = key === "id:servicioCensoSeleccionado";
            if (!isCensusRowMetadata && !isCensusServiceSelection) return;

            const previous = previousByKey.get(key);
            const next = nextByKey.get(key);
            const expectedType = isCensusServiceSelection ? "select-one" : "text";
            if (!previous || !next || previous.type !== expectedType || next.type !== expectedType ||
                !Object.prototype.hasOwnProperty.call(previous, "value") ||
                !Object.prototype.hasOwnProperty.call(next, "value") ||
                stableSerialize(previous.value) !== stableSerialize(change.previousValue) ||
                stableSerialize(next.value) !== stableSerialize(change.nextValue)) return;

            const previousWithoutValue = { ...previous };
            const nextWithoutValue = { ...next };
            delete previousWithoutValue.value;
            delete nextWithoutValue.value;
            if (stableSerialize(previousWithoutValue) !== stableSerialize(nextWithoutValue) ||
                stableSerialize(previous.value) === stableSerialize(next.value)) return;

            // Ignore only this exact Censo metadata/view-selection transition; other field changes remain significant.
            previousByKey.delete(key);
            nextByKey.delete(key);
        });

        return stableSerialize(Array.from(previousByKey.values())) !==
            stableSerialize(Array.from(nextByKey.values()));
    }

    function hasMeaningfulValue(value, key = "") {
        if (["version", "activeCount", "activeByIndex", "known", "index", "serviceIndex",
            "active", "migration", "summary"].includes(key)) return false;
        if (value === null || value === undefined) return false;
        if (typeof value === "string") return value.trim() !== "";
        if (typeof value === "number") return Number.isFinite(value);
        if (typeof value === "boolean") return true;
        if (Array.isArray(value)) return value.some(item => hasMeaningfulValue(item));
        if (typeof value === "object") {
            return Object.entries(value).some(([childKey, childValue]) =>
                hasMeaningfulValue(childValue, childKey));
        }
        return false;
    }

    function hasCapturedInformation(state) {
        const fields = Array.isArray(state.fields) ? state.fields : [];
        const hasFieldData = fields.some(field => {
            if (!field || typeof field !== "object") return false;
            if (["id:censoSchemaVersion", "id:censoHojasProcesadas"].includes(field.key) ||
                String(field.key || "").startsWith("id:censoResultado_")) return false;
            if (field.type === "checkbox" || field.type === "radio") return field.checked === true;
            if (field.fileName || (Array.isArray(field.previewFiles) && field.previewFiles.length)) return true;
            return hasMeaningfulValue(field.value);
        });
        if (hasFieldData) return true;

        const moduleData = state.moduleData && typeof state.moduleData === "object"
            ? state.moduleData
            : {};
        return Object.entries(moduleData).some(([key, value]) =>
            !legacyModuleDataKeysWithoutCapture.has(key) && hasMeaningfulValue(value));
    }

    function normalizeStageProgress(state) {
        const progress = state.stageProgress;
        const sessionId = getCurrentSessionId();
        if (progress && progress.version === 1 && Number.isInteger(progress.revision) && progress.revision >= 0) {
            const belongsToCurrentSession = Object.prototype.hasOwnProperty.call(progress, "sessionId") &&
                progress.sessionId === sessionId;
            const normalized = {
                ...progress,
                sessionId,
                started: belongsToCurrentSession
                    ? progress.started === true || hasCapturedInformation(state)
                    : hasCapturedInformation(state),
                completed: belongsToCurrentSession && progress.completed === true,
                completedRevision: belongsToCurrentSession && Number.isInteger(progress.completedRevision)
                    ? progress.completedRevision
                    : null,
                dependencyRevisions: belongsToCurrentSession &&
                    progress.dependencyRevisions && typeof progress.dependencyRevisions === "object"
                    ? progress.dependencyRevisions
                    : {}
            };
            if (!belongsToCurrentSession || !Number.isInteger(progress.completionRulesVersion)) {
                delete normalized.completionRulesVersion;
            }
            if (!belongsToCurrentSession || typeof progress.completionValidationPassed !== "boolean") {
                delete normalized.completionValidationPassed;
            }
            return normalized;
        }
        return {
            version: 1,
            sessionId,
            started: hasCapturedInformation(state),
            completed: false,
            revision: 0,
            completedRevision: null,
            dependencyRevisions: {}
        };
    }

    function targetPathFor(modulePage) {
        return new URL(modulePage, window.location.href).pathname.toLowerCase();
    }

    function pageNameFor(targetPath) {
        return (targetPath.split("/").pop() || "index.html").toLowerCase();
    }

    function contentRevisionFor(targetPath) {
        return normalizeStageProgress(readStoredState(keyForPath(targetPath))).revision;
    }

    function dependenciesFor(targetPath) {
        return stageDependencies[pageNameFor(targetPath)] || [];
    }

    function writeStoredState(targetKey, state) {
        try {
            sessionStorage.setItem(targetKey, JSON.stringify(state));
            return true;
        } catch (error) {
            console.warn("No se pudo conservar el progreso de la etapa en esta sesión.", error);
            return false;
        }
    }

    function invalidateProgress(state, completionRulesVersion = null, completionValidationPassed) {
        const progress = normalizeStageProgress(state);
        progress.started = true;
        progress.completed = false;
        progress.completedRevision = null;
        if (Number.isInteger(completionRulesVersion)) {
            progress.completionRulesVersion = completionRulesVersion;
        }
        if (typeof completionValidationPassed === "boolean") {
            progress.completionValidationPassed = completionValidationPassed;
        } else {
            delete progress.completionValidationPassed;
        }
        progress.dependencyRevisions = {};
        state.stageProgress = progress;
        return progress;
    }

    function strictDependencyValidationFor(targetPath) {
        if (pageNameFor(targetPath) !== "linea_base.html") return true;
        const dependencyPage = "censo_carga.html";
        const rulesVersion = completionRuleVersions[dependencyPage];
        const dependencyPath = targetPathFor(dependencyPage);
        const dependencyKey = keyForPath(dependencyPath);
        if (!Number.isInteger(rulesVersion) || sessionStorage.getItem(dependencyKey) === null) return null;
        const dependencyProgress = normalizeStageProgress(readStoredState(dependencyKey));
        if (dependencyProgress.completionRulesVersion !== rulesVersion ||
            typeof dependencyProgress.completionValidationPassed !== "boolean") return null;
        return dependencyProgress.completionValidationPassed;
    }

    function completionSnapshotIsCurrent(targetPath, progress) {
        return progress.completedRevision === progress.revision &&
            dependenciesFor(targetPath).every(dependency => {
                const expectedRevision = progress.dependencyRevisions[dependency];
                return Number.isInteger(expectedRevision) &&
                    expectedRevision === contentRevisionFor(targetPathFor(dependency));
            });
    }

    function getStageProgress(modulePage) {
        try {
            const targetPath = targetPathFor(modulePage);
            const targetKey = keyForPath(targetPath);
            if (sessionStorage.getItem(targetKey) === null) {
                return { status: "no-iniciado", started: false, completed: false };
            }

            const state = readStoredState(targetKey);
            const storedProgress = state.stageProgress;
            const progress = normalizeStageProgress(state);
            let shouldPersistProgress = Boolean(
                storedProgress && storedProgress.version === 1 && (
                    storedProgress.sessionId !== progress.sessionId ||
                    storedProgress.started !== progress.started ||
                    storedProgress.completed !== progress.completed
                )
            );
            state.stageProgress = progress;
            let completionVigente = progress.completed && completionSnapshotIsCurrent(targetPath, progress);
            const dependencyValidation = completionVigente
                ? strictDependencyValidationFor(targetPath)
                : true;
            const dependencyValidationPending = dependencyValidation === null;
            if (dependencyValidation === false) completionVigente = false;

            if (progress.completed && !completionVigente) {
                invalidateProgress(state);
                shouldPersistProgress = true;
            }

            if (shouldPersistProgress && !writeStoredState(targetKey, state)) {
                const currentProgress = normalizeStageProgress(state);
                const ruleVersion = completionRuleVersions[pageNameFor(targetPath)];
                const requiresRuleReconciliation = completionVigente && Number.isInteger(ruleVersion) &&
                    (currentProgress.completionRulesVersion !== ruleVersion ||
                        currentProgress.completionValidationPassed !== true) || dependencyValidationPending;
                const status = completionVigente && !requiresRuleReconciliation
                    ? "completado"
                    : currentProgress.started
                        ? "en-captura"
                        : "no-iniciado";
                return {
                    status,
                    started: currentProgress.started,
                    completed: status === "completado",
                    requiresRuleReconciliation
                };
            }

            const currentProgress = normalizeStageProgress(state);
            const ruleVersion = completionRuleVersions[pageNameFor(targetPath)];
            const requiresRuleReconciliation = completionVigente && Number.isInteger(ruleVersion) &&
                (currentProgress.completionRulesVersion !== ruleVersion ||
                    currentProgress.completionValidationPassed !== true) || dependencyValidationPending;
            const status = completionVigente && !requiresRuleReconciliation
                ? "completado"
                : currentProgress.started
                    ? "en-captura"
                    : "no-iniciado";
            return {
                status,
                started: currentProgress.started,
                completed: status === "completado",
                requiresRuleReconciliation
            };
        } catch (error) {
            return { status: "no-iniciado", started: false, completed: false };
        }
    }

    function markCurrentStageStarted() {
        try {
            const state = readStoredState(storageKey);
            const progress = normalizeStageProgress(state);
            const needsProgressSync = state.stageProgress?.sessionId !== progress.sessionId ||
                state.stageProgress?.started !== progress.started ||
                state.stageProgress?.completed !== progress.completed;
            if (progress.started && !progress.completed && !needsProgressSync) return true;
            invalidateProgress(state);
            const persisted = writeStoredState(storageKey, state);
            if (persisted) updateStageNavigation();
            return persisted;
        } catch (error) {
            return false;
        }
    }

    function confirmStageCompletion(modulePage) {
        try {
            const targetPath = targetPathFor(modulePage);
            const targetKey = keyForPath(targetPath);
            if (sessionStorage.getItem(targetKey) === null) return false;

            const state = readStoredState(targetKey);
            const progress = normalizeStageProgress(state);
            progress.started = true;
            progress.completed = true;
            progress.completedRevision = progress.revision;
            const rulesVersion = completionRuleVersions[pageNameFor(targetPath)];
            if (Number.isInteger(rulesVersion)) {
                progress.completionRulesVersion = rulesVersion;
                progress.completionValidationPassed = true;
            }
            progress.dependencyRevisions = Object.fromEntries(
                dependenciesFor(targetPath).map(dependency => [
                    dependency,
                    contentRevisionFor(targetPathFor(dependency))
                ])
            );
            state.stageProgress = progress;
            const persisted = writeStoredState(targetKey, state);
            if (persisted) updateStageNavigation();
            return persisted;
        } catch (error) {
            console.warn(`No se pudo confirmar la etapa ${modulePage}.`, error);
            return false;
        }
    }

    function invalidateDependentCompletions(modulePage) {
        const sourcePath = targetPathFor(modulePage);
        const sourcePage = pageNameFor(sourcePath);
        const dependentPages = Object.entries(stageDependencies)
            .filter(([, dependencies]) => dependencies.includes(sourcePage))
            .map(([pageName]) => pageName);
        let changed = false;

        dependentPages.forEach(pageName => {
            const targetPath = targetPathFor(pageName);
            const targetKey = keyForPath(targetPath);
            if (sessionStorage.getItem(targetKey) === null) return;
            const state = readStoredState(targetKey);
            const progress = normalizeStageProgress(state);
            if (!progress.completed) return;
            invalidateProgress(state);
            changed = writeStoredState(targetKey, state) || changed;
        });

        return changed;
    }

    function reconcileStageCompletion(modulePage, isValid) {
        try {
            const targetPath = targetPathFor(modulePage);
            const pageName = pageNameFor(targetPath);
            const rulesVersion = completionRuleVersions[pageName];
            if (!Number.isInteger(rulesVersion) || typeof isValid !== "boolean") return false;

            const targetKey = keyForPath(targetPath);
            if (sessionStorage.getItem(targetKey) === null) return false;
            const state = readStoredState(targetKey);
            const progress = normalizeStageProgress(state);
            let persisted = false;

            if (progress.completed && !completionSnapshotIsCurrent(targetPath, progress)) {
                invalidateProgress(state);
                persisted = writeStoredState(targetKey, state);
                if (pageName === "censo_carga.html") invalidateDependentCompletions(modulePage);
                if (persisted) updateStageNavigation();
                return persisted;
            }

            if (!progress.completed) {
                const validationChanged = progress.completionRulesVersion !== rulesVersion ||
                    progress.completionValidationPassed !== isValid;
                if (validationChanged) {
                    progress.completionRulesVersion = rulesVersion;
                    progress.completionValidationPassed = isValid;
                    state.stageProgress = progress;
                    persisted = writeStoredState(targetKey, state);
                }
                const dependentsChanged = pageName === "censo_carga.html" && !isValid
                    ? invalidateDependentCompletions(modulePage)
                    : false;
                if (persisted || dependentsChanged) updateStageNavigation();
                return persisted || !validationChanged || dependentsChanged;
            }

            if (!isValid) {
                invalidateProgress(state, rulesVersion, false);
                persisted = writeStoredState(targetKey, state);
                if (pageName === "censo_carga.html") invalidateDependentCompletions(modulePage);
            } else if (progress.completionRulesVersion !== rulesVersion ||
                progress.completionValidationPassed !== true) {
                progress.completionRulesVersion = rulesVersion;
                progress.completionValidationPassed = true;
                state.stageProgress = progress;
                persisted = writeStoredState(targetKey, state);
            }

            if (persisted || (!isValid && pageName === "censo_carga.html")) updateStageNavigation();
            return persisted || (isValid && progress.completionRulesVersion === rulesVersion);
        } catch (error) {
            console.warn(`No se pudo reconciliar la completitud de ${modulePage}.`, error);
            return false;
        }
    }

    function updateStageNavigation() {
        const currentPath = window.location.pathname.toLowerCase();
        document.querySelectorAll(".etapas .etapa").forEach(button => {
            const route = button.getAttribute("onclick")?.match(/['"]([^'"]+\.html)['"]/i)?.[1];
            if (!route) return;

            const target = new URL(route, window.location.href);
            const isCurrent = target.pathname.toLowerCase() === currentPath;
            const progress = getStageProgress(target.pathname);
            const progressLabels = {
                "no-iniciado": "No iniciado",
                "en-captura": "En captura",
                "completado": "Completado"
            };
            const moduleLabel = button.dataset.stageLabel || button.textContent.trim();
            button.dataset.stageLabel = moduleLabel;
            const stateLabel = progressLabels[progress.status] || progressLabels["no-iniciado"];
            const visibleLabel = isCurrent ? `Activo · ${stateLabel}` : stateLabel;
            button.classList.toggle("activa", isCurrent);
            button.classList.toggle("completada", !isCurrent && progress.status === "completado");
            button.classList.toggle("en-captura", !isCurrent && progress.status === "en-captura");
            button.classList.toggle("pendiente", !isCurrent && progress.status === "no-iniciado");
            button.setAttribute("aria-current", isCurrent ? "step" : "false");
            button.setAttribute("aria-label", `${moduleLabel}. ${visibleLabel}`);
            button.title = visibleLabel;

            let stateIndicator = button.querySelector("[data-stage-progress-label]");
            if (!stateIndicator) {
                stateIndicator = document.createElement("span");
                stateIndicator.className = "etapa-estado";
                stateIndicator.dataset.stageProgressLabel = "true";
                button.appendChild(stateIndicator);
            }
            stateIndicator.textContent = visibleLabel;
        });
    }

    function saveState(scopeRoot = null, options = {}) {
        const previousFields = readState();
        const allControls = controls();
        const scopedSave = Boolean(scopeRoot && typeof scopeRoot.contains === "function");
        const controlsToSave = scopedSave
            ? allControls.filter(control => scopeRoot.contains(control))
            : allControls;
        const currentFields = controlsToSave.map((control, index) => {
            const controlIndex = scopedSave ? allControls.indexOf(control) : index;
            const field = {
                key: controlKey(control, controlIndex),
                type: control.type || control.tagName.toLowerCase()
            };

            if (control.type === "file") {
                field.fileName = control.files?.[0]?.name || "";
                const previousField = previousFields.get(field.key);
                if (previousField?.previewFiles) field.previewFiles = previousField.previewFiles;
            } else if (control.type === "checkbox" || control.type === "radio") {
                field.checked = control.checked;
                field.value = control.value;
            } else if (control.multiple && control.tagName === "SELECT") {
                field.value = Array.from(control.selectedOptions, option => option.value);
            } else {
                field.value = control.value;
            }

            if (preservedSelectValues.has(field.key)) {
                field.value = preservedSelectValues.get(field.key);
            }
            return field;
        });

        const fields = scopedSave
            ? new Map(previousFields)
            : new Map(currentFields.map(field => [field.key, field]));
        if (scopedSave) currentFields.forEach(field => fields.set(field.key, field));
        const legacyLogoField = previousFields.get("id:logotipoDependencia");
        if (!scopedSave && Array.isArray(legacyLogoField?.previewFiles) && !fields.has("id:logotipoDependencia")) {
            fields.set("id:logotipoDependencia", legacyLogoField);
        }

        const saved = writeFields(fields, options);
        if (!scopedSave) updateStageNavigation();
        return saved;
    }

    function writeFields(fields, options = {}) {
        try {
            const previous = readStoredState(storageKey);
            const nextFields = Array.from(fields.values());
            const progress = normalizeStageProgress(previous);
            const technicalFieldChanges = page.toLowerCase() === "censo_carga.html"
                ? options?.technicalFieldChanges
                : [];
            const fieldsChanged = stableFieldsChanged(
                previous.fields,
                nextFields,
                technicalFieldChanges
            );
            if (fieldsChanged) {
                progress.revision += 1;
                if (progress.completed) progress.started = true;
                progress.completed = false;
                progress.completedRevision = null;
                delete progress.completionValidationPassed;
                progress.dependencyRevisions = {};
            }
            const nextState = { ...previous, fields: nextFields };
            if (!progress.completed) progress.started = hasCapturedInformation(nextState);
            const persisted = writeStoredState(storageKey, {
                ...nextState,
                stageProgress: progress
            });
            if (persisted) updateStageNavigation();
            return persisted;
        } catch (error) {
            console.warn("No se pudo conservar el estado local de este módulo.", error);
            return false;
        }
    }

    function getFilePreviews(controlId) {
        const field = readState().get(`id:${controlId}`);
        return Array.isArray(field?.previewFiles) ? field.previewFiles : [];
    }

    function hasSavedState() {
        return sessionStorage.getItem(storageKey) !== null;
    }

    function clearCurrentModuleState() {
        try {
            sessionStorage.removeItem(storageKey);
            updateStageNavigation();
            return true;
        } catch (error) {
            console.warn("No se pudo reemplazar el estado local de este módulo.", error);
            return false;
        }
    }

    function getModuleFields(modulePage, legacyFieldIds = []) {
        try {
            const targetPath = new URL(modulePage, window.location.href).pathname;
            const state = JSON.parse(sessionStorage.getItem(keyForPath(targetPath)) || "{}");
            const fields = {};
            (state.fields || []).forEach(field => {
                let id = field.key?.startsWith("id:") ? field.key.slice(3) : "";
                if (!id && field.key?.startsWith("field:")) {
                    id = legacyFieldIds[Number(field.key.slice(6))] || "";
                }
                if (!id) return;

                fields[id] = field.type === "checkbox" || field.type === "radio"
                    ? { value: field.value, checked: field.checked }
                    : field.value;
            });
            return fields;
        } catch (error) {
            return {};
        }
    }

    function hasModuleState(modulePage) {
        try {
            const targetPath = new URL(modulePage, window.location.href).pathname;
            return sessionStorage.getItem(keyForPath(targetPath)) !== null;
        } catch (error) {
            return false;
        }
    }

    function getModuleData(modulePage, dataKey) {
        try {
            const targetPath = new URL(modulePage, window.location.href).pathname;
            const state = JSON.parse(sessionStorage.getItem(keyForPath(targetPath)) || "{}");
            return state.moduleData?.[dataKey] ?? null;
        } catch (error) {
            console.warn(`No se pudo leer el estado complementario de ${modulePage}.`, error);
            return null;
        }
    }

    function setModuleData(modulePage, dataKey, value, options = {}) {
        try {
            const targetPath = new URL(modulePage, window.location.href).pathname;
            const targetKey = keyForPath(targetPath);
            const state = readStoredState(targetKey);
            const moduleData = state.moduleData && typeof state.moduleData === "object"
                ? state.moduleData
                : {};
            const hadValue = Object.prototype.hasOwnProperty.call(moduleData, dataKey);
            const changed = hadValue !== (value !== undefined) ||
                (hadValue && stableSerialize(moduleData[dataKey]) !== stableSerialize(value));
            const progress = normalizeStageProgress(state);
            if (changed && options?.affectsCompletion !== false) {
                progress.revision += 1;
                if (progress.completed) progress.started = true;
                progress.completed = false;
                progress.completedRevision = null;
                delete progress.completionValidationPassed;
                progress.dependencyRevisions = {};
            }
            moduleData[dataKey] = value;
            state.moduleData = moduleData;
            if (!progress.completed) progress.started = hasCapturedInformation(state);
            state.stageProgress = progress;
            const persisted = writeStoredState(targetKey, state);
            if (persisted) updateStageNavigation();
            return persisted;
        } catch (error) {
            console.warn(`No se pudo conservar el estado complementario de ${modulePage}.`, error);
            return false;
        }
    }

    function setFilePreviews(controlId, previews) {
        const fields = readState();
        const key = `id:${controlId}`;
        const field = fields.get(key) || { key, type: "file", fileName: "" };
        field.previewFiles = Array.isArray(previews) ? previews : [];
        field.fileName = field.previewFiles[0]?.name || "";
        fields.set(key, field);
        return writeFields(fields);
    }

    function scheduleSave(event) {
        if (event?.isTrusted) markCurrentStageStarted();
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(saveState, 120);
    }

    restoreState();
    updateStageNavigation();

    document.addEventListener("input", scheduleSave);
    document.addEventListener("change", scheduleSave);
    document.addEventListener("click", event => {
        if (event.target.closest("[data-app-state-ignore-click]")) return;
        if (event.target.closest("button, [onclick], a[href]")) saveState();
    }, true);
    window.addEventListener("pagehide", saveState);

    const observer = new MutationObserver(records => {
        const addedNodes = records.flatMap(record => Array.from(record.addedNodes))
            .filter(node => node.nodeType === Node.ELEMENT_NODE);
        if (addedNodes.length) restoreState(addedNodes);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    window.AEEHState = {
        save: saveState,
        restore: restoreState,
        hasSavedState,
        clearCurrentModuleState,
        getModuleFields,
        hasModuleState,
        getModuleData,
        setModuleData,
        getStageProgress,
        confirmStageCompletion,
        reconcileStageCompletion,
        getFilePreviews,
        setFilePreviews,
        preserveSelectValue,
        releasePreservedSelectValue
    };
})();
