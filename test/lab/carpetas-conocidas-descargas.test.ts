// Pruebas de la carpeta D:\descargas_nexusjutsu entre las carpetas conocidas de modelos (decisión del usuario, 2026-12-04).
// REAL: escaneo de inventario sobre una carpeta temporal (solo lectura: nada se mueve ni se borra). SIMULADO: Windows (sistema de
// archivos falso con la ruta D:\descargas_nexusjutsu y `vol` falso). Sin verificar: el contenido real de esa carpeta en el PC.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { CONFIGURACION_POR_DEFECTO, expandirPinokio, pistaTipoPorCarpeta, plantillasCarpetas } from "../../lib/lab/modelos/carpetas-conocidas.ts";
import { escanearInventario } from "../../lib/lab/modelos/inventario.ts";
import { crearGestorUbicaciones, MARCADOR, type AlmacenMin, type SistemaArchivos, type UbicacionFila } from "../../lib/lab/modelos/ubicaciones.ts";
import { dirTemporal, escribirSafetensors, type TensorDef } from "./modelos-ayuda.ts";

const t = (nombre: string, shape: number[] = [16, 640]): TensorDef => ({ nombre, dtype: "F16", shape });
const LORA: TensorDef[] = [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight"), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight", [640, 16])];

test("D:\\descargas_nexusjutsu es una carpeta conocida solo en Windows, configurable, y no altera las demás plantillas", () => {
  assert.equal(CONFIGURACION_POR_DEFECTO.carpetaDescargas, "D:\\descargas_nexusjutsu");
  const win = plantillasCarpetas({ plataforma: "win32" });
  const d = win.filter((p) => p.origen === "descargas");
  assert.equal(d.length, 1);
  assert.equal(d[0].ruta, "D:\\descargas_nexusjutsu");
  assert.equal(d[0].tipoEsperado, null, "sin tipo supuesto: manda la cabecera de cada archivo");
  assert.equal(d[0].estado, "sin verificar en el PC");
  // En otros sistemas no aplica; el resto de plantillas no cambia entre sistemas.
  for (const p of ["linux", "darwin"] as const) {
    const o = plantillasCarpetas({ plataforma: p });
    assert.equal(o.filter((x) => x.origen === "descargas").length, 0, p);
    assert.deepEqual(o.map((x) => x.ruta), win.filter((x) => x.origen !== "descargas").map((x) => x.ruta));
  }
  // Configurable y filtrable por origen.
  assert.deepEqual(plantillasCarpetas({ plataforma: "win32", carpetaDescargas: "E:\\descargas", origenes: ["descargas"] }).map((x) => x.ruta), ["E:\\descargas"]);
  assert.deepEqual(plantillasCarpetas({ plataforma: "win32", origenes: ["comfyui"] }).filter((x) => x.origen === "descargas"), []);
  // Las plantillas anteriores siguen ahí.
  assert.ok(win.some((x) => x.ruta === "D:\\lora") && win.some((x) => x.ruta === "D:\\text_encoders") && win.some((x) => x.origen === "forge-neo"));
  assert.equal(pistaTipoPorCarpeta("D:\\descargas_nexusjutsu\\x.safetensors"), null);
  assert.equal(expandirPinokio({ carpetaDescargas: "E:\\d" }, ["a"]).length, 1);
});

/** Huella de todo el árbol (nombres, tamaños, mtimes y contenido) para demostrar que el escaneo no cambió nada. */
async function huellaArbol(raiz: string): Promise<string> {
  const h = createHash("sha256");
  const rec = async (dir: string, rel: string) => {
    for (const n of (await readdir(dir)).sort()) {
      const p = join(dir, n), s = await stat(p);
      h.update(`${rel}/${n}|${s.isDirectory() ? "d" : s.size}|${s.mtimeMs}\n`);
      if (s.isDirectory()) await rec(p, `${rel}/${n}`); else h.update(await readFile(p));
    }
  };
  await rec(raiz, "");
  return h.digest("hex");
}

test("REAL: el inventario toma la carpeta de descargas como raíz y solo propone «registrar en sitio»: no mueve, borra ni crea nada", async () => {
  const base = await dirTemporal();
  const descargas = join(base, "descargas_nexusjutsu");
  await mkdir(join(descargas, "sub"), { recursive: true });
  await escribirSafetensors(join(descargas, "estilo.safetensors"), LORA, { ss_base_model_version: "sdxl_base_v1-0" });
  await escribirSafetensors(join(descargas, "sub", "estilo-copia.safetensors"), LORA, { ss_base_model_version: "sdxl_base_v1-0" });
  // La plantilla de Windows apunta a la carpeta real de la prueba (la propone el módulo; el escaneo valida que exista).
  const plantilla = plantillasCarpetas({ plataforma: "win32", carpetaDescargas: descargas, origenes: ["descargas"] });
  assert.deepEqual(plantilla.map((p) => p.ruta), [descargas]);
  const antes = await huellaArbol(descargas);
  const r = await escanearInventario({ raices: plantilla.map((p) => p.ruta), hash: "completo" });
  assert.equal(r.entradas.length, 2);
  assert.ok(r.entradas.every((e) => e.raiz.endsWith("descargas_nexusjutsu") || e.raiz === descargas || e.ruta.includes("descargas_nexusjutsu")));
  assert.deepEqual([...new Set(r.plan.map((p) => p.accion))], ["registrar-en-sitio"]);
  assert.equal(r.duplicados.length, 1, "copia idéntica informada, sin borrar");
  assert.equal(r.duplicados[0].certeza, "confirmado");
  assert.equal(await huellaArbol(descargas), antes, "el escaneo no modificó nada");
  // Una carpeta de descargas que no existe (disco D: ausente) solo da un aviso: no rompe el escaneo.
  const ausente = await escanearInventario({ raices: [join(base, "no-existe")] });
  assert.equal(ausente.entradas.length, 0);
  assert.match(ausente.avisos.join(" "), /no accesible o inexistente/);
});

