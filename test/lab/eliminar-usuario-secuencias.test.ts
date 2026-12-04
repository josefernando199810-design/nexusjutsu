// Baja de usuario y Secuencia cinematográfica: «borrar» elimina sus secuencias; «reasignar» las pasa a la administración
// (carpeta y ownerId) sin sobrescribir nunca una existente; las de otros usuarios no se tocan. REAL: disco temporal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios } from "../../lib/lab/app/servicios.ts";

const existe = (r: string) => stat(r).then(() => true, () => false);
async function sembrar(dir: string, dueno: string, id: string) {
  const d = join(dir, "secuencias", dueno, id);
  await mkdir(join(d, "escenas", "e1"), { recursive: true });
  await writeFile(join(d, "secuencia.json"), JSON.stringify({ id, ownerId: dueno, titulo: id, escenas: [] }));
  await writeFile(join(d, "escenas", "e1", "v1.png"), "png");
}

for (const privados of ["borrar", "reasignar"] as const) {
  test(`baja con privados=${privados}: secuencias del usuario eliminado; las de otros intactas`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "nx-baja-sec-"));
    const s = await crearServicios({ datos: dir, ejecutores: () => ({}) });
    try {
      await s.arrancar();
      const admin = await s.sesiones.crearUsuario({ nombre: "ana", rol: "admin", contrasena: "contrasena-larga-1" });
      const beto = await s.sesiones.crearUsuario({ nombre: "beto", rol: "guest", contrasena: "contrasena-larga-1" });
      const carla = await s.sesiones.crearUsuario({ nombre: "carla", rol: "guest", contrasena: "contrasena-larga-1" });
      await sembrar(dir, beto.id, "s-beto-1"); await sembrar(dir, beto.id, "s-comun");
      await sembrar(dir, admin.id, "s-comun"); // colisión: la de la administración no se sobrescribe
      await sembrar(dir, carla.id, "s-carla");
      const r = await s.eliminarUsuario(admin as never, beto.id, privados) as { secuencias: number };
      assert.ok(await existe(join(dir, "secuencias", carla.id, "s-carla", "secuencia.json")), "las de otros siguen");
      const adminComun = JSON.parse(await readFile(join(dir, "secuencias", admin.id, "s-comun", "secuencia.json"), "utf8"));
      assert.equal(adminComun.ownerId, admin.id, "la secuencia previa de la administración no se sobrescribe");
      if (privados === "borrar") {
        assert.equal(await existe(join(dir, "secuencias", beto.id)), false);
        assert.equal(await existe(join(dir, "secuencias", admin.id, "s-beto-1")), false);
        assert.equal(r.secuencias, 2);
      } else {
        const j = JSON.parse(await readFile(join(dir, "secuencias", admin.id, "s-beto-1", "secuencia.json"), "utf8"));
        assert.equal(j.ownerId, admin.id);
        assert.ok(await existe(join(dir, "secuencias", admin.id, "s-beto-1", "escenas", "e1", "v1.png")));
        assert.ok(await existe(join(dir, "secuencias", beto.id, "s-comun", "secuencia.json")), "la que colisiona se conserva, nunca se borra");
        assert.equal(r.secuencias, 1);
      }
    } finally { await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); }
  });
}
