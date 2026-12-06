/**
 * Static credential check for the Claude custom connector: the person who
 * adds the connector stores the token once in Claude, which sends it on every
 * request as `Authorization: Bearer <token>` or `x-api-key: <token>`.
 * Tokens are never read from the URL.
 */
const MIN_TOKEN_LENGTH = 32;

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/** Compares SHA-256 digests so the comparison time does not depend on the secret. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function presentedToken(headers: Headers): string | null {
  const auth = headers.get("authorization");
  if (auth) {
    const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    return m?.[1] ?? null;
  }
  return headers.get("x-api-key")?.trim() || null;
}

export type AuthResult = "ok" | "missing-config" | "denied";

/** Fails closed: without a configured token of a sane length, nobody gets in. */
export async function checkAuth(headers: Headers, configured: string | undefined): Promise<AuthResult> {
  // A value piped from Windows can carry a BOM or a trailing CR: ignore them.
  const expected = configured?.replace(/^\uFEFF/, "").trim();
  if (!expected || expected.length < MIN_TOKEN_LENGTH) return "missing-config";
  const token = presentedToken(headers);
  if (!token) return "denied";
  return (await sameSecret(token, expected)) ? "ok" : "denied";
}
