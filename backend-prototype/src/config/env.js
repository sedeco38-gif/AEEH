const DEFAULT_PORT = 4317;
const DEFAULT_MAX_BODY_BYTES = 16 * 1024;
const MAX_ALLOWED_BODY_BYTES = 1024 * 1024;
const ALLOWED_ENVIRONMENTS = new Set(["local", "test"]);
const LOOPBACK_HOST = "127.0.0.1";

function parseInteger(value, name, { min, max, fallback }) {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(String(value))) {
    throw new Error(`${name} debe ser un entero decimal.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} debe estar entre ${min} y ${max}.`);
  }
  return parsed;
}

function validateAllowedOrigins(origins) {
  if (!Array.isArray(origins)) {
    throw new Error("allowedOrigins debe ser una lista de orígenes exactos.");
  }
  if (origins.some((origin) => !origin || origin === "*")) {
    throw new Error("ALLOWED_ORIGINS requiere orígenes exactos; no se permite '*'.");
  }

  const unique = new Set();
  for (const origin of origins) {
    if (typeof origin !== "string") {
      throw new Error("ALLOWED_ORIGINS contiene un origen no válido.");
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error("ALLOWED_ORIGINS contiene un origen no válido.");
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) {
      throw new Error("Cada entrada de ALLOWED_ORIGINS debe ser un origen HTTP(S) exacto, sin ruta.");
    }
    unique.add(origin);
  }
  return [...unique];
}

function parseAllowedOrigins(value = "") {
  if (typeof value !== "string") {
    throw new Error("ALLOWED_ORIGINS debe ser una lista de texto.");
  }
  if (!value.trim()) return [];
  return validateAllowedOrigins(value.split(",").map((item) => item.trim()));
}

export function validateServerConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("La configuración del servidor debe ser un objeto.");
  }
  if (config.host !== LOOPBACK_HOST) {
    throw new Error("El servidor solo puede enlazarse a 127.0.0.1.");
  }
  if (!ALLOWED_ENVIRONMENTS.has(config.environment)) {
    throw new Error("AEEH_ENV solo puede ser 'local' o 'test' en este prototipo.");
  }
  if (!Number.isSafeInteger(config.port) || config.port < 1 || config.port > 65535) {
    if (!(config.environment === "test" && config.port === 0)) {
      throw new Error("PORT debe ser un entero entre 1 y 65535.");
    }
  }
  if (!Number.isSafeInteger(config.maxBodyBytes) || config.maxBodyBytes < 1 || config.maxBodyBytes > MAX_ALLOWED_BODY_BYTES) {
    throw new Error(`MAX_BODY_BYTES debe estar entre 1 y ${MAX_ALLOWED_BODY_BYTES}.`);
  }

  return Object.freeze({
    host: LOOPBACK_HOST,
    port: config.port,
    environment: config.environment,
    maxBodyBytes: config.maxBodyBytes,
    allowedOrigins: Object.freeze(validateAllowedOrigins(config.allowedOrigins)),
  });
}

export function createConfig(env = process.env) {
  const environment = String(env.AEEH_ENV ?? "local").trim().toLowerCase();
  if (!ALLOWED_ENVIRONMENTS.has(environment)) {
    throw new Error("AEEH_ENV solo puede ser 'local' o 'test' en este prototipo.");
  }

  return validateServerConfig({
    host: LOOPBACK_HOST,
    port: parseInteger(env.PORT, "PORT", { min: 1, max: 65535, fallback: DEFAULT_PORT }),
    environment,
    maxBodyBytes: parseInteger(env.MAX_BODY_BYTES, "MAX_BODY_BYTES", {
      min: 1,
      max: MAX_ALLOWED_BODY_BYTES,
      fallback: DEFAULT_MAX_BODY_BYTES,
    }),
    allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
  });
}

export const configLimits = Object.freeze({
  defaultPort: DEFAULT_PORT,
  defaultMaxBodyBytes: DEFAULT_MAX_BODY_BYTES,
  maxAllowedBodyBytes: MAX_ALLOWED_BODY_BYTES,
});
