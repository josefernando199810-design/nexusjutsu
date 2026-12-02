import assert from "node:assert/strict";

// Cuentas para las pruebas de propiedad (fase 4): un administrador con cuenta ("duenio") y dos invitados ("ana" y "beto").
// Requiere NEXUSJUTSU_DATA_DIR ya fijado y el registro de next/server hecho por el archivo de pruebas.
const LOCAL = "http://127.0.0.1:3000";
const PUBLIC = "https://equipo.tailnet.ts.net";
export type Body = unknown | FormData;
export type Init = { method?: string; body?: Body; headers?: Record<string, string> };

/** Petición desde este equipo sin cuenta: principal «dev» (administrador sin userId) solo mientras no haya cuentas. */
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

/**
 * Una generación creada por el servidor, como las que dejan las herramientas o el modo clásico. Por la API, el registro
 * manual es solo de administración y solo terminal (revisión de seguridad, punto 1). ownerId null: sin dueño.
 */
export async function seedGeneration(ownerId: string | null, init: Record<string, unknown> = {}) {
  const { createGeneration } = await import("../lib/library/generations.ts");
  const tool = typeof init.tool === "string" ? init.tool : "text-to-image";
  return createGeneration({ tool, title: tool, ...init, ...(ownerId ? { ownerId } : {}) });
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

// Con cuentas creadas, una petición local sin sesión ya no es administración (revisión de seguridad, punto 7): las cuentas
// de invitado las crea la administración con su cookie.
let adminCookie: string | null = null;

/** Administración sin cuenta (equipo local sin cuentas, contraseña Basic o desarrollo): para crear registros sin dueño. */
export const LEGACY_ADMIN = { kind: "dev", role: "admin", userId: null, username: null } as const;

/**
 * Reproduce el flujo real de una cuenta creada por la administración: nace con contraseña temporal (entra, pero todo da
 * 403 hasta cambiarla), así que se inicia sesión con la temporal y se cambia por `password` vía PUT /api/auth/password.
 * Devuelve la cookie válida resultante.
 */
export async function createGuest(username: string, password = "contraseña-invitado") {
  const users = await import("../app/api/users/route.ts");
  const temporary = `${password}-temporal`;
  const body = { username, password: temporary, role: "guest" };
  const created = await users.POST(adminCookie ? remote(adminCookie, "/api/users", { method: "POST", body }) : local("/api/users", { method: "POST", body }));
  assert.equal(created.status, 201, await created.clone().text());
  return changeTemporaryPassword(username, temporary, password);
}

/** Entra con la contraseña temporal y la cambia por la definitiva; devuelve la cookie de la sesión nueva. */
export async function changeTemporaryPassword(username: string, temporary: string, password: string) {
  const password_ = await import("../app/api/auth/password/route.ts");
  const cookie = await signIn(username, temporary);
  const changed = await password_.PUT(remote(cookie, "/api/auth/password", { method: "PUT", body: { current: temporary, password } }));
  assert.equal(changed.status, 200, await changed.clone().text());
  return changed.headers.get("Set-Cookie")!.split(";")[0];
}

/** Crea el administrador principal y dos invitados, y devuelve sus cookies. */
export async function accounts() {
  const setup = await import("../app/api/auth/setup/route.ts");
  const created = await setup.POST(local("/api/auth/setup", { method: "POST", body: { username: "duenio", password: "contraseña-admin" } }));
  assert.equal(created.status, 201, await created.clone().text());
  adminCookie = await signIn("duenio", "contraseña-admin");
  return { admin: adminCookie, ana: await createGuest("ana"), beto: await createGuest("beto") };
}

export const png = (label = "foto") => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), label], "foto.png", { type: "image/png" });

export function form(fields: Record<string, string | File | File[]>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const item of Array.isArray(value) ? value : [value]) body.append(key, item);
  return body;
}
