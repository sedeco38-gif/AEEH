export const API_VERSION = "0.1.0";
export const SERVICE_NAME = "aeeh-backend-prototype";

export function getApiInfo(environment) {
  return {
    name: SERVICE_NAME,
    version: API_VERSION,
    status: "prototype",
    environment,
  };
}

export function getHealth() {
  return { status: "alive" };
}

export function getReadiness() {
  return {
    status: "local_ready",
    productionReady: false,
    externalDependencies: {
      database: "not_configured",
      identityProvider: "not_configured",
      objectStorage: "not_configured",
    },
  };
}
