export class BodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds configured limit.");
    this.name = "BodyTooLargeError";
  }
}

export class InvalidBodyError extends Error {
  constructor() {
    super("Request body is not permitted for this endpoint.");
    this.name = "InvalidBodyError";
  }
}

export async function enforceBodyLimit(request, maxBytes) {
  const contentLength = request.headers["content-length"];
  if (contentLength !== undefined) {
    if (!/^\d+$/.test(contentLength)) throw new InvalidBodyError();
    if (Number(contentLength) > maxBytes) throw new BodyTooLargeError();
  }

  let observedBytes = 0;
  for await (const chunk of request) {
    observedBytes += chunk.length;
    if (observedBytes > maxBytes) throw new BodyTooLargeError();
  }
  if (observedBytes > 0) throw new InvalidBodyError();
}
