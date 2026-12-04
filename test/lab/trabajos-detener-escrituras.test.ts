// detener() vacía las escrituras de progreso en vuelo: ninguna aterriza en disco después de parar la cola.
// Causa real de la inestabilidad de «reinicio a mitad» (app-motion) bajo carga: una escritura atrasada pisaba la tabla.
// REAL: almacén en disco temporal; las escrituras de progreso se ralentizan a propósito para reproducir la carga.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo, type Almacen } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

test("detener() espera a las escrituras de progreso sin esperar del ejecutor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-detener-"));
  try {
    const base = crearAlmacenArchivo<TrabajoFila>(dir, "trabajos");
    let pendientes = 0, terminadasTrasDetener = 0, detenida = false;
    // Cada escritura de progreso tarda 150 ms (como un disco saturado) antes de llegar al almacén.
    const lento: Almacen<TrabajoFila> = { ...base, update: async (id, patch) => {
      if (!("progreso" in patch) || "estado" in patch) return base.update(id, patch);
      pendientes++;
      await new Promise((r) => setTimeout(r, 150));
      try { return await base.update(id, patch); } finally { pendientes--; if (detenida) terminadasTrasDetener++; }
    } };
    const ej: Ejecutor = {
      disponible: async () => null, validar: (p) => p,
      ejecutar: (_t, c) => new Promise((_ok, ko) => {
        c.progreso(0.3, "Renderizando");
        c.senal.addEventListener("abort", () => ko(new Error("cancelado")), { once: true });
      }),
    };
    const cola = crearTrabajos({ almacen: lento, dirSalidas: join(dir, "s"), ejecutores: { lento: ej } });
    void cola.iniciar();
    const t = await cola.encolar({ id: "ana", rol: "guest" }, { tipo: "lento", titulo: "x", parametros: {} });
    await esperarCondicion("escritura de progreso en vuelo", async () => pendientes > 0, 5000, 5);
    await cola.detener();
    detenida = true;
    assert.equal(pendientes, 0, "al volver detener() no queda ninguna escritura de progreso en vuelo");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(terminadasTrasDetener, 0, "ninguna escritura aterriza después de detener()");
    assert.equal((await base.get(t.id))!.estado, "ejecutando", "parar no cancela: queda para reanudar");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
