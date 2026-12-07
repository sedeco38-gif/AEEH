# AEEH Backend Prototype 2B-0

Prototipo local e independiente para explorar la estructura del backend de AEEH. **No es un backend institucional, no autentica usuarios, no guarda expedientes y no está listo para producción.** No contiene cuentas de prueba, credenciales ni conexión con infraestructura externa.

## Alcance implementado

- Servidor HTTP nativo de Node.js, enlazado exclusivamente a `127.0.0.1`.
- Diagnósticos `GET /api/v1`, `GET /api/v1/health` y `GET /api/v1/ready`.
- Validación de variables locales, límite de cuerpo, métodos, rutas, CORS exacto, encabezados defensivos, respuestas de error genéricas y logging técnico sin query strings, encabezados ni cuerpos.
- Pruebas aisladas con `node:test`; no requiere instalar paquetes ni acceder a servicios externos.

El prototipo no lee ni escribe `sessionStorage`, `localStorage`, IndexedDB, el Excel del Censo ni archivos de la aplicación existente.

## Requisitos y ejecución

Requiere Node.js `>=26.14.0 <27` (Node 26 LTS en el entorno de preparación) y npm 11.21.3 fue el gestor disponible. No hay dependencias de runtime o desarrollo.

Desde esta carpeta:

```powershell
npm.cmd test
npm.cmd run check
npm.cmd start
```

El inicio usa `node --env-file-if-exists=.env server.js`; si no existe `.env`, se usan valores locales seguros. `.env.example` es una plantilla sin secretos. Copiarla a `.env` es opcional; no agregue credenciales. `PORT` acepta 1–65535 (predeterminado `4317`), `AEEH_ENV` acepta solo `local` o `test`, `MAX_BODY_BYTES` acepta 1 a 1,048,576 (predeterminado 16 KiB) y `ALLOWED_ORIGINS` contiene una lista separada por comas de orígenes HTTP(S) exactos. El comodín, rutas y valores inválidos se rechazan. Una lista vacía significa que no se permite CORS desde navegadores con `Origin`; las solicitudes locales sin `Origin` siguen disponibles. El puerto `0` solo se admite en objetos de configuración programáticos del entorno `test`, para asignación efímera en pruebas; la configuración por variables de entorno nunca permite `0`.

Al iniciarlo, la terminal muestra host, puerto y entorno, nunca variables secretas. Se detiene con `Ctrl+C`. No publique ni exponga el puerto y no cambie el host de loopback.

## Contrato HTTP disponible

Las respuestas JSON generadas por el manejador de la aplicación usan `Cache-Control: no-store`; incluyen un `requestId` aleatorio y los errores usan `{ "error": { "code", "message" }, "requestId" }`. Los errores de parser HTTP recibidos por `clientError` también devuelven JSON genérico, `no-store`, encabezados de seguridad y `requestId`, sin pasar por el manejador de aplicación. Si Node cierra una conexión antes de emitir una respuesta HTTP, no se genera un payload de aplicación.

| Método y ruta | Uso | Respuesta representativa |
| --- | --- | --- |
| `GET /api/v1` | Identidad y versión del prototipo | nombre, versión, estado prototype y ambiente local/test |
| `GET /api/v1/health` | Proceso HTTP activo | `status: alive` |
| `GET /api/v1/ready` | Alcance de disponibilidad local | `local_ready`, `productionReady: false` y dependencias externas `not_configured` |

Rutas desconocidas devuelven 404; otros métodos en rutas conocidas devuelven 405 con `Allow: GET, OPTIONS`. OPTIONS sobre una ruta conocida devuelve 204 y `Allow: GET, OPTIONS`, también cuando no incluye `Origin`. Un preflight requiere un origen autorizado y solicita únicamente GET, sin encabezados personalizados; el servidor devuelve `Access-Control-Allow-Methods: GET`. Un origen o preflight no permitido devuelve 403. OPTIONS sobre una ruta inexistente devuelve 404. No se habilitan métodos de datos adicionales.

Los endpoints no aceptan cuerpos. El límite predeterminado es 16 KiB y también se aplica a cuerpos con transferencia `chunked`; un exceso se rechaza con 413. La CORS requiere coincidencia exacta y nunca habilita credenciales.

## Estructura

```text
backend-prototype/
  server.js
  src/config/          Validación de configuración local
  src/middleware/      Límites, errores, seguridad y logging
  src/routes/          Contratos de diagnósticos
  tests/               Pruebas integradas con node:test
  .env.example
  .gitignore
  package.json
  README.md
```

## Límites de seguridad actuales

El enlace de loopback reduce exposición accidental, pero no convierte el prototipo en un sistema seguro para información institucional. No hay autenticación, autorización, aislamiento de expedientes, base de datos, almacenamiento de archivos, auditoría institucional, TLS, secretos ni protección contra todos los ataques de disponibilidad. Las respuestas y la documentación declaran expresamente que el proveedor de identidad, la base de datos y el almacenamiento de objetos no están configurados.

