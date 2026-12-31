import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { databaseUrl } from "./env";

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const hmac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("hex");

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const N = 32768, R = 8, P = 1;
const derive = (pw: string, salt: Buffer, n = N) =>
  new Promise<Buffer>((ok, no) =>
    scrypt(pw.normalize("NFKC"), salt, 32, { N: n, r: R, p: P, maxmem: 128 * n * R * 2 }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString("base64")}$${(await derive(pw, salt)).toString("base64")}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const [, n, salt, key] = stored.split("$");
  return safeEqual((await derive(pw, Buffer.from(salt, "base64"), Number(n))).toString("base64"), key);
}

function masterKey() {
  const k = process.env.ENCRYPTION_KEY;
  if (k) {
    const buf = Buffer.from(k, "base64");
    if (buf.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded");
    return buf;
  }
  if (process.env.NODE_ENV === "production" && databaseUrl && process.env.SANDBOX !== "true") throw new Error("ENCRYPTION_KEY is required once a database is connected");
  return createHash("sha256").update("development-only-key").digest();
}

/** AES-256-GCM. The workspace id is bound as associated data, so a row copied to another tenant will not decrypt. */
export function encrypt(value: unknown, aad: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", masterKey(), iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}
export function decrypt<T>(sealed: string, aad: string): T {
  const [, iv, tag, body] = sealed.split(".");
  const d = createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(iv, "base64"))
    .setAAD(Buffer.from(aad)).setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8")) as T;
}

/** Signed, expiring value for OAuth state. */
export function sign(value: unknown, ttlMs = 600_000) {
  const body = Buffer.from(JSON.stringify({ v: value, x: Date.now() + ttlMs })).toString("base64url");
  return `${body}.${hmac(masterKey().toString("hex"), body)}`;
}
export function unsign<T>(token: string): T | null {
  const [body, mac] = (token ?? "").split(".");
  if (!body || !mac || !safeEqual(mac, hmac(masterKey().toString("hex"), body))) return null;
  const { v, x } = JSON.parse(Buffer.from(body, "base64url").toString());
  return x > Date.now() ? (v as T) : null;
}
