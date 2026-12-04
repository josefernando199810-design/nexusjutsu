// Ayudantes de las pruebas REALES del PC (test/lab/pc/*.test.ts). Las ejecuta la auditoría local (scripts/auditoria/auditar.mjs, fases 7-15) con
// NX_COMFY_URL / NX_OLLAMA_URL / NX_LIGHTX2V_URL; ejecutadas a mano usan los puertos por defecto. Si falta el motor, cada prueba se OMITE con
// motivo (la auditoría la clasifica como «pendiente»: nunca «correcta»). Todo escucha solo en 127.0.0.1; los datos son FICTICIOS (ffmpeg).
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { crearEjecutores } from "../../../lib/lab/app/ejecutores/index.ts";
import { olvidarAlmacenesAbiertos } from "../../../lib/lab/app/nucleo/almacen.ts";
import { crearServicios } from "../../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../../lib/lab/app/servidor.ts";

const exec = promisify(execFile);
export const COMFY_URL = process.env.NX_COMFY_URL ?? "http://127.0.0.1:8188";
export const OLLAMA_URL = process.env.NX_OLLAMA_URL ?? "http://127.0.0.1:11434";
export const LIGHTX2V_URL = process.env.NX_LIGHTX2V_URL ?? "http://127.0.0.1:8000";
export const OLLAMA_MODELO = process.env.NX_OLLAMA_MODELO ?? "qwen3.5:9b";
const ES_LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/** GET con límite de tiempo; solo a 127.0.0.1. null si no responde. */
export async function obtener(base: string, ruta: string, ms = 5000): Promise<Response | null> {
  if (!ES_LOCAL.test(base.replace(/\/+$/, ""))) return null;
  try { return await fetch(new URL(ruta, base), { signal: AbortSignal.timeout(ms), redirect: "error" }); } catch { return null; }
}
export async function motorVivo(base: string, ruta: string): Promise<boolean> { const r = await obtener(base, ruta); return !!r && r.status === 200; }
type Info = Record<string, { input?: { required?: Record<string, unknown[]>; optional?: Record<string, unknown[]> } }>;
export async function objectInfoReal(): Promise<Info | null> {
  const r = await obtener(COMFY_URL, "/object_info", 60_000);
  if (!r || r.status !== 200) return null;
  try { return (await r.json()) as Info; } catch { return null; }
}
/** Opciones de una entrada tipo lista de un nodo (p. ej. UNETLoader.unet_name). */
export function opcionesDe(info: Info, nodo: string, entrada: string): string[] {
  const v = info[nodo]?.input?.required?.[entrada] ?? info[nodo]?.input?.optional?.[entrada];
  return Array.isArray(v) && Array.isArray(v[0]) ? (v[0] as unknown[]).filter((x): x is string => typeof x === "string") : [];
}
export const MOTIVO_SIN_COMFY = `ComfyUI no responde en ${COMFY_URL}: arráncalo (la auditoría no lo arranca) y repite la fase.`;
export const MOTIVO_SIN_OLLAMA = `Ollama no responde en ${OLLAMA_URL}: arráncalo (la auditoría no lo arranca) y repite la fase.`;

// ---------- Datos ficticios con ffmpeg ----------
export async function datosFicticios(dir: string): Promise<{ png: string; mp4: string; wav: string }> {
  await mkdir(dir, { recursive: true });
  const png = join(dir, "imagen.png"), mp4 = join(dir, "video.mp4"), wav = join(dir, "audio.wav");
  await exec("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=512x512:rate=1", "-frames:v", "1", png]);
  await exec("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=512x512:rate=16:duration=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", mp4]);
  await exec("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-ar", "16000", "-ac", "1", wav]);
  return { png, mp4, wav };
}

