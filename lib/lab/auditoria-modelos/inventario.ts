// Inventario multiubicación SIN COPIAR: recorre todas las ubicaciones configuradas (cada una puede estar en otra unidad), lee la
// cabecera de cada modelo (reutiliza escanearInventario de lib/lab/modelos/inventario.ts, que excluye NO_UTIL_NEXUSJUTSU y no sigue
// enlaces fuera de la ubicación), comprueba integridad estructural (integridad.ts), detecta parciales (.part…) y recoge los workflows
// .json que hay en las ubicaciones (referencias a modelos). Una ubicación no accesible figura como DESCONECTADA: no se escanea y no
// se da por perdido nada de lo que tenía. Solo lectura.
import { readFile, stat } from "node:fs/promises";
import { basename, extname, relative } from "node:path";
import { abrirArchivoRegular } from "../importador/rutas.ts";
import { escanearInventario } from "../modelos/inventario.ts";
import { inspeccionarWorkflow, MAX_BYTES_WORKFLOW } from "../modelos/workflows.ts";
import { integridadGguf, integridadSafetensors } from "./integridad.ts";
import type { ClaseModelo, Elemento, EstadoIntegridad, Parcial, ReferenciaWorkflow, ResultadoInventario, UbicacionAuditoria } from "./tipos.ts";

const EXT_PARCIAL = [".part", ".partial", ".crdownload", ".download", ".aria2", ".tmp"];
const RE_MODELO_EN_NOMBRE = /\.(safetensors|sft|gguf|ckpt|pt|pth|bin)$/i;
const VIDEO = new Set(["wan", "wan2.1", "wan2.2", "hunyuanvideo"]);

/** Clase de la biblioteca (la que entiende compartir-motores.ts → carpeta de ComfyUI) según tipo y familia detectados. */
export function claseDe(tipo: string, familia: string | null): ClaseModelo {
  switch (tipo) {
    case "modelo-base": return familia && VIDEO.has(familia) ? "modelo-video" : familia === "sd15" || familia === "sdxl" || familia === "sdxl-pony" || familia === "sdxl-illustrious" ? "checkpoint" : "modelo-imagen";
    case "lora": case "lycoris": return "lora";
    case "vae": return "vae";
    case "codificador-texto": case "clip-vision": return "codificador-texto";
    case "controlnet": return "controlnet";
    case "upscaler": return "restaurador";
    default: return "otro";
  }
}

export const idElemento = (ubicacionId: string, rel: string): string => `${ubicacionId}:${rel.replace(/\\/g, "/")}`;

export type OpcionesInventarioAuditoria = { ubicaciones: UbicacionAuditoria[]; maxArchivos?: number; profundidadMax?: number; signal?: AbortSignal; onProgreso?: (m: string) => void };

