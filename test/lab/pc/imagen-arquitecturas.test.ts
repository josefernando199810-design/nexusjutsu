// Fase 8 de la auditoría local: imagen por ARQUITECTURA contra el ComfyUI REAL (NX_COMFY_URL). Para cada arquitectura con plantilla
// (lib/lab/workflows/plantillas-imagen.ts) se eligen los archivos INSTALADOS por /object_info, se construye el grafo, se valida con
// validarGrafoAntesDeEnviar contra el /object_info real y (salvo NX_AUD_GENERAR=0) se ejecuta una imagen mínima. Sin ComfyUI se OMITE con
// motivo; una arquitectura sin modelos instalados se omite con motivo propio (nunca se da por buena).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearEjecutorComfy } from "../../../lib/lab/auditoria-modelos/ejecutor-comfy.ts";
import { ARQUITECTURAS_CASOS, casoDeArquitectura, grafoArquitectura } from "../../../lib/lab/auditoria-modelos/generar-casos.ts";
import { sustituir } from "../../../lib/lab/auditoria-modelos/casos.ts";
import { validarGrafoAntesDeEnviar } from "../../../lib/lab/motores/validar-workflow.ts";
import { COMFY_URL, MOTIVO_SIN_COMFY, datosFicticios, objectInfoReal, opcionesDe } from "./ayudantes-pc.ts";

const info = await objectInfoReal();
const skipMotor = info ? false : MOTIVO_SIN_COMFY;
const GENERAR = process.env.NX_AUD_GENERAR !== "0";

const unets = info ? [...opcionesDe(info, "UNETLoader", "unet_name"), ...opcionesDe(info, "UnetLoaderGGUF", "unet_name")] : [];
const ckpts = info ? opcionesDe(info, "CheckpointLoaderSimple", "ckpt_name") : [];
const clips = info ? opcionesDe(info, "CLIPLoader", "clip_name") : [];
const vaes = info ? opcionesDe(info, "VAELoader", "vae_name") : [];
const enc = (re: RegExp) => clips.find((x) => re.test(x));
const modeloDe: Record<string, () => { modelo?: string; enc: (string | undefined)[]; vae?: string }> = {
  "texto-imagen-zimage": () => ({ modelo: unets.find((x) => /z[-_]?image/i.test(x)), enc: [enc(/qwen[-_]?3/i)], vae: vaes.find((x) => /^ae\./i.test(x)) }),
  "texto-imagen-flux1": () => ({ modelo: unets.find((x) => /flux[-_]?1|flux[-_.]dev|schnell/i.test(x) && !/flux[-_]?2/i.test(x)), enc: [enc(/clip_l/i), enc(/t5xxl/i)], vae: vaes.find((x) => /^ae\./i.test(x)) }),
  "texto-imagen-flux2": () => ({ modelo: unets.find((x) => /flux[-_]?2/i.test(x) && /klein/i.test(x)), enc: [enc(/qwen[-_]?3/i)], vae: vaes.find((x) => /flux2/i.test(x)) }),
  "texto-imagen-qwen-image": () => ({ modelo: unets.find((x) => /qwen[-_]?image/i.test(x) && !/edit/i.test(x)), enc: [enc(/qwen[-_]?2\.?5[-_]?vl/i)], vae: vaes.find((x) => /qwen[-_]?image/i.test(x)) }),
  "edicion-qwen-image-edit": () => ({ modelo: unets.find((x) => /qwen[-_]?image[-_]?edit/i.test(x)), enc: [enc(/qwen[-_]?2\.?5[-_]?vl/i)], vae: vaes.find((x) => /qwen[-_]?image/i.test(x)) }),
  "texto-imagen-sdxl": () => ({ modelo: ckpts.find((x) => /xl/i.test(x)), enc: [] }),
  "texto-imagen-sd15": () => ({ modelo: ckpts.find((x) => /sd[-_]?1[-_.]?5|v1-5|sd15/i.test(x)), enc: [] }),
};

test("plantillas: todas las arquitecturas generan un grafo con marcadores (sin ComfyUI)", () => {
  for (const d of ARQUITECTURAS_CASOS) { const g = grafoArquitectura(d); assert.ok(g.ok, `${d.casoId}: ${g.ok ? "" : g.motivo}`); }
});

for (const d of ARQUITECTURAS_CASOS) {
  test(`REAL ComfyUI · ${d.casoId}: validación contra /object_info y generación mínima`, { skip: skipMotor, timeout: 30 * 60_000 }, async (t) => {
    const sel = modeloDe[d.casoId]();
    const faltan = [!sel.modelo && "modelo principal", ...(d.encoders.length ? sel.enc.map((e, i) => !e && `text encoder ${i + 1}`) : []), d.vae && !sel.vae && "VAE"].filter(Boolean);
    if (faltan.length) { t.skip(`No hay ${faltan.join(", ")} de ${d.arquitectura} instalado(s) en ComfyUI (pendiente; la auditoría no descarga modelos).`); return; }
    const caso = casoDeArquitectura(d);
    const g = grafoArquitectura(d);
    assert.ok(g.ok);
    const vars: Record<string, string | number> = { ...Object.fromEntries(Object.entries(caso.rapida.parametros).filter(([, v]) => typeof v === "string" || typeof v === "number") as [string, string | number][]), modelo: sel.modelo!, enc1: sel.enc[0] ?? "", enc2: sel.enc[1] ?? "", vae: sel.vae ?? "" };
    if (d.modo !== "editar") {
      const v = validarGrafoAntesDeEnviar(sustituir(g.grafo, vars), info!);
      assert.ok(v.ok, `El grafo de ${d.casoId} no valida contra el /object_info real: ${v.errores.join(" | ")}`);
    }
    if (!GENERAR) { t.diagnostic("Generación desactivada (NX_AUD_GENERAR=0): solo se validó el grafo."); return; }
    const dir = await mkdtemp(join(tmpdir(), "nx-aud-img-"));
    const refs: Record<string, string> = d.modo === "editar" ? { "imagen-base": (await datosFicticios(join(dir, "datos"))).png } : {};
    const ej = crearEjecutorComfy({ url: COMFY_URL });
    const modelo = { id: d.casoId, nombre: sel.modelo!, ruta: null, identidad: null, motor: "comfyui" as const, funciones: [d.funcion], nombreMotor: sel.modelo! };
    const r = await ej.ejecutar({ modelo, caso, fase: "rapida", def: caso.rapida, workflow: g.grafo as Record<string, unknown>, repeticion: 1, referencias: refs, carpetaEvidencia: join(dir, "evidencia") });
    await ej.liberar(modelo);
    assert.ok(r.ok, `${d.casoId}: ${r.error?.tipo} ${r.error?.mensaje}`);
    assert.ok(r.evidencias.length > 0, "ComfyUI no devolvió ninguna imagen");
  });
}
