// Hallazgos de la revisión independiente corregidos por el coordinador (T15): P4 (límite de renders de Automatización
// sin carrera), P5 (identificadores del asistente sin «..» ni «:») y tarjeta de etapas con error aparte.
// REAL: servidor HTTP en 127.0.0.1:0 y disco temporal; el ejecutor de motion-flujo es un doble que no termina (SIMULADO).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { LIMITES } from "../../lib/lab/app/ejecutores/motion.ts";
import { proponerParametros } from "../../lib/lab/asistente/funciones.ts";

type Sesion = { cookie: string; csrf: string; id: string };
async function entrar(s: Servicios, nombre: string): Promise<Sesion> {
  const u = await s.sesiones.crearUsuario({ nombre, rol: "guest", contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf, id: u.id };
}
const post = (base: string, u: Sesion, ruta: string, cuerpo: Record<string, string>) =>
  fetch(base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) });
const B = "/motion-graphics/automatizacion";

test("[SIMULADO] P4: envíos simultáneos de «Ejecutar flujo» no superan el máximo de renders activos", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-p4-"));
  const colgado = { disponible: async () => null, validar: (p: unknown) => p, ejecutar: (_t: unknown, c: { senal: AbortSignal }) => new Promise<never>((_ok, ko) => c.senal.addEventListener("abort", () => ko(new Error("cancelado")))) };
  const s = await crearServicios({ datos: dir, ejecutores: () => ({ "motion-flujo": colgado as never }), recursos: false, arbitro: false });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const u = await entrar(s, "beto");
    const g = await post(base, u, `${B}/guardar`, { descripcion: "Un cuento de noche sobre un zorro", herramienta: "historias", nombre: "Flujo" });
    const id = /\/flujo\/([\w-]+)/.exec(g.headers.get("location") ?? "")![1];
    const n = LIMITES.trabajosActivos + 6;
    await Promise.all(Array.from({ length: n }, () => post(base, u, `${B}/flujo/${id}/ejecutar`, {})));
    const activos = (await s.trabajos.listar({ id: u.id, role: "guest" } as never)).filter((t) => t.tipo === "motion-flujo" && (t.estado === "en-cola" || t.estado === "ejecutando"));
    assert.ok(activos.length > 0, "se encoló al menos uno");
    assert.ok(activos.length <= LIMITES.trabajosActivos, `activos=${activos.length} > máximo ${LIMITES.trabajosActivos}`);
  } finally { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});

test("P5: un identificador propuesto con «..» o «letra:» (unidad) no es aplicable; uno limpio y «16:9» sí", async () => {
  const opciones = { peticion: "un gato", base: {}, campos: ["estilo"], validar: (x: unknown) => x };
  for (const malo of ["../secreto", "C:archivo", "a..b"]) {
    const modelo = { completar: async () => JSON.stringify({ estilo: malo }) };
    const r = await proponerParametros(modelo, opciones);
    assert.equal(r.aplicable, false, `aceptó ${malo}`);
    assert.ok(!r.aplicable && r.errores.some((e) => /identificador seguro/.test(e)), `motivo distinto para ${malo}`);
  }
  const bueno = await proponerParametros({ completar: async () => JSON.stringify({ estilo: "cine-noir v1.2" }) }, opciones);
  assert.equal(bueno.aplicable, true);
  const aspecto = await proponerParametros({ completar: async () => JSON.stringify({ estilo: "16:9" }) }, opciones);
  assert.equal(aspecto.aplicable, true, "«16:9» es un valor legítimo");
});
