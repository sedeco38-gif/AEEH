export function sendError(response, { status = 500, code = "INTERNAL_ERROR", message = "No fue posible procesar la solicitud.", requestId }) {
  if (response.headersSent || response.destroyed) return;
  response.statusCode = status;
  response.end(JSON.stringify({
    error: { code, message },
    requestId,
  }));
}
