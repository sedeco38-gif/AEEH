import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { readFile } from "node:fs/promises";
import { createServer, startServer } from "../server.js";
import { normalizeLoggedMethod } from "../src/middleware/request-logger.js";

const logEntries = [];
const server = createServer({
  host: "127.0.0.1",
  port: 0,
  environment: "test",
  maxBodyBytes: 32,
  allowedOrigins: ["http://127.0.0.1:5500"],
}, { logger: { info: (entry) => logEntries.push(entry) } });
let port;

function testConfig(overrides = {}) {
  return {
    host: "127.0.0.1",
    port: 0,
    environment: "test",
    maxBodyBytes: 32,
    allowedOrigins: ["http://127.0.0.1:5500"],
    ...overrides,
  };
}

function request({ path = "/api/v1", method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.once("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

before(async () => {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  port = server.address().port;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("listener is bound only to IPv4 loopback", () => {
  assert.equal(server.address().address, "127.0.0.1");
});

test("createServer rejects manually constructed invalid configuration", () => {
  for (const [overrides, message] of [
    [{ host: "0.0.0.0" }, /127\.0\.0\.1/],
    [{ port: 65536 }, /PORT/],
    [{ environment: "production" }, /AEEH_ENV/],
    [{ allowedOrigins: ["*"] }, /ALLOWED_ORIGINS/],
    [{ allowedOrigins: ["http://localhost:3000/path"] }, /ALLOWED_ORIGINS/],
    [{ maxBodyBytes: 0 }, /MAX_BODY_BYTES/],
    [{ environment: "local", port: 0 }, /PORT/],
  ]) {
    assert.throws(() => createServer(testConfig(overrides)), message);
  }
  assert.throws(() => createServer(null), /objeto/);
});

test("startServer rejects manually constructed invalid configuration before binding", async () => {
  await assert.rejects(startServer(testConfig({ allowedOrigins: ["*"] })), /ALLOWED_ORIGINS/);
  await assert.rejects(startServer(testConfig({ host: "0.0.0.0" })), /127\.0\.0\.1/);
  await assert.rejects(startServer(testConfig({ maxBodyBytes: 0 })), /MAX_BODY_BYTES/);
});

test("startServer inicia una instancia local con puerto efímero para pruebas", async () => {
  const started = await startServer(testConfig({ allowedOrigins: [] }), { logger: { info() {} } });
  assert.equal(started.address().address, "127.0.0.1");
  assert.ok(started.address().port > 0);
  await new Promise((resolve, reject) => started.close((error) => error ? reject(error) : resolve()));
});

test("GET /api/v1 returns non-sensitive prototype metadata", async () => {
  const response = await request({ path: "/api/v1" });
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.body), {
    name: "aeeh-backend-prototype",
    version: "0.1.0",
    status: "prototype",
    environment: "test",
  });
  assert.equal(response.body.includes("secret"), false);
  assert.equal(response.body.includes("127.0.0.1"), false);
});

test("health and readiness distinguish local readiness from production", async () => {
  const health = await request({ path: "/api/v1/health" });
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { status: "alive" });

  const ready = await request({ path: "/api/v1/ready" });
  assert.equal(ready.status, 200);
  assert.deepEqual(JSON.parse(ready.body), {
    status: "local_ready",
    productionReady: false,
    externalDependencies: {
      database: "not_configured",
      identityProvider: "not_configured",
      objectStorage: "not_configured",
    },
  });
});

test("unknown paths return JSON 404 and known routes reject other methods", async () => {
  const missing = await request({ path: "/api/v1/missing" });
  assert.equal(missing.status, 404);
  assert.equal(JSON.parse(missing.body).error.code, "NOT_FOUND");

  const wrongMethod = await request({ path: "/api/v1/health", method: "POST" });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.allow, "GET, OPTIONS");
  assert.equal(JSON.parse(wrongMethod.body).error.code, "METHOD_NOT_ALLOWED");
});

test("rejects oversized bodies and any body on diagnostics routes", async () => {
  const tooLarge = await request({ path: "/api/v1/health", method: "POST", headers: { "content-length": "33" }, body: "x".repeat(33) });
  assert.equal(tooLarge.status, 413);
  assert.equal(JSON.parse(tooLarge.body).error.code, "BODY_TOO_LARGE");

  const bodyOnGet = await request({ path: "/api/v1/health", headers: { "content-length": "1" }, body: "x" });
  assert.equal(bodyOnGet.status, 400);
  assert.equal(JSON.parse(bodyOnGet.body).error.code, "BAD_REQUEST");
});

test("malformed percent-encoding is rejected with generic 400", async () => {
  const response = await request({ path: "/api/v1/%ZZ" });
  assert.equal(response.status, 400);
  assert.equal(JSON.parse(response.body).error.code, "BAD_REQUEST");
});

test("security headers are present and cache is disabled", async () => {
  const response = await request({ path: "/api/v1/health" });
  for (const [header, expected] of [
    ["x-content-type-options", "nosniff"],
    ["x-frame-options", "DENY"],
    ["referrer-policy", "no-referrer"],
    ["cache-control", "no-store"],
    ["content-type", "application/json; charset=utf-8"],
    ["cross-origin-resource-policy", "same-origin"],
  ]) assert.equal(response.headers[header], expected);
  assert.match(response.headers["content-security-policy"], /default-src 'none'/);
  assert.ok(response.headers["x-request-id"]);
});

test("CORS accepts exact configured origin and never enables credentials or wildcard", async () => {
  const allowed = await request({ path: "/api/v1/health", headers: { origin: "http://127.0.0.1:5500" } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers["access-control-allow-origin"], "http://127.0.0.1:5500");
  assert.equal(allowed.headers["access-control-allow-credentials"], undefined);

  const denied = await request({ path: "/api/v1/health", headers: { origin: "http://evil.example" } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers["access-control-allow-origin"], undefined);
  assert.equal(denied.body.includes("*"), false);
});

test("OPTIONS is coherent for preflight and ordinary requests", async () => {
  const allowed = await request({ method: "OPTIONS", path: "/api/v1/health", headers: {
    origin: "http://127.0.0.1:5500",
    "access-control-request-method": "GET",
  } });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.allow, "GET, OPTIONS");
  assert.equal(allowed.headers["access-control-allow-methods"], "GET");

  const denied = await request({ method: "OPTIONS", path: "/api/v1/health", headers: {
    origin: "http://127.0.0.1:5500",
    "access-control-request-method": "POST",
  } });
  assert.equal(denied.status, 403);

  const withOrigin = await request({ method: "OPTIONS", path: "/api/v1/health", headers: {
    origin: "http://127.0.0.1:5500",
  } });
  assert.equal(withOrigin.status, 204);
  assert.equal(withOrigin.headers["access-control-allow-origin"], "http://127.0.0.1:5500");
  assert.equal(withOrigin.headers["access-control-allow-methods"], undefined);

  const withoutOrigin = await request({ method: "OPTIONS", path: "/api/v1/health" });
  assert.equal(withoutOrigin.status, 204);
  assert.equal(withoutOrigin.headers.allow, "GET, OPTIONS");
  assert.equal(withoutOrigin.headers["access-control-allow-origin"], undefined);

  const missingOriginOnPreflight = await request({ method: "OPTIONS", path: "/api/v1/health", headers: {
    "access-control-request-method": "GET",
  } });
  assert.equal(missingOriginOnPreflight.status, 403);

  const unknown = await request({ method: "OPTIONS", path: "/api/v1/unknown", headers: {
    origin: "http://127.0.0.1:5500",
    "access-control-request-method": "GET",
  } });
  assert.equal(unknown.status, 404);
});

test("malformed HTTP syntax receives a bounded 400 response", async () => {
  const responseText = await new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let data = "";
    socket.setTimeout(2000, () => socket.destroy(new Error("Timeout esperando respuesta HTTP")));
    socket.on("connect", () => socket.write("GET /api/v1 HTTP/1.1\r\nHost: 127.0.0.1\r\nBrokenHeader\r\n\r\n"));
    socket.on("data", (chunk) => { data += chunk.toString("utf8"); });
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
  });
  assert.match(responseText, /^HTTP\/1\.1 400/);
  assert.match(responseText, /BAD_REQUEST/);
  assert.match(responseText, /Cache-Control: no-store/i);
  assert.match(responseText, /Content-Security-Policy:/i);
  assert.match(responseText, /X-Request-Id: [0-9a-f-]{36}/i);
  assert.equal(responseText.includes("server.js"), false);
  assert.equal(responseText.includes("stack"), false);
});

