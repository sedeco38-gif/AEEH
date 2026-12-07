# AEEH — Arquitectura de seguridad y preparación para backend

**Estado:** Fase 1, cimientos de frontend.  
**Alcance:** documentar la arquitectura actual y preparar contratos comunes. No se implementan autenticación real, endpoints, API, base de datos ni migración.

> Mientras AEEH opere como frontend estático sin autenticación y autorización verificadas en servidor, los datos y permisos del navegador no son controles de seguridad institucional. La capa local descrita aquí facilita una transición y pruebas sintéticas; no convierte GitHub Pages en backend seguro.

## 1. Arquitectura actual

- GitHub Pages sirve páginas HTML, CSS y JavaScript.
- `index.html` contiene el login de demostración y mantiene las claves locales `usuario`, `nombre` y `programaAsignado` para compatibilidad. La comparación de credenciales sigue ocurriendo en el navegador.
- `app_state.js` serializa campos, datos de módulo y avance de etapas en `sessionStorage`. La clave del módulo incluye el usuario legible que mantiene el cliente.
- Los formularios conservan validaciones, cálculos y persistencia local. Algunos módulos tienen lecturas/escrituras directas adicionales, por ejemplo las claves históricas de dirección y ubicación.
- `recibos_indexeddb.js` valida y gestiona blobs en IndexedDB. Las claves actuales relacionan usuario, sesión, servicio y periodo. La integración nueva delega la lectura del contexto de sesión a `AEEHSecurity`, sin cambiar el nombre de la clave ni el formato de los recibos.
- Las fotografías de algunos módulos se reducen en el navegador y se conservan en el estado local de la sesión. El Censo lee libros XLSX en el navegador.
- Línea Base y Resumen recuperan información de otros módulos. No se cambia esa relación ni sus cálculos en esta fase.
- No se encontró uso de `localStorage` en el código inspeccionado. No se encontraron llamadas de la aplicación a una API institucional.
- Hay recursos externos de scripts, estilos, fuentes y mapa. No se encontró SRI ni una CSP configurada en el repositorio. La configuración efectiva del hosting no está disponible en el checkout.

### Responsabilidades que hoy se mezclan

Las páginas coordinan interfaz, validación, cálculos y llamadas de persistencia. `app_state.js` combina recuperación, guardado automático y avance de etapas. El módulo de recibos combina validación de archivo y almacenamiento IndexedDB. `linea_base.html` contiene una lectura propia del almacenamiento por usuario. Estas responsabilidades deberán quedar detrás de servicios de dominio antes de conectar una API.

## 2. Arquitectura objetivo

```text
Frontend HTML/CSS/JS (GitHub Pages)
        │
        ▼
Capa de servicios y adaptador seleccionado
        ├── Proveedor institucional OIDC ──┐
        └── Cuentas administradas AEEH ─────┴── API HTTPS
                                                   │
                              Autorización por usuario, rol,
                              dependencia y expediente
                                  ┌────────────────┴──────────────┐
                                  ▼                               ▼
                         Base relacional                 Almacenamiento
                         (motor pendiente)               privado de archivos
                                  │
                                  ▼
                         Auditoría y monitoreo
```

El frontend no se conecta directamente a la base de datos ni a un bucket. La API obtiene la identidad de una sesión validada y vuelve a autorizar cada lectura o modificación. Los identificadores enviados por el cliente sirven para localizar el objeto; no demuestran propiedad ni permiso.

### Modalidades de identidad

`app_security.js` declara un contrato común y las modalidades futuras `institutional-oidc` y `aeeh-managed`. Ambas deberán entregar la misma forma de identidad y delegar autenticación y cierre al proveedor correspondiente.

- **OIDC institucional:** integración futura con el proveedor que determine la institución.
- **Cuentas administradas por AEEH:** autenticación futura en backend, con almacenamiento de credenciales y verificación exclusivamente del lado del servidor.
- **Adaptador local heredado:** lee y escribe las claves ya utilizadas por el login de demostración. Su identidad está etiquetada `legacy-local` y `unverified-client`; no es identidad autenticada.

No se implementan OIDC, emisión de tokens, manejo real de contraseñas, sesiones de servidor ni endpoints de autenticación. No se guarda la contraseña del login en la nueva capa. El login existente sigue siendo visible y su flujo se conserva, pero no debe utilizarse como barrera de seguridad para datos reales.

## 3. Roles y permisos de referencia

`app_security.js` contiene IDs de roles, permisos y una matriz inicial independiente de la interfaz. `createAuthorizationService()` permite inyectar otra matriz validada; `can()` y `requirePermission()` centralizan la decisión y los errores de referencia. La matriz es una propuesta técnica pendiente de aprobación institucional; no asigna roles a las cuentas locales y no está conectada a controles visuales o de datos.

| Rol propuesto | Consultar expediente | Crear | Editar | Capturar datos técnicos | Revisar | Reportes | Administrar usuarios | Administrar dependencias | Consultar auditoría |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Administrador institucional | Sí | No | No | No | No | Sí | Sí | Sí | Sí |
| Responsable de dependencia | Sí | Sí | Sí | Sí | Sí | Sí | No | No | No |
| Capturista | Sí | Sí | Sí | Sí | No | Sí | No | No | No |
| Supervisor | Sí | No | No | No | Sí | Sí | No | No | No |
| Consulta | Sí | No | No | No | No | Sí | No | No | No |

