// Fase 15: recuperación. (1) la app se reinicia a mitad de un trabajo y la cola lo reanuda (disco REAL, app real en 127.0.0.1);
// (2) una ubicación ausente (unidad desconectada simulada con una ruta inexistente) se clasifica como desconexión, nunca como modelo dañado.
// No necesita motores ni GPU: es una prueba que se ejecuta entera en el PC o en Linux.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios } from "../../../lib/lab/app/servicios.ts";
import { clasificarFalloDeModelo } from "../../../lib/lab/modelos/desconexion.ts";
import { esperarCondicion } from "../ayudantes/esperar.ts";

test("REAL disco: reinicio de la app a mitad de un trabajo → se reanuda y termina", { timeout: 60_000 }, async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-rec-"));
  const actor = { id: "ana", rol: "guest" as const };
  try {
    const nunca = new Promise<void>(() => {});
    const ej = (bloquear?: Promise<void>) => () => ({ "crear-video": { disponible: async () => null, validar: (p: unknown) => p, ejecutar: async (_t: unknown, c: { dir: string }) => { if (bloquear) await bloquear; await writeFile(join(c.dir, "ok.txt"), "ok"); return [{ nombre: "ok.txt", tipo: "texto/plain" }]; } } }) as never;
    let s = await crearServicios({ datos, ejecutores: ej(nunca) });
    await s.arrancar();
    const t = await s.trabajos.encolar(actor, { tipo: "crear-video", titulo: "x", parametros: {} });
    await esperarCondicion("el trabajo empieza", async () => (await s.trabajos.obtener(actor, t.id)).estado === "ejecutando", 30_000);
    await s.trabajos.detener(); // «corte»: el disco queda con «ejecutando»
    s = await crearServicios({ datos, ejecutores: ej() });
    await s.arrancar();
    await esperarCondicion("el trabajo se reanuda y termina", async () => (await s.trabajos.obtener(actor, t.id)).estado === "completado", 30_000);
    await s.trabajos.detener();
  } finally { await rm(datos, { recursive: true, force: true }); }
});

test("ubicación ausente: ENOENT con la unidad desconectada se clasifica como desconexión, no como modelo dañado", async () => {
  const u = { id: "u1", etiqueta: "Disco D", ruta: "/mnt/no-existe-nexus/modelos" } as never;
  const sondear = async () => ({ id: "u1", estado: "desconectada", motivo: "no existe", ruta: "/mnt/no-existe-nexus/modelos", avisos: [], comprobadaEn: new Date().toISOString() }) as never;
  const r = await clasificarFalloDeModelo(Object.assign(new Error("ENOENT: no such file or directory, open '/mnt/no-existe-nexus/modelos/m.safetensors'"), { code: "ENOENT" }), [u], sondear);
  assert.equal(r.clase, "ubicacion-desconectada");
  const conectada = async () => ({ id: "u1", estado: "conectada", motivo: null, ruta: "x", avisos: [], comprobadaEn: "" }) as never;
  assert.equal((await clasificarFalloDeModelo(Object.assign(new Error("ENOENT"), { code: "ENOENT" }), [u], conectada)).clase, "otro");
});
