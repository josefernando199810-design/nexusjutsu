// [simulado] Revisión de seguridad de pantallas de sistema/recursos y del informe de calidad: un invitado no ve procesos de
// la GPU, la última decisión de admisión (trabajos ajenos) ni rutas locales, ni dispara mediciones; el informe de calidad no
// filtra rutas internas. Servidor HTTP real en 127.0.0.1 con guardián simulado (nvidia-smi falso).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearGuardianRecursos } from "../../lib/lab/app/nucleo/recursos.ts";
import { informeCalidadVideo } from "../../lib/lab/app/ejecutores/calidad.ts";

async function sesion(base: string, nombre: string, contrasena: string) {
  const r = await fetch(`${base}/entrar`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ nombre, contrasena }) });
  const ck = r.headers.getSetCookie().map((x) => x.split(";")[0]).find((x) => x.startsWith("nx_sesion="))!;
  return async (ruta: string) => (await fetch(`${base}${ruta}`, { redirect: "manual", headers: { cookie: ck } })).text();
}

test("SIMULADO: /recursos y /configuracion no muestran a invitados procesos de la GPU, decisiones ajenas ni rutas locales", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-seg-pag-"));
  let llamadasNvidia = 0;
  const guardian = crearGuardianRecursos({ dirTemporal: dir, dirSalida: dir,
    runner: async (_c, args) => { llamadasNvidia++; return args[0].startsWith("--query-gpu") ? "RTX 5070 Ti, 16303, 9000, 7303, 55, 10, 580.00, 12.0\n" : "4242, C:\\Juegos\\JuegoSecreto.exe, 9000\n"; },
    statfs: async () => ({ bavail: 200 * 1024 * 256, bsize: 4096, blocks: 500 * 1024 * 256 }) });
  const s = await crearServicios({ datos: dir, recursos: guardian,
    motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } });
  await s.arrancar();
  const srv: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    await s.sesiones.crearPrimerAdmin("admin", "contrasena-larga-1");
    await s.sesiones.crearUsuario({ nombre: "invitada", rol: "guest", contrasena: "contrasena-larga-2" });
    await s.guardarAjustes({ ...(await s.ajustes()), carpetaModelos: "C:\\Users\\Duena\\Modelos" });
    await guardian.antes("trabajo-de-la-duena", new AbortController().signal, () => {}); // deja una «última decisión»
    const admin = await sesion(base, "admin", "contrasena-larga-1");
    const invitada = await sesion(base, "invitada", "contrasena-larga-2");

    const recAdmin = await admin("/recursos");
    assert.match(recAdmin, /JuegoSecreto\.exe/, "la administración sí ve los procesos de la GPU");
    assert.match(recAdmin, /trabajo-de-la-duena/);

    const antes = llamadasNvidia;
    const recInv = await invitada("/recursos");
    assert.match(recInv, /RAM del equipo/, "la pantalla sigue disponible para invitados");
    assert.doesNotMatch(recInv, /JuegoSecreto/, "un invitado no ve qué programas usa la GPU");
    assert.doesNotMatch(recInv, /trabajo-de-la-duena/, "ni la última decisión (trabajo de otra persona)");
    assert.match(recInv, /solo lo ve la administración/);
    assert.equal(llamadasNvidia, antes, "la visita de un invitado no lanza nvidia-smi");

    assert.match(await admin("/configuracion"), /Duena\\Modelos/);
    assert.doesNotMatch(await invitada("/configuracion"), /Duena/, "un invitado no ve la ruta local de la carpeta de modelos");
  } finally {
    srv.close();
    await s.trabajos.detener();
    await rm(dir, { recursive: true, force: true });
  }
});

test("[simulado] informe de calidad: sin rutas internas en el error y sin nombres que salgan de la carpeta", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-seg-cal-"));
  try {
    const exec = async (_c: string, args: string[]) => ({ code: 1, stdout: "", stderr: `${args[args.length - 1]}: Invalid data found when processing input\n${"x".repeat(100_000)}` });
    const r = await informeCalidadVideo(dir, "salida.mp4", { exec: exec as never });
    assert.equal(r.informe, null);
    const json = await readFile(join(dir, "informe-calidad.json"), "utf8");
    assert.ok(!json.includes(dir), "el informe que descarga el usuario no debe contener la ruta del servidor");
    assert.ok(json.length < 5000, "el error se acota");
    for (const malo of ["../fuera.mp4", "-i.mp4", "a/b.mp4", ".."]) await assert.rejects(informeCalidadVideo(dir, malo, { exec: exec as never }), /no válido/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
