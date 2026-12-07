(function (root) {
    "use strict";

    const tarifasMensuales = new Set(["1", "1A", "1B", "PDBT"]);
    const tarifasBimestrales = new Set(["GDBT", "GDMTO", "GDMTH", "DIST", "DIT", "DAC"]);

    function numeroFinito(valor) {
        if (valor === undefined || valor === null || String(valor).trim() === "") return null;
        const numero = Number(valor);
        return Number.isFinite(numero) ? numero : null;
    }

    function cantidadEntera(valor) {
        const numero = numeroFinito(valor);
        return Number.isInteger(numero) && numero >= 0 ? numero : null;
    }

    function analizarFecha(valor) {
        const texto = String(valor || "").trim();
        const coincidencia = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
        if (!coincidencia) return null;
        const partes = coincidencia.slice(1).map(Number);
        const fecha = new Date(0);
        fecha.setUTCHours(0, 0, 0, 0);
        fecha.setUTCFullYear(partes[0], partes[1] - 1, partes[2]);
        if (
            fecha.getUTCFullYear() !== partes[0] ||
            fecha.getUTCMonth() !== partes[1] - 1 ||
            fecha.getUTCDate() !== partes[2]
        ) return null;
        return fecha;
    }

    function fechaIso(fecha) {
        return [
            String(fecha.getUTCFullYear()).padStart(4, "0"),
            String(fecha.getUTCMonth() + 1).padStart(2, "0"),
            String(fecha.getUTCDate()).padStart(2, "0")
        ].join("-");
    }

    function aniversarioExacto(inicio) {
        const fechaInicio = analizarFecha(inicio);
        if (!fechaInicio) return null;
        const aniversario = new Date(fechaInicio.getTime());
        // Conserva exactamente mes y día; no ajusta aniversarios inexistentes al fin de mes.
        aniversario.setUTCFullYear(fechaInicio.getUTCFullYear() + 1);
        if (
            aniversario.getUTCMonth() !== fechaInicio.getUTCMonth() ||
            aniversario.getUTCDate() !== fechaInicio.getUTCDate()
        ) return null;
        return fechaIso(aniversario);
    }

    function sumarUnDia(fecha) {
        const fechaAnalizada = analizarFecha(fecha);
        if (!fechaAnalizada) return null;
        fechaAnalizada.setUTCDate(fechaAnalizada.getUTCDate() + 1);
        return fechaIso(fechaAnalizada);
    }

    function restarUnDia(fecha) {
        const fechaAnalizada = analizarFecha(fecha);
        if (!fechaAnalizada) return null;
        fechaAnalizada.setUTCDate(fechaAnalizada.getUTCDate() - 1);
        return fechaIso(fechaAnalizada);
    }

    function detectarCiclos(tarifa) {
        const clave = String(tarifa || "").trim().toUpperCase();
        if (tarifasMensuales.has(clave)) return 12;
        if (tarifasBimestrales.has(clave)) return 6;
        return null;
    }

    function prepararServicio(campos, indice) {
        const tarifa = String(campos[`tarifa_${indice}`] || "").trim();
        const ciclos = detectarCiclos(tarifa);
        const numeroServicio = String(campos[`servicio_${indice}`] || "").trim();
        const cantidadRegistros = cantidadEntera(campos[`numeroFacturaciones_${indice}`]);
        const registros = [];
        let historialExcluido = false;

        if (ciclos === null) {
            return { indice, numeroServicio, ciclos, registros, error: "Tarifa sin periodicidad mensual o bimestral identificable." };
        }
        if (cantidadRegistros === null) {
            return { indice, numeroServicio, ciclos, registros, error: "La cantidad de periodos no es válida." };
        }

        for (let periodo = 1; periodo <= cantidadRegistros; periodo++) {
            const etiqueta = String(campos[`periodo_${indice}_${periodo}`] || "").trim();
            const inicio = String(campos[`fechaInicio_${indice}_${periodo}`] || "").trim();
            const fin = String(campos[`fechaFin_${indice}_${periodo}`] || "").trim();
            const consumoCapturado = campos[`consumo_${indice}_${periodo}`];
            const importeCapturado = campos[`factura_${indice}_${periodo}`];
            const consumoTexto = consumoCapturado === undefined || consumoCapturado === null
                ? ""
                : String(consumoCapturado).trim();
            const importeTexto = importeCapturado === undefined || importeCapturado === null
                ? ""
                : String(importeCapturado).trim();
            const registroVacio = !etiqueta && !inicio && !fin && !consumoTexto && !importeTexto;
            if (registroVacio) continue;

            if (!inicio && !fin) {
                if (etiqueta) {
                    historialExcluido = true;
                    continue;
                }
                return {
                    indice,
                    numeroServicio,
                    ciclos,
                    registros,
                    error: `El periodo ${periodo} no tiene fechas ni una etiqueta histórica identificable.`
                };
            }

            const fechaInicio = analizarFecha(inicio);
            const fechaFin = analizarFecha(fin);
            if (!fechaInicio || !fechaFin || fechaFin < fechaInicio) {
                return {
                    indice,
                    numeroServicio,
                    ciclos,
                    registros,
                    error: `El periodo ${periodo} tiene fechas incompletas o inválidas.`
                };
            }

            registros.push({
                inicio,
                fin: sumarUnDia(fin),
                consumo: numeroFinito(consumoCapturado),
                periodo
            });
        }

        return { indice, numeroServicio, ciclos, registros, historialExcluido, error: "" };
    }

    function evaluarCobertura(servicio, inicioVentana, finVentana) {
        const intersecciones = servicio.registros.filter(registro =>
            registro.inicio < finVentana && registro.fin > inicioVentana
        );
        if (intersecciones.length !== servicio.ciclos) {
            return {
                disponible: false,
                puntuacion: Math.min(intersecciones.length, servicio.ciclos) /
                    Math.max(intersecciones.length, servicio.ciclos),
                razon: `El servicio ${servicio.indice} no tiene exactamente ${servicio.ciclos} periodos dentro de la ventana anual.`
            };
        }

        const ordenados = intersecciones.slice().sort((a, b) =>
            a.inicio.localeCompare(b.inicio) || a.fin.localeCompare(b.fin)
        );
        let cursor = inicioVentana;
        let consumo = 0;

        for (let indice = 0; indice < ordenados.length; indice++) {
            const registro = ordenados[indice];
            if (registro.inicio < inicioVentana || registro.fin > finVentana) {
                return {
                    disponible: false,
                    puntuacion: 1,
                    razon: `El servicio ${servicio.indice} tiene un recibo que rebasa los límites de la ventana; no se prorratea.`
                };
            }
            if (registro.inicio < cursor) {
                const anterior = ordenados[indice - 1];
                const duplicado = registro.inicio === anterior?.inicio && registro.fin === anterior?.fin;
                return {
                    disponible: false,
                    puntuacion: 1,
                    razon: `El servicio ${servicio.indice} tiene periodos ${duplicado ? "duplicados" : "traslapados"} dentro de la ventana anual.`
                };
            }
            if (registro.inicio > cursor) {
                return {
                    disponible: false,
                    puntuacion: 1,
                    razon: `El servicio ${servicio.indice} tiene un hueco entre periodos dentro de la ventana anual.`
                };
            }
            if (registro.consumo === null || registro.consumo < 0) {
                return {
                    disponible: false,
                    puntuacion: 1,
                    razon: `Falta un consumo válido en un periodo del servicio ${servicio.indice}.`
                };
            }
            consumo += registro.consumo;
            cursor = registro.fin;
        }

        if (cursor !== finVentana) {
            return {
                disponible: false,
                puntuacion: 1,
                razon: `El servicio ${servicio.indice} no cubre por completo la ventana anual.`
            };
        }
        return { disponible: true, consumo, puntuacion: 1 };
    }

    function resultadoNoDisponible(razon, servicios = []) {
        return {
            disponible: false,
            razon,
            inicio: null,
            fin: null,
            consumoAnual: null,
            porMetroCuadrado: null,
            porTrabajador: null,
            razonMetroCuadrado: "No disponible porque el consumo anual no está validado.",
            razonTrabajador: "No disponible porque el consumo anual no está validado.",
            servicios: servicios.map(servicio => servicio && typeof servicio.disponible === "boolean"
                ? servicio
                : {
                    indice: servicio.indice,
                    numeroServicio: servicio.numeroServicio || "",
                    disponible: false,
                    razon: servicio.error || razon,
                    inicio: null,
                    fin: null,
                    consumoAnual: null,
                    porMetroCuadrado: null,
                    razonMetroCuadrado: "No disponible porque el consumo anual del servicio no está validado."
                })
        };
    }

    function calcularServicioIndividual(servicio, entrada) {
        const superficie = numeroFinito(entrada?.superficieConstruida);
        const trabajadores = numeroFinito(entrada?.numeroTrabajadores);
        const superficieValida = superficie !== null && superficie > 0;
        const trabajadoresValidos = trabajadores !== null && trabajadores > 0;
        const noDisponible = razon => ({
            indice: servicio.indice,
            numeroServicio: servicio.numeroServicio,
            disponible: false,
            razon,
            inicio: null,
            fin: null,
            consumoAnual: null,
            porMetroCuadrado: null,
            porTrabajador: null,
            razonMetroCuadrado: "No disponible porque el consumo anual del servicio no está validado.",
            razonTrabajador: "No disponible porque el consumo anual del servicio no está validado."
        });

        if (!servicio.numeroServicio) {
            return noDisponible(`Falta el número de servicio CFE del servicio ${servicio.indice}.`);
        }
        if (servicio.error) return noDisponible(servicio.error);

        const fechasCandidatas = Array.from(new Set(servicio.registros.map(registro => registro.inicio)))
            .sort().reverse();
        let puntuacionMejorCandidata = -1;
        let razonMejorCandidata = "";
        let razonAniversarioIndefinido = "";
        for (const inicio of fechasCandidatas) {
            const fin = aniversarioExacto(inicio);
            if (!fin) {
                if (!razonAniversarioIndefinido) {
                    razonAniversarioIndefinido = `No puede determinarse un aniversario calendario exacto para la fecha ${inicio}.`;
                }
                continue;
            }
            const cobertura = evaluarCobertura(servicio, inicio, fin);
            if (!cobertura.disponible) {
                if (cobertura.puntuacion > puntuacionMejorCandidata) {
                    puntuacionMejorCandidata = cobertura.puntuacion;
                    razonMejorCandidata = cobertura.razon;
                }
                continue;
            }
            const porMetroCuadrado = superficieValida ? cobertura.consumo / superficie : null;
            const porTrabajador = trabajadoresValidos ? cobertura.consumo / trabajadores : null;
            return {
                indice: servicio.indice,
                numeroServicio: servicio.numeroServicio,
                disponible: true,
                razon: servicio.historialExcluido
                    ? "Consumo anual validado; los registros históricos sin fechas se excluyeron de la ventana."
                    : "Consumo anual validado para este servicio con cobertura completa.",
                inicio,
                fin: restarUnDia(fin),
                finExclusivo: fin,
                consumoAnual: cobertura.consumo,
                porMetroCuadrado,
                porTrabajador,
                razonMetroCuadrado: superficieValida
                    ? ""
                    : "No disponible: superficie construida vacía, inválida o igual a cero.",
                razonTrabajador: trabajadoresValidos
                    ? ""
                    : "No disponible: número de trabajadores vacío, inválido o igual a cero."
            };
        }
        return noDisponible(razonMejorCandidata || razonAniversarioIndefinido ||
            `No se encontró una ventana anual completa para el servicio ${servicio.indice}.`);
    }

    function calcularDesdeCampos(entrada) {
        const campos = entrada?.servicios || {};
        const cantidadServicios = cantidadEntera(campos.cantidadMedidores);
        if (cantidadServicios === null || cantidadServicios === 0) {
            return resultadoNoDisponible("No hay servicios eléctricos registrados.");
        }

        const servicios = Array.from({ length: cantidadServicios }, (_, indice) =>
            prepararServicio(campos, indice + 1)
        );
        const resultadosIndividuales = servicios.map(servicio =>
            calcularServicioIndividual(servicio, entrada)
        );
        const numeroServicioVacio = servicios.find(servicio => !servicio.numeroServicio);
        if (numeroServicioVacio) {
            return resultadoNoDisponible(`Falta el número de servicio CFE del servicio ${numeroServicioVacio.indice}; consolidación pendiente de revisión.`, resultadosIndividuales);
        }

        const porNumero = new Map();
        servicios.forEach(servicio => {
            const clave = servicio.numeroServicio.toLocaleUpperCase("es-MX");
            if (!porNumero.has(clave)) porNumero.set(clave, []);
            porNumero.get(clave).push(servicio.indice);
        });
        const numeroDuplicado = Array.from(porNumero.values()).find(indices => indices.length > 1);
        if (numeroDuplicado) {
            return resultadoNoDisponible(`Número de servicio CFE repetido en los servicios ${numeroDuplicado.join(", ")}; consolidación pendiente de revisión.`, resultadosIndividuales);
        }

        const servicioConError = servicios.find(servicio => servicio.error);
        if (servicioConError) {
            return resultadoNoDisponible(servicioConError.error, resultadosIndividuales);
        }

        const fechasCandidatas = Array.from(new Set(servicios.flatMap(servicio =>
            servicio.registros.map(registro => registro.inicio)
        ))).sort().reverse();
        let puntuacionMejorCandidata = -1;
        let razonMejorCandidata = "";
        let razonAniversarioIndefinido = "";

        for (const inicio of fechasCandidatas) {
            const fin = aniversarioExacto(inicio);
            if (!fin) {
                if (!razonAniversarioIndefinido) {
                    razonAniversarioIndefinido = `No puede determinarse un aniversario calendario exacto para la fecha ${inicio}.`;
                }
                continue;
            }
            const coberturas = servicios.map(servicio => evaluarCobertura(servicio, inicio, fin));
            const coberturasInvalidas = coberturas
                .filter(cobertura => !cobertura.disponible)
                .sort((a, b) => a.puntuacion - b.puntuacion);
            if (coberturasInvalidas.length) {
                const coberturaInvalida = coberturasInvalidas[0];
                const puntuacionCandidata = coberturaInvalida.puntuacion;
                if (puntuacionCandidata > puntuacionMejorCandidata) {
                    puntuacionMejorCandidata = puntuacionCandidata;
                    razonMejorCandidata = coberturaInvalida.razon;
                }
                continue;
            }

            const consumoAnual = coberturas.reduce((total, cobertura) => total + cobertura.consumo, 0);
            if (!Number.isFinite(consumoAnual)) {
                return resultadoNoDisponible("El consumo consolidado excede el rango numérico admitido.", resultadosIndividuales);
            }
            const superficie = numeroFinito(entrada?.superficieConstruida);
            const trabajadores = numeroFinito(entrada?.numeroTrabajadores);
            const superficieValida = superficie !== null && superficie > 0;
            const trabajadoresValidos = trabajadores !== null && trabajadores > 0;
            const consumoPorMetroCuadrado = superficieValida ? consumoAnual / superficie : null;
            const consumoPorTrabajador = trabajadoresValidos ? consumoAnual / trabajadores : null;
            const finInclusivo = restarUnDia(fin);
            const historialExcluido = servicios.some(servicio => servicio.historialExcluido);

            return {
                disponible: true,
                razon: historialExcluido
                    ? "Consumo anual validado; los registros históricos sin fechas se excluyeron de la ventana."
                    : "Consumo anual validado con cobertura común completa en todos los servicios.",
                inicio,
                fin: finInclusivo,
                finExclusivo: fin,
                consumoAnual,
                porMetroCuadrado: consumoPorMetroCuadrado,
                porTrabajador: consumoPorTrabajador,
                razonMetroCuadrado: superficieValida
                    ? ""
                    : "No disponible: superficie construida vacía, inválida o igual a cero.",
                razonTrabajador: trabajadoresValidos
                    ? ""
                    : "No disponible: número de trabajadores vacío, inválido o igual a cero.",
                servicios: servicios.map((servicio, indice) => ({
                    indice: servicio.indice,
                    numeroServicio: servicio.numeroServicio,
                    disponible: true,
                    razon: "Consumo anual validado para el servicio dentro de la ventana común.",
                    inicio,
                    fin: finInclusivo,
                    consumoAnual: coberturas[indice].consumo,
                    porMetroCuadrado: superficieValida ? coberturas[indice].consumo / superficie : null,
                    porTrabajador: trabajadoresValidos ? coberturas[indice].consumo / trabajadores : null,
                    razonMetroCuadrado: superficieValida
                        ? ""
                        : "No disponible: superficie construida vacía, inválida o igual a cero."
                }))
            };
        }

        return resultadoNoDisponible(
            razonMejorCandidata ||
                razonAniversarioIndefinido ||
                "No se encontró una ventana común de 12 meses con cobertura completa.",
            resultadosIndividuales
        );
    }

    function formatearFecha(fecha) {
        const analizada = analizarFecha(fecha);
        if (!analizada) return "";
        return new Intl.DateTimeFormat("es-MX", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            timeZone: "UTC"
        }).format(analizada);
    }

    const api = {
        calcularDesdeCampos,
        calcularServicioDesdeCampos(entrada, indiceServicio) {
            const campos = entrada?.servicios || {};
            const cantidadServicios = cantidadEntera(campos.cantidadMedidores);
            if (cantidadServicios === null || cantidadServicios === 0 ||
                !Number.isInteger(indiceServicio) || indiceServicio < 1 || indiceServicio > cantidadServicios) {
                return {
                    indice: indiceServicio,
                    disponible: false,
                    razon: "No se pudo identificar un servicio eléctrico válido.",
                    consumoAnual: null,
                    porMetroCuadrado: null,
                    razonMetroCuadrado: "No disponible porque el consumo anual del servicio no está validado."
                };
            }
            return calcularServicioIndividual(prepararServicio(campos, indiceServicio), entrada);
        },
        formatearFecha
    };

    root.AEEHAnnualEnergy = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
