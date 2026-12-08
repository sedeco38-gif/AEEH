(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.AEEHCensusCalculations = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    const CATEGORIES = [
        { id: "iluminacion", name: "Iluminación", required: ["cantidadLuminarios", "lamparasPorLuminario", "potenciaLamparaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "computo", name: "Cómputo", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "fuerza", name: "Fuerza", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "aire_ac", name: "Aire acondicionado", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "electrodomesticos", name: "Electrodomésticos", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "voz_datos", name: "Voz-datos y videovigilancia", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "equipos_personales", name: "Equipos personales", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] },
        { id: "otros", name: "Otros", required: ["cantidad", "potenciaW", "horasSemanaLaboral", "horasFinSemana"] }
    ];

    const CALCULATED_KEYS = new Set(["totalLamparas", "potenciaTotalW", "horasSemana", "consumoAnualKwh"]);

    function calculateRow(categoryId, values = {}) {
        const number = key => values[key] === "" || values[key] === null || values[key] === undefined
            ? 0
            : Number(values[key]);
        if (categoryId === "iluminacion") {
            const totalLamparas = number("cantidadLuminarios") * number("lamparasPorLuminario");
            const potenciaTotalW = totalLamparas * number("potenciaLamparaW");
            const horasSemana = number("horasSemanaLaboral") + number("horasFinSemana");
            return { totalLamparas, potenciaTotalW, horasSemana, consumoAnualKwh: potenciaTotalW * horasSemana * 52 / 1000 };
        }
        const potenciaTotalW = number("cantidad") * number("potenciaW");
        const horasSemana = number("horasSemanaLaboral") + number("horasFinSemana");
        return { potenciaTotalW, horasSemana, consumoAnualKwh: potenciaTotalW * horasSemana * 52 / 1000 };
    }

    function rowData(row) {
        if (!row || typeof row !== "object" || Array.isArray(row)) return null;
        const data = row.data && typeof row.data === "object" && !Array.isArray(row.data)
            ? row.data
            : row.values && typeof row.values === "object" && !Array.isArray(row.values)
                ? row.values
                : Object.fromEntries(Object.entries(row).filter(([key]) => !["id", "requiresCompletion"].includes(key)));
        return data;
    }

    function summarizeByCategory(census) {
        let valid = Boolean(census && census.sections && typeof census.sections === "object" && !Array.isArray(census.sections));
        const categories = CATEGORIES.map(category => {
            const review = census?.categoryReview?.[category.id];
            const section = census?.sections?.[category.id];
            const rows = Array.isArray(section?.rows) ? section.rows : [];
            let annual = 0;
            let completeRows = 0;
            let incompleteRows = 0;

            if (review?.reviewed !== true || typeof review.equipmentPresent !== "boolean") valid = false;
            rows.forEach(row => {
                const data = rowData(row);
                if (!data) {
                    incompleteRows++;
                    valid = false;
                    return;
                }
                const hasInput = Object.entries(data).some(([key, value]) =>
                    !CALCULATED_KEYS.has(key) && String(value ?? "").trim() !== ""
                );
                if (!hasInput && row.requiresCompletion !== true) return;
                const complete = category.required.every(key =>
                    String(data[key] ?? "").trim() !== "" && Number.isFinite(Number(data[key]))
                );
                if (!complete) {
                    incompleteRows++;
                    valid = false;
                    return;
                }
                const calculated = calculateRow(category.id, data);
                if (!Number.isFinite(calculated.consumoAnualKwh)) {
                    incompleteRows++;
                    valid = false;
                    return;
                }
                annual += calculated.consumoAnualKwh;
                completeRows++;
            });

            if (review?.equipmentPresent === false) {
                if (rows.some(row => {
                    const data = rowData(row);
                    return row?.requiresCompletion === true || Object.entries(data || {}).some(([key, value]) =>
                        !CALCULATED_KEYS.has(key) && String(value ?? "").trim() !== ""
                    );
                })) valid = false;
                annual = 0;
            } else if (review?.equipmentPresent === true && completeRows === 0) {
                valid = false;
            }

            return {
                id: category.id,
                name: category.name,
                reviewed: review?.reviewed === true && typeof review.equipmentPresent === "boolean",
                equipmentPresent: typeof review?.equipmentPresent === "boolean" ? review.equipmentPresent : null,
                annual,
                completeRows,
                incompleteRows
            };
        });

        const total = categories.reduce((sum, category) => sum + category.annual, 0);
        const nonNegativeCategories = categories.every(category => category.annual >= 0);
        if (!Number.isFinite(total)) valid = false;
        return {
            valid,
            categories,
            total: Number.isFinite(total) ? total : 0,
            distributionAvailable: valid && total > 0 && nonNegativeCategories,
            reason: !valid
                ? "invalid-census"
                : !nonNegativeCategories
                    ? "negative-category-consumption"
                    : total === 0
                        ? "zero-total"
                        : "",
            percentages: valid && total > 0 && nonNegativeCategories
                ? categories.map(category => ({ ...category, percentage: category.annual / total * 100 }))
                : []
        };
    }

    return Object.freeze({ CATEGORIES, calculateRow, summarizeByCategory });
});