export async function inventariar(o: OpcionesInventarioAuditoria): Promise<ResultadoInventario> {
  const res: ResultadoInventario = { generado: new Date().toISOString(), ubicaciones: [], elementos: [], parciales: [], workflows: [], desconectadas: [], avisos: [] };
  const vistos = new Set<string>();
  // La más específica primero: una carpeta anidada (Descargas\Nexusjutsu dentro de Descargas) se atribuye a su propia ubicación.
  const orden = [...o.ubicaciones].sort((a, b) => b.ruta.length - a.ruta.length);
  const porId = new Map<string, ResultadoInventario["ubicaciones"][number]>();
  for (const u of orden) {
    let conectada = true;
    try { conectada = (await stat(u.ruta)).isDirectory(); } catch { conectada = false; }
    const fila = { id: u.id, ruta: u.ruta, etiqueta: u.etiqueta, estado: conectada ? "conectada" as const : "desconectada" as const, archivos: 0 };
    porId.set(u.id, fila);
    if (!conectada) { res.desconectadas.push(u.id); res.avisos.push(`Ubicación «${u.etiqueta}» (${u.ruta}) desconectada: no se escanea; sus modelos conocidos se conservan en el registro.`); continue; }
    o.onProgreso?.(`Escaneando ${u.etiqueta}`);
    const wf: { real: string; modelos: string[] }[] = [];
    const parciales: Parcial[] = [];
    const inv = await escanearInventario({
      raices: [u.ruta], hash: "ninguno", maxArchivos: o.maxArchivos ?? 200_000, profundidadMax: o.profundidadMax ?? 12, ...(o.signal ? { signal: o.signal } : {}),
      procesadorExtra: {
        extensiones: [".json", ...EXT_PARCIAL],
        async procesar({ real, tamano }) {
          const ext = extname(real).toLowerCase();
          if (ext === ".json") {
            if (tamano > MAX_BYTES_WORKFLOW) return;
            try {
              const fh = await abrirArchivoRegular(real);
              let texto: string;
              try { texto = await fh.readFile("utf8"); } finally { await fh.close(); }
              const info = inspeccionarWorkflow(JSON.parse(texto));
              if (info.formato !== "no-workflow" && info.modelosReferenciados.length) wf.push({ real, modelos: info.modelosReferenciados });
            } catch { /* JSON ajeno o ilegible: no es un workflow */ }
            return;
          }
          const sinExt = basename(real).slice(0, -ext.length);
          if (ext === ".tmp" && !RE_MODELO_EN_NOMBRE.test(sinExt)) return;
          if (ext === ".aria2" || RE_MODELO_EN_NOMBRE.test(sinExt) || ext === ".part" || ext === ".crdownload") {
            parciales.push({ ruta: real, ubicacionId: u.id, tamano, nombreFinalProbable: sinExt, finalExiste: false });
          }
        },
      },
    });
    res.avisos.push(...inv.avisos);
    for (const x of inv.omitidos) if (/Enlace/.test(x.motivo)) res.avisos.push(`${x.ruta}: ${x.motivo}`);
    for (const e of inv.entradas) {
      if (vistos.has(e.ruta)) continue;
      vistos.add(e.ruta);
      const rel = relative(e.raiz, e.ruta);
      const problemas: string[] = [];
      let integridad: EstadoIntegridad = "desconocido";
      if (e.formato === "safetensors" || e.formato === "gguf") {
        const r = e.formato === "safetensors" ? await integridadSafetensors(e.ruta) : await integridadGguf(e.ruta);
        integridad = r.estado; if (r.motivo) problemas.push(r.motivo);
      } else if (e.formato === "formato-inseguro") { integridad = "inseguro"; problemas.push("Formato pickle/PyTorch: no se abre ni se evalúa."); }
      else if (e.formato === "invalido") {
        integridad = /trunca|menos de|vac[ií]o/i.test(e.avisos.join(" ")) ? "incompleto" : "danado";
        problemas.push(e.avisos.find((a) => /cabecera|trunc|vac|inv/i.test(a)) ?? "Cabecera no válida.");
      }
      const c = e.clasificacion;
      const tipo = c.tipo.valor === "pendiente" ? "desconocido" : c.tipo.valor;
      const familia = c.familia.valor === "pendiente" ? null : c.familia.valor;
      res.elementos.push({
        id: idElemento(u.id, rel), ubicacionId: u.id, ruta: e.ruta, rutaRelativa: rel.replace(/\\/g, "/"), nombre: basename(e.ruta), tamano: e.tamano, mtimeMs: e.mtimeMs,
        formato: e.formato, tipo, familia, clase: claseDe(tipo, familia), precision: c.precision.etiqueta, integridad, problemas, sha256: null, hashParcial: null, avisos: e.avisos,
      });
      fila.archivos++;
    }
    for (const p of parciales) { p.finalExiste = res.elementos.some((x) => x.nombre.toLowerCase() === p.nombreFinalProbable.toLowerCase() && x.ubicacionId === u.id); res.parciales.push(p); }
    for (const w of wf) res.workflows.push({ ruta: w.real, ubicacionId: u.id, modelos: w.modelos });
  }
  res.ubicaciones = o.ubicaciones.map((u) => porId.get(u.id)!);
  res.elementos.sort((a, b) => a.id.localeCompare(b.id));
  return res;
}
