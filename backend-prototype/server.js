import { randomUUID } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createConfig, validateServerConfig } from "./src/config/env.js";
import { enforceBodyLimit, BodyTooLargeError, InvalidBodyError } from "./src/middleware/body-limit.js";
import { sendError } from "./src/middleware/error-handler.js";
import { logRequest } from "./src/middleware/request-logger.js";
import { applyCors, applySecurityHeaders, SECURITY_HEADERS } from "./src/middleware/security.js";
import { hasRoute, resolveRoute, routeLabel } from "./src/routes/index.js";

const HOST = "127.0.0.1";

function requestPath(request) {
  if (typeof request.url !== "string" || !request.url.startsWith("/")) {
    throw new URIError("Malformed request target.");
  }
  const parsed = new URL(request.url, `http://${HOST}`);
  return decodeURIComponent(parsed.pathname);
}

function json(response, status, payload, extraHeaders = {}) {
  response.statusCode = status;
  for (const [name, value] of Object.entries(extraHeaders)) response.setHeader(name, value);
  response.end(JSON.stringify(payload));
}

export function createServer(config = createConfig(), { logger = console } = {}) {
  const validatedConfig = validateServerConfig(config);
  const server = createHttpServer({ maxHeaderSize: 8 * 1024 }, async (request, response) => {
    const startedAt = process.hrtime.bigint();
    const requestId = randomUUID();
    let status = 500;
    let label = "unmatched";

    applySecurityHeaders(response);
    response.setHeader("X-Request-Id", requestId);

    const finishLog = () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      logRequest(logger, { requestId, method: request.method ?? "UNKNOWN", route: label, status, durationMs: Math.max(0, Math.round(durationMs)) });
    };
    response.once("finish", finishLog);

    try {
      await enforceBodyLimit(request, validatedConfig.maxBodyBytes);
      const pathname = requestPath(request);
      label = routeLabel(pathname);
      if (request.method === "OPTIONS" && !hasRoute(pathname)) {
        status = 404;
        json(response, status, { error: { code: "NOT_FOUND", message: "Ruta no encontrada." }, requestId });
        return;
      }

      const cors = applyCors(request, response, validatedConfig.allowedOrigins);
      if (!cors.allowed) {
        status = 403;
        json(response, status, { error: { code: "CORS_DENIED", message: "Origen no permitido." }, requestId });
        return;
      }
      if (request.method === "OPTIONS") {
        status = 204;
        response.setHeader("Allow", "GET, OPTIONS");
        response.statusCode = status;
        response.end();
        return;
      }

      const result = resolveRoute(request.method, pathname, validatedConfig);
      status = result.status;
      if (result.status === 405) response.setHeader("Allow", result.headers.Allow);
      json(response, result.status, { ...result.body, ...(result.body.error ? { requestId } : {}) });
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        status = 413;
        response.setHeader("Connection", "close");
        sendError(response, { status, code: "BODY_TOO_LARGE", message: "El cuerpo de la solicitud excede el límite permitido.", requestId });
      } else if (error instanceof InvalidBodyError || error instanceof URIError) {
        status = 400;
        sendError(response, { status, code: "BAD_REQUEST", message: "La solicitud no es válida.", requestId });
      } else {
        status = 500;
        sendError(response, { status, code: "INTERNAL_ERROR", message: "No fue posible procesar la solicitud.", requestId });
      }
    }
  });

  server.requestTimeout = 10_000;
  server.headersTimeout = 12_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 100;

  server.on("clientError", (_error, socket) => {
    if (socket.destroyed || !socket.writable) return;
    const requestId = randomUUID();
    const body = JSON.stringify({
      error: { code: "BAD_REQUEST", message: "La solicitud HTTP no es válida." },
      requestId,
    });
    const headers = {
      ...SECURITY_HEADERS,
      "Content-Length": Buffer.byteLength(body),
      "X-Request-Id": requestId,
      Connection: "close",
    };
    const headerLines = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join("");
    socket.end(
      "HTTP/1.1 400 Bad Request\r\n" +
      headerLines +
      "\r\n" +
      body,
    );
  });

  return server;
}

export async function startServer(config = createConfig(), { logger = console } = {}) {
  const validatedConfig = validateServerConfig(config);
  const server = createServer(validatedConfig, { logger });
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(validatedConfig.port, HOST, () => {
      server.off("error", onError);
      resolve(server);
    });
  });
  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  try {
    const config = createConfig();
    const server = await startServer(config);
    console.info(JSON.stringify({ event: "server_started", host: HOST, port: server.address().port, environment: config.environment }));
  } catch {
    console.error("No se pudo iniciar el prototipo. Verifique la configuración local.");
    process.exitCode = 1;
  }
}
