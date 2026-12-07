const LOGGABLE_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

export function normalizeLoggedMethod(method) {
  return LOGGABLE_METHODS.has(method) ? method : "OTHER";
}

export function logRequest(logger, { requestId, method, route, status, durationMs }) {
  const entry = Object.freeze({
    event: "http_request",
    requestId,
    method: normalizeLoggedMethod(method),
    route,
    status,
    durationMs,
  });
  if (typeof logger?.info === "function") logger.info(entry);
}
