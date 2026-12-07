export const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
});

export function applySecurityHeaders(response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
}

export function applyCors(request, response, allowedOrigins) {
  const origin = request.headers.origin;
  const isOptions = request.method === "OPTIONS";
  const requestedMethod = request.headers["access-control-request-method"];
  const requestedHeaders = request.headers["access-control-request-headers"];
  const hasPreflightHeaders = requestedMethod !== undefined || requestedHeaders !== undefined;

  if (origin && !allowedOrigins.includes(origin)) return { allowed: false, preflight: isOptions };
  if (isOptions && hasPreflightHeaders && !origin) return { allowed: false, preflight: true };

  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }

  if (!isOptions || !hasPreflightHeaders) return { allowed: true, preflight: false };

  if (!requestedMethod || requestedMethod.toUpperCase() !== "GET" || requestedHeaders) {
    return { allowed: false, preflight: true };
  }

  response.setHeader("Access-Control-Allow-Methods", "GET");
  response.setHeader("Access-Control-Max-Age", "300");
  return { allowed: true, preflight: true };
}
