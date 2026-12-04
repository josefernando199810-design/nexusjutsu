// Pantalla de Motion: muestra el motor Remotion (disponibilidad y licencia) y acepta el motor en el formulario.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { detectarRemotion } from "../../lib/lab/motion/remotion/index.ts";

test("las pantallas de Motion informan del estado de Remotion, la licencia y el selector de motor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-pant-"));
  const s = await crearServicios({ datos: dir, ejecutores: crearEjecutores });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const get = async (ruta: string) => (await fetch(base + ruta, { headers: { cookie: `nx_sesion=${token}` } })).text();
    const estado = await detectarRemotion();
    const marca = estado.disponible ? 'data-remotion="disponible"' : 'data-remotion="no-disponible"';
    const indice = await get("/motion-graphics");
    assert.ok(indice.includes(marca), "el índice muestra la disponibilidad");
    assert.match(indice, /licencia propia/);
    const creativa = await get("/motion-graphics/creativa");
    assert.ok(creativa.includes(marca)); assert.match(creativa, /name="motor"/); assert.match(creativa, /nunca se cambia a ffmpeg en silencio/);
    assert.match(await get("/motion-graphics/publicidad"), /name="motor"/);
    assert.doesNotMatch(await get("/motion-graphics/historias"), /name="motor"/);
  } finally { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
});