Estos permisos no son facultades aprobadas. El backend debe mantener su propia política, negar por defecto y validar el permiso en cada endpoint. El método `AEEHSecurity.can()` de esta fase siempre deniega a la identidad local porque esta no recibe roles confiables. Ningún resultado de JavaScript será prueba de autorización institucional.

## 4. Contratos de servicios

`app_services.js` define contratos agnósticos al motor de datos:

| Servicio | Operaciones de contrato iniciales |
|---|---|
| AuthService | Obtener identidad y estado de sesión, iniciar, cerrar y solicitar revocación al proveedor. |
| UserService | Listar, consultar, guardar y retirar usuarios. |
| AuthorizationService | Consultar una capacidad desde la identidad recibida por el servicio. |
| ExpedienteService | Listar, consultar, crear, actualizar y archivar. |
| InmuebleService | Consultar y guardar datos del inmueble por expediente. |
| CensoService | Consultar y guardar Censo por servicio eléctrico. |
| LineaBaseService | Consultar y guardar la Línea Base. El contrato no define fórmulas. |
| MediaService | Listar, subir, consultar y retirar medios. |
| AuditService | Registrar y consultar eventos de auditoría según permiso. |

`createApiAdapter()` recibe servicios API inyectados que cumplen esos contratos. No contiene URLs, `fetch`, endpoints ni conexiones reales. Si el servicio API falla, el adaptador propaga el error; no cambia a almacenamiento local.

`createInMemoryAdapter({ mode: "synthetic" })` ofrece colecciones efímeras en memoria y exige que los registros y fixtures lleven `synthetic: true`. No usa `sessionStorage`, IndexedDB ni una base de datos. Esta marca ayuda a evitar errores de uso; no es una barrera contra una persona que modifique el código. El adaptador no está conectado a los módulos existentes.

## 5. Modelo de datos futuro

Se recomienda un modelo relacional por las relaciones e integridad requeridas. El motor queda pendiente. Campos JSON versionados pueden guardar respuestas flexibles, manteniendo claves foráneas para las relaciones principales.

- `dependencia`, `usuario` y `membresia_usuario_dependencia` enlazan identidad institucional, ámbito y roles.
- `expediente` referencia la dependencia responsable y el inmueble. Las asignaciones a usuarios se registran por separado.
- Registros de módulos se vinculan al expediente y conservan el esquema y versión de captura.
- `servicio_electrico` y `periodo_facturacion` conservan sus UUID y relaciones actuales.
- `censo_categoria` y `censo_fila` quedan vinculados al expediente, categoría y servicio. Las filas mantienen IDs estables y orden.
- `linea_base` conserva referencia a sus entradas y versión de cálculo.
- `documento` conserva metadatos, hash, tamaño y vínculos con expediente, servicio y periodo. El blob se guarda en almacenamiento privado.
- `avance_etapa` guarda estado, revisión de fuentes y versión de reglas que confirmaron la etapa.
- `evento_auditoria` registra actor, ámbito, expediente, operación, fecha y correlación, sin contraseñas ni tokens.

Las escrituras que cambien datos relacionados deben usar transacciones o control de versión (`ETag`/revisión) para evitar guardar una etapa contra datos que cambiaron concurrentemente.

## 6. Sesión y aislamiento futuro

En esta fase, `AEEHSecurity` centraliza el acceso al nombre de usuario local, programa, estado de sesión y clave de sesión de recibos. `app_state.js`, `linea_base.html`, los encabezados de usuario, los menús y `recibos_indexeddb.js` consumen esa fachada para los datos de identidad. El proveedor local reporta que la identidad está presente o ausente; no tiene expiración ni revocación porque no existe una sesión de servidor. Las claves de formulario y las claves heredadas de inmueble permanecen intactas para no causar pérdida de datos.