test("unexpected errors return generic 500 without stack or internal details", async () => {
  const originalStringify = JSON.stringify;
  let injectedFailure = false;
  JSON.stringify = function (value, replacer, space) {
    if (!injectedFailure && value?.name === "aeeh-backend-prototype") {
      injectedFailure = true;
      throw new Error("SENSITIVE_INTERNAL_MARKER D:\\private\\server.js");
    }
    return originalStringify.call(this, value, replacer, space);
  };
  let response;
  try {
    response = await request({ path: "/api/v1" });
  } finally {
    JSON.stringify = originalStringify;
  }
  assert.equal(injectedFailure, true);
  assert.equal(response.status, 500);
  assert.equal(JSON.parse(response.body).error.code, "INTERNAL_ERROR");
  assert.equal(response.body.includes("SENSITIVE_INTERNAL_MARKER"), false);
  assert.equal(response.body.includes("server.js"), false);
  assert.equal(response.body.includes("at "), false);
});

test("chunked request body above the limit receives 413", async () => {
  const response = await request({
    path: "/api/v1/health",
    method: "POST",
    headers: { "transfer-encoding": "chunked" },
    body: "synthetic-chunk-".repeat(4),
  });
  assert.equal(response.status, 413);
  assert.equal(JSON.parse(response.body).error.code, "BODY_TOO_LARGE");
});

