(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.AEEHCensusDuplicateDetection = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";

    function normalizeText(value) {
        return String(value ?? "")
            .normalize("NFKC")
            .trim()
            .replace(/\s+/g, " ")
            .toLocaleLowerCase("es-MX");
    }

    function normalizeCell(value, type) {
        if (value === null || value === undefined || String(value).trim() === "") return null;
        if (type === "number") {
            const number = Number(String(value).trim());
            if (Number.isFinite(number)) return `n:${Object.is(number, -0) ? "0" : String(number)}`;
        }
        return `t:${normalizeText(value)}`;
    }

    function signatureForRow(section, row) {
        const values = row?.data && typeof row.data === "object" && !Array.isArray(row.data)
            ? row.data
            : row?.values && typeof row.values === "object" && !Array.isArray(row.values)
                ? row.values
                : {};
        const normalized = {};
        (section.columns || [])
            .filter(column => column[3] !== "calculated")
            .forEach(column => {
                const key = column[1];
                const value = normalizeCell(values[key], column[3]);
                if (value !== null) normalized[key] = value;
            });
        const keys = Object.keys(normalized).sort();
        if (!keys.length) return null;
        return {
            signature: JSON.stringify([section.id, keys.map(key => [key, normalized[key]])]),
            populatedFields: keys.length
        };
    }

    function createContentSignature(census, sections) {
        const rows = [];
        (sections || []).forEach(section => {
            const sectionRows = census?.sections?.[section.id]?.rows;
            if (!Array.isArray(sectionRows)) return;
            sectionRows.forEach(row => {
                const signature = signatureForRow(section, row);
                if (signature) rows.push(signature);
            });
        });
        rows.sort((left, right) => left.signature.localeCompare(right.signature));
        return {
            rows,
            recordCount: rows.length,
            informativeRecordCount: rows.filter(row => row.populatedFields >= 3).length,
            canonical: JSON.stringify(rows.map(row => row.signature))
        };
    }

    function compareSignatures(candidate, existing, candidateFileHash = "", existingFileHash = "") {
        const leftHash = String(candidateFileHash || "").toLowerCase();
        const rightHash = String(existingFileHash || "").toLowerCase();
        if (leftHash && rightHash && leftHash === rightHash) {
            return {
                type: "same-file",
                recordCountCandidate: candidate?.recordCount || 0,
                recordCountExisting: existing?.recordCount || 0,
                matchingRecordCount: 0
            };
        }

        const candidateRows = candidate?.rows || [];
        const existingRows = existing?.rows || [];
        if (candidate?.informativeRecordCount > 0 &&
            existing?.informativeRecordCount > 0 &&
            candidate.canonical === existing.canonical) {
            return {
                type: "equivalent-content",
                recordCountCandidate: candidate.recordCount,
                recordCountExisting: existing.recordCount,
                matchingRecordCount: candidate.recordCount
            };
        }

        const existingCounts = new Map();
        existingRows.filter(row => row.populatedFields >= 3).forEach(row => {
            existingCounts.set(row.signature, (existingCounts.get(row.signature) || 0) + 1);
        });
        let matchingRecordCount = 0;
        candidateRows.filter(row => row.populatedFields >= 3).forEach(row => {
            const remaining = existingCounts.get(row.signature) || 0;
            if (remaining > 0) {
                matchingRecordCount++;
                existingCounts.set(row.signature, remaining - 1);
            }
        });
        if (matchingRecordCount > 0) {
            return {
                type: "partial-match",
                recordCountCandidate: candidate?.recordCount || 0,
                recordCountExisting: existing?.recordCount || 0,
                matchingRecordCount
            };
        }
        return null;
    }

    function getOtherServiceCensuses(censusStore, availableServices, destinationServiceId) {
        const activeServices = Array.isArray(availableServices) ? availableServices : [];
        return Object.entries(censusStore?.services || {})
            .filter(([serviceId, census]) => serviceId !== String(destinationServiceId) && census)
            .map(([serviceId, census]) => {
                const activeService = activeServices.find(service => String(service.id) === serviceId);
                const serviceIndex = Number(census.serviceIndex) || null;
                const serviceNumber = String(census.serviceNumber || "").trim();
                const label = activeService?.label || (serviceNumber
                    ? `Servicio anterior${serviceIndex ? ` ${serviceIndex}` : ""} · ${serviceNumber}`
                    : `Servicio anterior${serviceIndex ? ` ${serviceIndex}` : ""} sin servicio vigente`);
                return { serviceId, label, census };
            });
    }

    async function sha256Bytes(bytes) {
        const webCrypto = globalThis.crypto?.subtle
            ? globalThis.crypto
            : (typeof require === "function" ? require("node:crypto").webcrypto : null);
        if (!webCrypto?.subtle) throw new Error("SHA-256 no está disponible en este entorno.");
        const digest = await webCrypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    }

    async function sha256File(file) {
        if (!file || typeof file.arrayBuffer !== "function") {
            throw new TypeError("Se requiere un archivo legible para calcular SHA-256.");
        }
        return sha256Bytes(await file.arrayBuffer());
    }

    async function sha256Text(value) {
        return sha256Bytes(new TextEncoder().encode(String(value)));
    }

    return Object.freeze({
        normalizeText,
        createContentSignature,
        compareSignatures,
        getOtherServiceCensuses,
        sha256File,
        sha256Text
    });
});