No se implementó una autenticación temporal. En una fase posterior, el inicio de sesión tendría que validar identidad en un proveedor aprobado (por ejemplo, OIDC institucional) o en un servicio de credenciales diseñado y revisado por Seguridad. La interfaz no debe decidir roles ni confiar en roles recibidos del cliente. La autorización debe comprobar en el servidor, para cada solicitud, identidad, rol, dependencia, expediente y relación con el recurso. El alta, baja, recuperación, bloqueo y auditoría de cuentas requieren un proceso institucional definido; no se deben crear cuentas locales de demostración en este prototipo.

## Preparación futura de PostgreSQL (documentación solamente)

No se agregó controlador, conexión, migración ni variable con secreto. Antes de integrar PostgreSQL deben aprobarse el ambiente, proveedor, red privada, certificado/TLS, hostname, puerto, nombre de base, cuenta de servicio con privilegios mínimos, almacén institucional de secretos, rotación, tamaño del pool, límites de conexión, timeouts, copias de seguridad, recuperación y auditoría. Ninguna contraseña debe guardarse en el repositorio o en `.env.example`. La disponibilidad y topología institucional están por confirmar.

## Contrato de API de evolución propuesto

Es un bosquejo para revisión, no rutas implementadas. Debe versionarse y definirse con propietarios funcionales, Seguridad y datos institucionales antes de construirlo.

| Recurso conceptual | Operaciones futuras a definir | Consideraciones de autorización y consistencia |
| --- | --- | --- |
| Identidad y usuarios | sesión OIDC, perfil, cierre de sesión | IdP aprobado; no exponer credenciales; autorización en servidor |
| Dependencias y expedientes | listar y consultar expedientes autorizados | filtro de dependencia y asignación aplicado en cada operación |
| Inmueble | leer y actualizar datos generales y geolocalización | validar expediente y preservar historial de cambios |
| Servicios eléctricos | consultar/actualizar servicios y UUID | identidad estable; asociación de generación con servicio autorizado |
| Periodos y recibos | crear/consultar periodos y metadatos de recibo; contenido en almacén aprobado | owner, sesión, servicio y periodo comprobados en servidor; nunca confiar en IDs del cliente |
| Generación | modalidad y asociación al servicio | reglas funcionales vigentes y revisión de cambios dependientes |
| Censo de carga | filas por servicio/categoría, revisión y declaración sin equipos | preservar IDs, categoría, servicio, revisión y autoría; validar estructura en servidor |
| Línea Base | valores, método y revisiones fuente | invalidación por revisiones dependientes; conservar trazabilidad |
| Evaluación, plan y seguimiento | lectura/actualización de datos del módulo | permisos por expediente y dependencia; audit trail institucional |
| Evidencias fotográficas | cargar/consultar/eliminar objetos | política de formato/tamaño, malware, retención, autorización y URL temporal |
| Auditoría | eventos de acceso y cambios | política institucional de retención, integridad y acceso restringido |

El puente actual de Fase 1 (`app_services.js`) permanece sin cambios: sus puntos de extensión deben revisarse antes de conectarlos a este contrato. No debe mezclarse el almacenamiento local de frontend con la autoridad de persistencia del backend.

## Opciones de alojamiento a evaluar

No hay precios ni capacidades institucionales supuestos en esta tabla; se necesitan cotizaciones y validaciones del área de infraestructura.

| Alternativa | Ventajas a evaluar | Preguntas/condiciones previas |
| --- | --- | --- |
| Infraestructura institucional | control de red, identidad y operación bajo políticas propias | capacidad disponible, alta disponibilidad, respaldos, monitoreo, parches, soporte y recuperación ante desastre |
| Nube administrada | servicios gestionados y escalamiento | proveedor autorizado, región y residencia de datos, contrato, controles, conectividad privada, costos cotizados, respaldo y salida/migración |
| VPS | control operativo sencillo y despliegue inicial acotado | responsable de endurecimiento, parches, backups, monitoreo, disponibilidad, segmentación, TLS, respuesta a incidentes y costo total cotizado |

La decisión requiere clasificación de datos, análisis de amenazas, requisitos de disponibilidad y recuperación, revisión de privacidad/retención, aprobación institucional de proveedor y costos vigentes. Este prototipo no recomienda una opción sin esa información.

## Pruebas

`npm.cmd test` ejecuta pruebas locales sin datos institucionales, cuenta de usuario ni dependencia externa. `npm.cmd run check` analiza la sintaxis. Las pruebas levantan servidores loopback efímeros y verifican la validación de configuración recibida directamente, cierre, endpoints, errores genéricos, CORS/OPTIONS, headers, límite de cuerpo fijo y `chunked`, métodos y normalización de logs. No prueban despliegue, identidad, persistencia ni controles de producción.
