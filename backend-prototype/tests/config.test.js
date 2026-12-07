import test from "node:test";
import assert from "node:assert/strict";
import { createConfig } from "../src/config/env.js";

test("configuración usa valores locales seguros por defecto", () => {
  const config = createConfig({});
  assert.deepEqual(config, {
    host: "127.0.0.1",
    port: 4317,
    environment: "local",
    maxBodyBytes: 16 * 1024,
    allowedOrigins: [],
  });
  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.isFrozen(config.allowedOrigins), true);
});

test("acepta configuración local válida y orígenes exactos", () => {
  const config = createConfig({ PORT: "4318", AEEH_ENV: "test", MAX_BODY_BYTES: "2048", ALLOWED_ORIGINS: "http://127.0.0.1:5500,https://aeeh.example" });
  assert.equal(config.port, 4318);
  assert.equal(config.environment, "test");
  assert.equal(config.maxBodyBytes, 2048);
  assert.deepEqual(config.allowedOrigins, ["http://127.0.0.1:5500", "https://aeeh.example"]);
});

test("rechaza puertos malformados o fuera del rango", () => {
  for (const port of ["0", "65536", "4.2", "abc", "-1"]) {
    assert.throws(() => createConfig({ PORT: port }), /PORT/);
  }
});

test("rechaza ambientes no locales, incluido production", () => {
  for (const environment of ["production", "development", "staging"]) {
    assert.throws(() => createConfig({ AEEH_ENV: environment }), /AEEH_ENV/);
  }
});

test("limita tamaño y valida enteros de MAX_BODY_BYTES", () => {
  assert.throws(() => createConfig({ MAX_BODY_BYTES: "0" }), /MAX_BODY_BYTES/);
  assert.throws(() => createConfig({ MAX_BODY_BYTES: "1048577" }), /MAX_BODY_BYTES/);
  assert.throws(() => createConfig({ MAX_BODY_BYTES: "16kb" }), /MAX_BODY_BYTES/);
});

test("rechaza CORS comodín, rutas y orígenes no HTTP(S)", () => {
  for (const origins of ["*", "http://localhost:3000/path", "file://local", "http://localhost:3000/"]) {
    assert.throws(() => createConfig({ ALLOWED_ORIGINS: origins }), /ALLOWED_ORIGINS/);
  }
});
