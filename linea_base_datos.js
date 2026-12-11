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

    function validateActiveServices(count, fields, identities) {
        const services = [];
        if (count === 0) return { valid: true, services };
        const activeByIndex = identities?.activeByIndex;
        const activeCount = capturedNumber(identities?.activeCount);
        let valid = Boolean(activeByIndex && typeof activeByIndex === "object" && !Array.isArray(activeByIndex));
        if (!Number.isInteger(activeCount) || activeCount !== count) valid = false;
        const seen = new Set();

        for (let index = 1; index <= count; index++) {
            const serviceId = String(activeByIndex?.[index] ?? "").trim();
            const fieldId = String(fields["servicioIdentidad_" + index] ?? "").trim();
            if (!serviceId || !fieldId || fieldId !== serviceId || seen.has(serviceId)) valid = false;
            if (serviceId) seen.add(serviceId);
            services.push({ index, serviceId });
        }
        return {
            valid,
            services: valid ? services : services.map(service => ({ index: service.index, serviceId: "" }))
        };
    }

    function summarizePatDiagnosis(input = {}) {
        const serviceFields = input.services || {};
        const generalFields = input.general || {};
        const generationFields = input.generation || {};
        const countValue = capturedNumber(serviceFields.cantidadMedidores);
        const serviceCount = Number.isInteger(countValue) && countValue >= 0 ? countValue : null;
        const annualEnergy = input.annualEnergy;
        const annual = typeof annualEnergy?.calcularDesdeCampos === "function"
            ? annualEnergy.calcularDesdeCampos({
                servicios: serviceFields,
                superficieConstruida: generalFields.superficieConstruida
            })
            : null;
        const annualIsAvailable = annual?.disponible === true && Number.isFinite(annual.consumoAnual);
        const serviceDirectory = validateActiveServices(
            serviceCount ?? 0,
            serviceFields,
            input.identities || {}
        );
        const annualByIndex = new Map(
            (Array.isArray(annual?.servicios) ? annual.servicios : [])
                .map(service => [service.indice, service])
        );
        const services = Array.from({ length: serviceCount ?? 0 }, (_, offset) => {
            const index = offset + 1;
            const result = annualByIndex.get(index);
            return {
                index,
                serviceId: serviceDirectory.services[offset]?.serviceId || "",
                type: String(serviceFields["tipoServicio_" + index] || "").trim(),
                tariff: String(serviceFields["tarifa_" + index] || "").trim(),
                number: String(serviceFields["servicio_" + index] || "").trim(),
                annualAvailable: result?.disponible === true && Number.isFinite(result.consumoAnual),
                annualConsumption: result?.disponible === true && Number.isFinite(result.consumoAnual)
                    ? result.consumoAnual
                    : null,
                annualStart: result?.disponible === true ? result.inicio || null : null,
                annualEnd: result?.disponible === true ? result.fin || null : null,
                annualReason: result?.razon || annual?.razon || "No se validó una ventana anual para este servicio."
            };
        });

        const censusStore = input.censuses || {};
        const censusCalculator = input.censusCalculations;
        const censusCategoryCount = Array.isArray(censusCalculator?.CATEGORIES)
            ? censusCalculator.CATEGORIES.length
            : 0;
        const censusByService = services.map(service => {
            const census = serviceDirectory.valid && service.serviceId
                ? censusStore.services?.[service.serviceId] || null
                : null;
            const result = census && typeof censusCalculator?.summarizeByCategory === "function"
                ? censusCalculator.summarizeByCategory(census)
                : null;
            const available = result?.distributionAvailable === true &&
                Array.isArray(result.percentages) &&
                result.percentages.length === censusCategoryCount &&
                censusCategoryCount === 8;
            let reason = "";
            if (!serviceDirectory.valid) {
                reason = "Pendiente: no se pudo confirmar la identidad del servicio.";
            } else if (!census) {
                reason = "Pendiente de captura o revisión del Censo de Carga.";
            } else if (!result?.valid) {
                reason = "Pendiente: el Censo de Carga está incompleto o requiere revisión.";
            } else if (result.reason === "zero-total") {
                reason = "No disponible: el consumo estimado total es cero.";
            } else if (!available) {
                reason = "Pendiente: la distribución no cumple las condiciones de validación.";
            }
            return {
                serviceIndex: service.index,
                serviceNumber: service.number,
                available,
                reason,
                categories: available
                    ? result.percentages.map(category => ({
                        id: category.id,
                        name: category.name,
                        percentage: category.percentage
                    }))
                    : []
            };
        });

        const billing = {
            available: false,
            annualAmount: null,
            reason: "Pendiente: la validación actual no certifica importes facturados para una ventana anual comparable."
        };

        const identityById = new Map(serviceDirectory.services.map(service => [service.serviceId, service]));
        const association = input.generationAssociation || {};
        const operationMode = String(generationFields.esquemaOperacion || "").trim();
        const noAssociationModes = ["Sistema Aislado (Off-Grid)", "Planta de Emergencia"];
        const associationModes = ["Interconectado a la Red (On-Grid)", "Sistema Híbrido"];
        let generationAssociation = { status: "pending", service: null };
        if (noAssociationModes.includes(operationMode)) {
            generationAssociation = { status: "not-required", service: null };
        } else if (associationModes.includes(operationMode) &&
            serviceDirectory.valid && association.requiereRevisionIdentidad !== true) {
            const serviceId = String(association.serviceId || "").trim();
            const historicalIndexValue = capturedNumber(generationFields.servicioGeneracion);
            const historicalIndex = Number.isInteger(historicalIndexValue) ? historicalIndexValue : null;
            const historicalService = serviceDirectory.services.find(service => service.index === historicalIndex) || null;
            const hasHistoricalValue = String(generationFields.servicioGeneracion || "").trim() !== "";
            if (serviceId) {
                const linkedService = identityById.get(serviceId) || null;
                const conflict = historicalService && historicalService.serviceId !== serviceId &&
                    association.resolucionHistorica !== "nueva";
                generationAssociation = linkedService && !conflict
                    ? { status: "validated", service: linkedService }
                    : { status: "pending", service: null };
            } else if (hasHistoricalValue && serviceCount === 1 && historicalIndex === 1 && historicalService) {
                generationAssociation = { status: "validated", service: historicalService };
            }
        }

        const generationTypeNames = {
            fotovoltaico: "Fotovoltaico",
            eolico: "Eólico",
            cogeneracion: "Cogeneración",
            emergencia: "Planta de emergencia",
            otro: "Otro"
        };
        const installedCapacity = capturedNumber(generationFields.capacidadInstalada);
        const generationRegistered = generationFields.tieneGeneracion === "si";
        const generation = {
            state: generationRegistered
                ? "registered"
                : generationFields.tieneGeneracion === "no"
                    ? "not-registered"
                    : "pending",
            type: generationTypeNames[generationFields.tipoSistema] ||
                String(generationFields.tipoSistema || "").trim(),
            otherDescription: String(generationFields.descripcionOtroSistema || "").trim(),
            installedCapacity: installedCapacity !== null && installedCapacity >= 0 ? installedCapacity : null,
            association: generationAssociation
        };

        return {
            serviceCount,
            annual: {
                available: annualIsAvailable,
                consumption: annualIsAvailable ? annual.consumoAnual : null,
                start: annualIsAvailable ? annual.inicio : null,
                end: annualIsAvailable ? annual.fin : null,
                reason: annual?.razon || "No hay información suficiente para validar una ventana anual."
            },
            surfaceConsumption: {
                available: annualIsAvailable && Number.isFinite(annual.porMetroCuadrado),
                value: annualIsAvailable && Number.isFinite(annual.porMetroCuadrado)
                    ? annual.porMetroCuadrado
                    : null,
                reason: annualIsAvailable
                    ? annual.razonMetroCuadrado || "No disponible: falta una superficie construida positiva."
                    : "No disponible porque el consumo anual no está validado."
            },
            billing,
            services,
            censusByService,
            generation
        };
    }

    return Object.freeze({
        capturedNumber,
        validIsoDate,
        periodForRecord,
        buildReceiptSeries,
        summarizePatDiagnosis
    });
});
