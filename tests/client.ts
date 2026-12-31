import { dispatch } from "@/api";

/** Drives the real API handlers the way a browser would, cookie and origin included. */
export class Client {
  cookie = "";
  headers: Record<string, string>;
  constructor(headers: Record<string, string> = {}) { this.headers = { "x-forwarded-for": `anon-${Math.random()}`, ...headers }; }
  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await dispatch(new Request(`http://app.test/api${path}`, {
      method, headers: { origin: "http://app.test", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...this.headers, ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }));
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    return res;
  }
  async call(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const res = await this.raw(method, path, body, headers);
    return { status: res.status, data: (await res.json()) as any };
  }
  async ok(method: string, path: string, body?: unknown) {
    const r = await this.call(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
}

let n = 0;
const run = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
/** A signed-up, verified person. */
export async function person(name = "Asha Rao") {
  const c = new Client({ "x-forwarded-for": `${run}.${++n}` });
  const email = `p${n}.${Date.now()}@example.com`;
  const { devLink } = await c.ok("POST", "/auth/signup", { name, email, password: "correct horse battery" });
  await c.ok("POST", "/auth/verify", { token: new URL(devLink).searchParams.get("token") });
  return Object.assign(c, { email });
}
export async function owner(type: "business" | "agency" = "business", currency = "INR") {
  const c = await person();
  const { id } = await c.ok("POST", "/workspaces", { name: `Test ${type} ${n}`, type, currency, city: "Pune", country: "IN" });
  return Object.assign(c, { ws: id as string });
}
export async function join(admin: Client & { ws: string }, role: string, ws = admin.ws) {
  const c = await person("Team Member");
  const { devLink } = await admin.ok("POST", `/w/${ws}/team/invites`, { email: c.email, role });
  await c.ok("POST", "/invites/accept", { token: new URL(devLink).searchParams.get("token") });
  return c;
}
