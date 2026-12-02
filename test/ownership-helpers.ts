import assert from "node:assert/strict";

// Cuentas para las pruebas de propiedad (fase 4): un administrador con cuenta ("duenio") y dos invitados ("ana" y "beto").
// Requiere NEXUSJUTSU_DATA_DIR ya fijado y el registro de next/server hecho por el archivo de pruebas.
const LOCAL = "http://127.0.0.1:3000";
const PUBLIC = "https://equipo.tailnet.ts.net";
export type Body = unknown | FormData;
export type Init = { method?: string; body?: Body; headers?: Record<string, string> };

/** Petición desde este equipo sin cuenta: principal «dev», administrador sin userId. */
export function local(path: string, { method = "GET", body, headers = {} }: Init = {}) {
  const form = body instanceof FormData;
  return new Request(`${LOCAL}${path}`, {
    method, body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    headers: { Host: "127.0.0.1:3000", Origin: LOCAL, "Sec-Fetch-Site": "same-origin", ...(form || body === undefined ? {} : { "content-type": "application/json" }), ...headers },
  });
}

/** Petición desde el navegador remoto con la cookie de una cuenta. */
export function remote(cookie: string, path: string, { method = "GET", body, headers = {} }: Init = {}) {
  const form = body instanceof FormData;
  return new Request(`${LOCAL}${path}`, {
    method, body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    headers: {
      Host: "equipo.tailnet.ts.net", "X-Forwarded-Proto": "https", "X-Forwarded-For": "100.64.0.7", Origin: PUBLIC, "Sec-Fetch-Site": "same-origin",
      ...(form || body === undefined ? {} : { "content-type": "application/json" }), Cookie: cookie, ...headers,
    },
  });
}

export const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });

let client = 10;
export async function signIn(username: string, password: string) {
  const login = await import("../app/api/auth/login/route.ts");
  const response = await login.POST(new Request(`${LOCAL}/api/auth/login`, {
    method: "POST", body: JSON.stringify({ username, password }),
    headers: { Host: "equipo.tailnet.ts.net", "X-Forwarded-Proto": "https", "X-Forwarded-For": `100.64.1.${++client}`, Origin: PUBLIC, "Sec-Fetch-Site": "same-origin", "content-type": "application/json" },
  }));
  assert.equal(response.status, 200, await response.clone().text());
  return response.headers.get("Set-Cookie")!.split(";")[0];
}

export async function createGuest(username: string, password = "contraseña-invitado") {
  const users = await import("../app/api/users/route.ts");
  const created = await users.POST(local("/api/users", { method: "POST", body: { username, password, role: "guest" } }));
  assert.equal(created.status, 201, await created.clone().text());
  return signIn(username, password);
}

/** Crea el administrador principal y dos invitados, y devuelve sus cookies. */
export async function accounts() {
  const setup = await import("../app/api/auth/setup/route.ts");
  const created = await setup.POST(local("/api/auth/setup", { method: "POST", body: { username: "duenio", password: "contraseña-admin" } }));
  assert.equal(created.status, 201, await created.clone().text());
  return { admin: await signIn("duenio", "contraseña-admin"), ana: await createGuest("ana"), beto: await createGuest("beto") };
}

export const png = (label = "foto") => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), label], "foto.png", { type: "image/png" });

export function form(fields: Record<string, string | File | File[]>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const item of Array.isArray(value) ? value : [value]) body.append(key, item);
  return body;
}
