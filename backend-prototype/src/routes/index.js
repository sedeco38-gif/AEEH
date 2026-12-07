import { getApiInfo, getHealth, getReadiness } from "./diagnostics.js";

const routeDefinitions = new Map([
  ["/api/v1", (config) => getApiInfo(config.environment)],
  ["/api/v1/health", () => getHealth()],
  ["/api/v1/ready", () => getReadiness()],
]);

export function routeLabel(pathname) {
  return routeDefinitions.has(pathname) ? pathname : "unmatched";
}

export function hasRoute(pathname) {
  return routeDefinitions.has(pathname);
}

export function resolveRoute(method, pathname, config) {
  const handler = routeDefinitions.get(pathname);
  if (!handler) {
    return { status: 404, headers: {}, body: { error: { code: "NOT_FOUND", message: "Ruta no encontrada." } } };
  }
  if (method !== "GET") {
    return { status: 405, headers: { Allow: "GET, OPTIONS" }, body: { error: { code: "METHOD_NOT_ALLOWED", message: "Método no permitido." } } };
  }
  return { status: 200, headers: {}, body: handler(config) };
}