La identidad y sesión local son datos editables del navegador. El cliente no puede controlar expiración, revocación ni suplantación. En el futuro, el servidor emitirá y revocará sesiones, aplicará límites de inactividad y duración absoluta, y derivará el usuario desde una sesión validada. No se guardarán tokens de autenticación en Web Storage. Si se usan cookies, deberán ser `Secure`, `HttpOnly`, con `SameSite` apropiado, protección CSRF y verificación de origen. [OWASP: Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet) y [OWASP: CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

La API deberá verificar, para cada operación, que el expediente pertenece al ámbito y asignación del principal autenticado. El `ownerId`, `sessionId`, UUID, rol o dependencia enviados por el navegador no son autoritativos. Recibos y fotos tendrán almacenamiento privado, cuotas, verificación de archivo, escaneo donde se defina y URL de descarga de vigencia breve emitida tras autorización.

## 7. Endurecimiento del frontend y hosting

- Mantener texto de usuario en `textContent` o propiedades de formulario; al generar HTML dinámico, escapar según contexto. Evitar interpolar contenido no confiable en `innerHTML`.
- Inventariar scripts inline y recursos externos antes de adoptar una CSP. Preferir cabeceras CSP en el hosting/CDN y eliminar gradualmente handlers inline. Una CSP no sustituye autorización de servidor.
- Fijar versiones de dependencias y añadir SRI a scripts/estilos externos cuando el recurso lo permita. Revisar la necesidad de cargar scripts de terceros en páginas con datos del expediente.
- Repetir validación de archivos en el backend. Aplicar límites a tamaño comprimido y expandido, cantidad de entradas, dimensiones y tiempo de procesamiento; procesar archivos en cuarentena.
- No publicar hojas de trabajo, respaldos, fotografías personales, dependencias de desarrollo ni datos de usuarios en el artefacto del sitio. Usar un artefacto de publicación con lista permitida.
- GitHub Pages entrega recursos estáticos y no reemplaza una API, una base de datos ni un control de acceso. No se ha verificado qué cabeceras HTTP añade la configuración efectiva del sitio.

Las recomendaciones de control de scripts y autorización se alinean con OWASP: [CSP](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html), [autorización](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) y [seguridad REST](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html).

## 8. Riesgos abiertos

1. El login local, roles y permisos siguen siendo manipulables y no protegen datos reales.
2. El estado de formularios continúa en `sessionStorage`; los recibos siguen en IndexedDB local.
3. Las claves heredadas directas de dirección y geolocalización aún requieren migración compatible.
4. No hay autorización real por expediente ni dependencia hasta que exista API.
5. Fotos, libros y recibos requieren controles de servidor, cuotas, escaneo y política de retención.
6. Scripts externos, CSP, SRI, versiones de publicación y cabeceras dependen de una revisión de hosting.
7. `node_modules/` y recursos que no son necesarios para el sitio están rastreados. Se requiere determinar si son publicables y revisar el contenido de respaldos y recursos antes de excluirlos.
8. No se ejecutó un escáner completo de dependencias en esta fase porque el acceso al registro no estaba disponible en la auditoría anterior.

## 9. Archivos y componentes de Fase 1

- `app_security.js`: identidad local centralizada, contrato de proveedor, catálogo de roles/permisos y evaluación de capacidades de referencia.
- `app_services.js`: contratos, adaptador API inyectable y adaptador sintético en memoria.
- `app_state.js`, `recibos_indexeddb.js`, `index.html`, menús, Línea Base y módulos que muestran usuario o cierran sesión: integración de la fachada manteniendo las claves y flujos locales actuales.
- HTML de módulos: carga de los nuevos componentes antes de `app_state.js`.
- `tests/app_security.test.js` y `tests/app_services.test.js`: pruebas unitarias/sintéticas sin navegador ni datos persistidos.
- Este documento: diseño, límites y dependencias para la siguiente fase.

Los módulos de captura no se migran al adaptador de servicios en esta fase. Continúan usando sus mecanismos existentes. No se cambian cálculos, validaciones, IDs, relaciones, formularios, archivos ni registros.

## 10. Requisitos de Fase 2

Antes de crear una API:

1. Confirmar proveedor institucional OIDC y política para cuentas administradas por AEEH, recuperación de cuentas y MFA.
2. Aprobar roles, permisos y responsables de asignación/revisión.
3. Elegir dominio frontend/API, infraestructura, motor de base de datos y almacenamiento de archivos.
4. Definir clasificación de información, retención, borrado, respaldos, RPO/RTO y respuesta a incidentes.
5. Crear ambiente de desarrollo y pruebas con datos sintéticos, secretos fuera del repositorio y despliegues restringidos.
6. Especificar contratos de API versionados, esquemas, límites, auditoría y controles de concurrencia.
7. Diseñar exportación/importación y ensayos de migración que preserven UUID, asociaciones, periodos y metadatos de recibos.
8. Acordar criterios de publicación segura de Pages y revisar visibilidad del repositorio y lista de archivos publicados.

## 11. Decisiones institucionales pendientes

- Proveedor OIDC, autenticación administrada y MFA.
- Aprobación de roles, permisos y acceso de soporte interdependencias.
- Motor relacional y proveedor de API/hosting.
- Dominio, cabeceras HTTP y proceso de despliegue.
- Clasificación, retención y ubicación geográfica de los datos.
- Antimalware/CDR, límites de archivos, respaldo y recuperación.
- Uso de auditoría, plazo de conservación y personas autorizadas a consultarla.
- Tratamiento autorizado de datos locales existentes y de los recursos rastreados en Git.

## 12. Pruebas y alcance de esta fase

Las pruebas unitarias de la capa central verifican estructura de roles y permisos, denegación por defecto de la identidad local, contrato común para los dos tipos futuros de proveedor, contexto local de sesión y aislamiento de adaptadores sintéticos. Las pruebas del adaptador API usan funciones falsas en memoria; no hacen llamadas de red.

Estas pruebas no acreditan autenticación real, autorización de backend, protección CSRF, aislamiento multiusuario institucional, seguridad de archivos en servidor ni operación con GitHub Pages. Esas validaciones requieren que existan los servicios de Fase 2 y ambientes aislados.