test("technical logs omit query strings, sensitive headers and request bodies", async () => {
  const beforeCount = logEntries.length;
  const syntheticBody = "synthetic-private-body-marker";
  await request({
    path: "/api/v1/health?email=private@example.invalid",
    method: "POST",
    headers: {
      authorization: "Bearer test-secret",
      "content-length": String(Buffer.byteLength(syntheticBody)),
    },
    body: syntheticBody,
  });
  await new Promise((resolve) => setImmediate(resolve));
  const serialized = JSON.stringify(logEntries.slice(beforeCount));
  assert.equal(serialized.includes("private@example.invalid"), false);
  assert.equal(serialized.includes("Bearer"), false);
  assert.equal(serialized.includes("test-secret"), false);
  assert.equal(serialized.includes(syntheticBody), false);
});

test("custom HTTP methods are logged as OTHER", async () => {
  assert.equal(normalizeLoggedMethod("SYNTHETIC-SECRET-TOKEN"), "OTHER");
  const beforeCount = logEntries.length;
  const customMethod = "PURGE";
  const response = await request({ path: "/api/v1/health", method: customMethod });
  assert.equal(response.status, 405);
  await new Promise((resolve) => setImmediate(resolve));
  const entries = logEntries.slice(beforeCount);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].method, "OTHER");
  assert.equal(JSON.stringify(entries).includes(customMethod), false);
});

test("prototype declares no external dependency or outbound client", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
  assert.deepEqual(packageJson.dependencies ?? {}, {});
  assert.equal(/from\s+["'](?:pg|mysql|mongodb|mssql|axios|node-fetch)["']/.test(source), false);
  assert.equal(/\b(fetch|WebSocket)\s*\(/.test(source), false);
});
