(function (root) {
    "use strict";

    const NON_APPLICABLE_NUMERIC_VALUES = new Set([
        "N/A",
        "N.A.",
        "NA",
        "NO APLICA"
    ]);

    function normalizeNumericCell(value, { optional = false, sheet = "", cell = "", label = "" } = {}) {
        const raw = String(value ?? "").trim();
        const normalizedToken = raw
            .replace(/\s+/g, " ")
            .replace(/\s*([/.])\s*/g, "$1")
            .toUpperCase();

        if (optional && (raw === "" || NON_APPLICABLE_NUMERIC_VALUES.has(normalizedToken))) {
            return null;
        }
        if (raw === "") return "";

        const numeric = Number(raw);
        if (!Number.isFinite(numeric)) {
            throw new Error(`Valor no numérico en ${sheet}!${cell} (${label}): "${raw}".`);
        }
        return String(numeric);
    }

    const api = Object.freeze({ normalizeNumericCell });
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    if (root) root.AEEHCensoNumeric = api;
})(typeof globalThis === "undefined" ? this : globalThis);