// ---------- App de laboratorio REAL en 127.0.0.1 con datos de prueba ----------
export type Sesion = { cookie: string; csrf: string; id: string };
export interface OpcionesApp { comfyUrl?: string; recursos?: unknown[]; datos?: string }
export async function arrancarApp(o: OpcionesApp = {}) {
  const datos = o.datos ?? (await mkdtemp(join(tmpdir(), "nx-pc-")));
  if (o.recursos) { await mkdir(join(datos, "tablas"), { recursive: true }); await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify(o.recursos)); olvidarAlmacenesAbiertos(datos); }
  const s = await crearServicios({ datos, ejecutores: crearEjecutores });
  if (o.comfyUrl) await s.guardarAjustes({ comfyUrl: o.comfyUrl });
  const server: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await s.arrancar();
  const entrar = async (nombre: string, rol: "admin" | "guest" = "admin"): Promise<Sesion> => {
    const u = (await s.sesiones.listar()).find((x) => x.nombre === nombre) ?? await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-123" });
    const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-123");
    return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
  };
  const pedir = (se: Sesion | null, ruta: string, op: { post?: Record<string, string | string[]> | URLSearchParams } = {}): Promise<Response> => {
    let cuerpo: string | undefined;
    if (op.post) {
      const p = new URLSearchParams();
      if (se) p.set("_csrf", se.csrf);
      if (op.post instanceof URLSearchParams) for (const [k, v] of op.post) p.append(k, v);
      else for (const [k, v] of Object.entries(op.post)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
      cuerpo = p.toString();
    }
    return fetch(url + ruta, { method: op.post ? "POST" : "GET", redirect: "manual", headers: { ...(se ? { cookie: se.cookie } : {}), ...(op.post ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(cuerpo !== undefined ? { body: cuerpo } : {}) });
  };
  const cerrar = async (): Promise<void> => { await s.trabajos.detener(); server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return { s, datos, url, entrar, pedir, cerrar, limpiar: () => rm(datos, { recursive: true, force: true }) };
}
export type App = Awaited<ReturnType<typeof arrancarApp>>;
/** Un POST que falla responde 303 con el motivo en la cookie de aviso (convención del servidor). */
export const aviso = (r: Response): { tipo: string; texto: string } | null => { const m = /nx_flash=([^;]*)/.exec(r.headers.get("set-cookie") ?? ""); return m ? (JSON.parse(decodeURIComponent(m[1])) as { tipo: string; texto: string }) : null; };

/** Valores por defecto de un formulario de la app (inputs, selects, textareas, radios, casillas marcadas) para enviarlo tal cual con cambios. */
export function formularioPorDefecto(html: string, accion: string, cambios: Record<string, string | string[]> = {}, relleno = "Prueba Nexusjutsu"): URLSearchParams {
  const forms = [...html.matchAll(/<form\b[^>]*action="([^"]*)"[^>]*>([\s\S]*?)<\/form>/gi)];
  const f = forms.find((m) => m[1] === accion);
  if (!f) throw new Error(`No hay un formulario con action="${accion}" en la página.`);
  const cuerpo = f[2], out = new URLSearchParams(), radios = new Map<string, string | null>();
  const attr = (tag: string, n: string) => new RegExp(`\\b${n}="([^"]*)"`, "i").exec(tag)?.[1];
  const decod = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  for (const m of cuerpo.matchAll(/<input\b[^>]*>/gi)) {
    const t = m[0], nombre = attr(t, "name"), tipo = (attr(t, "type") ?? "text").toLowerCase(), valor = decod(attr(t, "value") ?? "");
    if (!nombre || nombre === "_csrf" || ["submit", "button", "file", "image", "reset"].includes(tipo)) continue;
    if (tipo === "checkbox") { if (/\bchecked\b/i.test(t)) out.append(nombre, valor || "on"); continue; }
    if (tipo === "radio") { if (!radios.has(nombre)) radios.set(nombre, valor); if (/\bchecked\b/i.test(t)) radios.set(nombre, valor); continue; }
    out.set(nombre, valor === "" && /\brequired\b/i.test(t) ? (tipo === "number" ? attr(t, "min") ?? "1" : relleno) : valor);
  }
  for (const [n, v] of radios) if (v !== null) out.set(n, v);
  for (const m of cuerpo.matchAll(/<select\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gi)) {
    const ops = [...m[2].matchAll(/<option\b([^>]*)>/gi)].map((o) => ({ v: decod(attr(o[1], "value") ?? ""), sel: /\bselected\b/i.test(o[1]) }));
    const e = ops.find((o) => o.sel) ?? ops[0];
    if (e) out.set(m[1], e.v);
  }
  for (const m of cuerpo.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
    const nombre = attr(m[1], "name");
    if (nombre) out.set(nombre, decod(m[2]).trim() || (/\brequired\b/i.test(m[1]) ? relleno : ""));
  }
  for (const [k, v] of Object.entries(cambios)) { out.delete(k); for (const x of Array.isArray(v) ? v : [v]) out.append(k, x); }
  return out;
}

/** Espera a que un trabajo de la cola termine: «completado» devuelve la fila; «fallido»/«cancelado»/«pendiente-validacion» hacen fallar con su mensaje. */
export async function esperarTrabajo(a: App, se: Sesion, tipo: string, ms = 30 * 60_000): Promise<{ id: string; estado: string; mensaje: string | null }> {
  const { esperarCondicion } = await import("../ayudantes/esperar.ts");
  return esperarCondicion(`trabajo ${tipo} terminado`, async () => {
    const t = (await a.s.trabajos.listar({ id: se.id, rol: "admin" }) as { id: string; tipo: string; estado: string; mensaje: string | null }[]).filter((x) => x.tipo === tipo).at(-1);
    if (!t) return null;
    if (["fallido", "cancelado", "pendiente-validacion"].includes(t.estado)) throw new Error(`El trabajo ${tipo} terminó en «${t.estado}»: ${t.mensaje ?? "sin mensaje"}`);
    return t.estado === "completado" ? t : null;
  }, ms, 2000);
}