// ---- Windows simulado: la carpeta se puede registrar como ubicación multidisco ----
const nr = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
function almacen(): AlmacenMin<UbicacionFila> {
  const m = new Map<string, UbicacionFila>(); let n = 0;
  return {
    async list() { return [...m.values()].map((x) => structuredClone(x)); },
    async get(id) { const x = m.get(id); return x ? structuredClone(x) : null; },
    async insert(item) { const id = item.id ?? `x${++n}`; const x = { ...item, id } as UbicacionFila; m.set(id, x); return structuredClone(x); },
    async update(id, patch) { const x = m.get(id); if (!x) return null; const y = { ...x, ...patch }; m.set(id, y); return structuredClone(y); },
    async remove(id) { return m.delete(id); },
  };
}

test("SIMULADO Windows: la carpeta D:\\descargas_nexusjutsu se registra como ubicación (marcador solo con confirmación) y se reconoce si cambia de letra", async () => {
  const dirs = new Set(["c:", "d:", "d:\\descargas_nexusjutsu"].map(nr));
  const archivos = new Map<string, string>();
  const escrituras: string[] = [];
  const fs: SistemaArchivos = {
    async estadoDir(r) { return dirs.has(nr(r)) ? "ok" : "ausente"; },
    async leerTexto(r) { return archivos.get(nr(r)) ?? null; },
    async crearNuevo(r, txt) { if (archivos.has(nr(r))) throw Object.assign(new Error("existe"), { code: "EEXIST" }); archivos.set(nr(r), txt); escrituras.push(r); },
    async realpath(r) { if (dirs.has(nr(r)) || archivos.has(nr(r))) return r; throw Object.assign(new Error("no existe"), { code: "ENOENT" }); },
    async esDirectorio(r) { return dirs.has(nr(r)); },
    async identidad(r) { return dirs.has(nr(r)) ? { dev: 1, ino: 1 } : null; },
    async espacio(r) { return dirs.has(nr(r)) ? { total: 1e12, libre: 5e11 } : null; },
  };
  const ruta = plantillasCarpetas({ plataforma: "win32", origenes: ["descargas"] })[0].ruta;
  const g = crearGestorUbicaciones({
    almacen: almacen(), fs, plataforma: "win32", unidades: async () => ["C:", "D:", "F:"],
    volumenDeps: { plataforma: "win32", ejecutar: async () => ({ stdout: " Volume Serial Number is AAAA-0001\r\n", codigo: 0 }) },
    uuid: () => "44444444-4444-4444-8444-444444444444", nuevoId: () => "ubi-d", ahora: () => new Date("2026-12-04T10:00:00Z"),
  });
  const sin = await g.registrar({ ruta, tipo: "externa", etiqueta: "Descargas" });
  assert.ok(sin.ok, sin.ok ? "" : sin.motivo);
  assert.equal(escrituras.length, 0, "sin confirmación no se escribe nada en D:");
  await g.quitar(sin.ubicacion.id);
  const con = await g.registrar({ ruta, tipo: "externa", etiqueta: "Descargas", escribirMarcador: true });
  assert.ok(con.ok && con.marcadorEscrito, JSON.stringify(con));
  assert.deepEqual(escrituras, [`D:\\descargas_nexusjutsu\\${MARCADOR}`]);
  assert.equal((await g.sondear(con.ubicacion)).estado, "conectada");
  // El disco desaparece de D: y reaparece como F:: el marcador lo reasocia.
  dirs.delete(nr("D:\\descargas_nexusjutsu"));
  assert.equal((await g.sondear(con.ubicacion)).estado, "desconectada");
  dirs.add(nr("F:\\descargas_nexusjutsu"));
  archivos.set(nr(`F:\\descargas_nexusjutsu\\${MARCADOR}`), archivos.get(nr(`D:\\descargas_nexusjutsu\\${MARCADOR}`))!);
  const c = await g.comprobar();
  assert.match(c.avisos.join(" "), /F:\\descargas_nexusjutsu/);
  assert.equal((await g.obtener(con.ubicacion.id))?.ruta, "F:\\descargas_nexusjutsu");
});
