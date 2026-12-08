(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.AEEHLineBaseData = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    function capturedNumber(value) {
        if (value === undefined || value === null || String(value).trim() === "") return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }

    function validIsoDate(value) {
        const text = String(value || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
        if (Number(text.slice(0, 4)) < 1) return false;
        const date = new Date(`${text}T00:00:00.000Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text;
    }

    function periodForRecord(record) {
        const start = String(record.fechaInicio || "").trim();
        const end = String(record.fechaFin || "").trim();
        const historical = String(record.periodoHistorico ?? record.nombrePeriodo ?? "").trim();
        if (Boolean(start) !== Boolean(end)) return { valid: false, reason: "partial-dates" };
        if (start && end) {
            if (!validIsoDate(start) || !validIsoDate(end) || end < start) {
                return { valid: false, reason: "invalid-dates" };
            }
            return {
                valid: true,
                key: `fecha:${start}|${end}`,
                label: `${start} – ${end}`,
                dateStart: start,
                dateEnd: end,
                historical: false
            };
        }
        if (!historical) return { valid: false, reason: "missing-period" };
        const normalized = historical.replace(/\s+/g, " ").toLocaleLowerCase("es-MX");
        return {
            valid: true,
            key: `historico:${normalized}`,
            label: historical,
            dateStart: "",
            dateEnd: "",
            historical: true
        };
    }

    function buildReceiptSeries(records, serviceId) {
        const serviceRecords = (Array.isArray(records) ? records : [])
            .filter(record => String(record.serviceId || "") === String(serviceId || ""));
        const prepared = serviceRecords.map((record, index) => ({
            record,
            index: Number(record.periodo) || index + 1,
            period: periodForRecord(record)
        }));
        const periodCounts = new Map();
        prepared.forEach(item => {
            if (item.period.valid) periodCounts.set(item.period.key, (periodCounts.get(item.period.key) || 0) + 1);
        });
        const overlappingPeriods = new Set();
        prepared.forEach((left, leftIndex) => {
            if (!left.period.valid || left.period.historical) return;
            prepared.slice(leftIndex + 1).forEach(right => {
                if (!right.period.valid || right.period.historical || left.period.key === right.period.key) return;
                if (left.period.dateStart <= right.period.dateEnd && right.period.dateStart <= left.period.dateEnd) {
                    overlappingPeriods.add(left.period.key);
                    overlappingPeriods.add(right.period.key);
                }
            });
        });

        const consumption = [];
        const invoices = [];
        const excluded = {
            consumption: { missingValue: 0, invalidPeriod: 0, duplicatePeriod: 0 },
            invoice: { missingValue: 0, invalidPeriod: 0, duplicatePeriod: 0 }
        };
        prepared.forEach(item => {
            const period = item.period;
            const consumptionValue = capturedNumber(item.record.consumo);
            const invoiceValue = capturedNumber(item.record.importe);
            const metrics = [
                [consumption, excluded.consumption, consumptionValue, "consumo"],
                [invoices, excluded.invoice, invoiceValue, "importe"]
            ];
            metrics.forEach(([points, counts, value, metric]) => {
                if (!period.valid) {
                    counts.invalidPeriod++;
                    return;
                }
                if ((periodCounts.get(period.key) || 0) > 1) {
                    counts.duplicatePeriod++;
                    return;
                }
                if (value === null) {
                    counts.missingValue++;
                    return;
                }
                points.push({
                    label: period.label,
                    periodKey: period.key,
                    dateStart: period.dateStart,
                    dateEnd: period.dateEnd,
                    historical: period.historical,
                    serviceId: String(serviceId || ""),
                    service: Number(item.record.servicio) || null,
                    periodNumber: Number(item.record.periodo) || null,
                    metric,
                    value,
                    overlapsAnotherPeriod: overlappingPeriods.has(period.key)
                });
            });
        });

        const allDateBased = prepared.every(item => !item.period.valid || !item.period.historical);
        if (allDateBased) {
            consumption.sort((a, b) => a.dateStart.localeCompare(b.dateStart) || a.dateEnd.localeCompare(b.dateEnd) || (a.periodNumber || 0) - (b.periodNumber || 0));
            invoices.sort((a, b) => a.dateStart.localeCompare(b.dateStart) || a.dateEnd.localeCompare(b.dateEnd) || (a.periodNumber || 0) - (b.periodNumber || 0));
        } else {
            consumption.sort((a, b) => (a.periodNumber || 0) - (b.periodNumber || 0));
            invoices.sort((a, b) => (a.periodNumber || 0) - (b.periodNumber || 0));
        }

        return {
            serviceId: String(serviceId || ""),
            consumption,
            invoices,
            excluded,
            overlappingPeriods: overlappingPeriods.size
        };
    }

    return Object.freeze({ capturedNumber, validIsoDate, periodForRecord, buildReceiptSeries });
});
