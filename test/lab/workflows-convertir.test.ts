// Pruebas del conversor visual → API (lib/lab/workflows/convertir.ts) y de su botón en /workflows/:id.
// REAL: conversión, servidor HTTP, disco. SIMULADO: el /object_info es un esquema escrito a mano con la forma del de ComfyUI
// (no hay ComfyUI aquí). El grafo de prueba reproduce el workflow por defecto de la interfaz de ComfyUI (texto a imagen).
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertirVisualAApi } from "../../lib/lab/workflows/convertir.ts";
import { validarWorkflow } from "../../lib/lab/workflows/validar.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";

const ESQUEMA = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [["v1-5.safetensors"]] } }, output: ["MODEL", "CLIP", "VAE"] },
  CLIPTextEncode: { input: { required: { text: ["STRING", { multiline: true }], clip: ["CLIP"] } }, output: ["CONDITIONING"] },
  EmptyLatentImage: { input: { required: { width: ["INT", {}], height: ["INT", {}], batch_size: ["INT", {}] } }, output: ["LATENT"] },
  KSampler: { input: { required: { model: ["MODEL"], seed: ["INT", { control_after_generate: true }], steps: ["INT", {}], cfg: ["FLOAT", {}], sampler_name: [["euler", "dpmpp_2m"]], scheduler: [["normal", "karras"]], positive: ["CONDITIONING"], negative: ["CONDITIONING"], latent_image: ["LATENT"], denoise: ["FLOAT", {}] } }, output: ["LATENT"] },
  VAEDecode: { input: { required: { samples: ["LATENT"], vae: ["VAE"] } }, output: ["IMAGE"] },
  SaveImage: { input: { required: { images: ["IMAGE"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
  LoraLoader: { input: { required: { model: ["MODEL"], clip: ["CLIP"], lora_name: [["a.safetensors"]], strength_model: ["FLOAT", {}], strength_clip: ["FLOAT", {}] } }, output: ["MODEL", "CLIP"] },
};

// Workflow por defecto de ComfyUI (formato visual), con los mismos ids y enlaces.
type NodoT = { id: number; type: string; mode: number; inputs?: { name: string; type: string; link: number | null; widget?: { name: string } }[]; outputs: unknown[]; widgets_values?: unknown[] };
const porDefecto = (): { last_node_id: number; last_link_id: number; nodes: NodoT[]; links: (string | number)[][] } => ({
  last_node_id: 9, last_link_id: 9,
  nodes: [
    { id: 4, type: "CheckpointLoaderSimple", mode: 0, inputs: [], outputs: [{ type: "MODEL", links: [1] }, { type: "CLIP", links: [3, 5] }, { type: "VAE", links: [8] }], widgets_values: ["v1-5.safetensors"] },
    { id: 6, type: "CLIPTextEncode", mode: 0, inputs: [{ name: "clip", type: "CLIP", link: 3 }], outputs: [{ type: "CONDITIONING", links: [4] }], widgets_values: ["paisaje con montañas"] },
    { id: 7, type: "CLIPTextEncode", mode: 0, inputs: [{ name: "clip", type: "CLIP", link: 5 }], outputs: [{ type: "CONDITIONING", links: [6] }], widgets_values: ["texto, marca de agua"] },
    { id: 5, type: "EmptyLatentImage", mode: 0, inputs: [], outputs: [{ type: "LATENT", links: [2] }], widgets_values: [512, 512, 1] },
    { id: 3, type: "KSampler", mode: 0, inputs: [{ name: "model", type: "MODEL", link: 1 }, { name: "positive", type: "CONDITIONING", link: 4 }, { name: "negative", type: "CONDITIONING", link: 6 }, { name: "latent_image", type: "LATENT", link: 2 }], outputs: [{ type: "LATENT", links: [7] }], widgets_values: [156680208700286, "randomize", 20, 8, "euler", "normal", 1] },
    { id: 8, type: "VAEDecode", mode: 0, inputs: [{ name: "samples", type: "LATENT", link: 7 }, { name: "vae", type: "VAE", link: 8 }], outputs: [{ type: "IMAGE", links: [9] }] },
    { id: 9, type: "SaveImage", mode: 0, inputs: [{ name: "images", type: "IMAGE", link: 9 }], outputs: [], widgets_values: ["ComfyUI"] },
    { id: 10, type: "Note", mode: 0, inputs: [], outputs: [], widgets_values: ["una nota"] },
  ],
  links: [[1, 4, 0, 3, 0, "MODEL"], [2, 5, 0, 3, 3, "LATENT"], [3, 4, 1, 6, 0, "CLIP"], [4, 6, 0, 3, 1, "CONDITIONING"], [5, 4, 1, 7, 0, "CLIP"], [6, 7, 0, 3, 2, "CONDITIONING"], [7, 3, 0, 8, 0, "LATENT"], [8, 4, 2, 8, 1, "VAE"], [9, 8, 0, 9, 0, "IMAGE"]],
});

test("convierte el workflow por defecto como lo hace ComfyUI (orden de widgets, semilla con control, notas fuera)", () => {
  const r = convertirVisualAApi(porDefecto(), ESQUEMA);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(Object.keys(r.api).sort(), ["3", "4", "5", "6", "7", "8", "9"]);
  assert.deepEqual(r.api["3"], { class_type: "KSampler", inputs: { seed: 156680208700286, steps: 20, cfg: 8, sampler_name: "euler", scheduler: "normal", denoise: 1, model: ["4", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["5", 0] } });
  assert.deepEqual(r.api["5"].inputs, { width: 512, height: 512, batch_size: 1 });
  assert.deepEqual(r.api["8"].inputs, { samples: ["3", 0], vae: ["4", 2] });
  assert.equal(r.avisos.length, 0);
  // El resultado pasa el validador de formato API del laboratorio con el mismo esquema.
  const inf = validarWorkflow(r.api, ESQUEMA);
  assert.equal(inf.formato, "api");
  assert.equal(inf.valido, true, JSON.stringify(inf));
});

test("Reroute, bypass, silenciado y PrimitiveNode se resuelven", () => {
  const g = porDefecto();
  // Reroute entre el checkpoint y VAEDecode (vae), LoRA en bypass entre checkpoint y KSampler (model), primitivo para steps.
  g.nodes.push({ id: 20, type: "Reroute", mode: 0, inputs: [{ name: "", type: "*", link: 20 }], outputs: [{ type: "VAE", links: [21] }] } as never);
  g.nodes.push({ id: 21, type: "LoraLoader", mode: 4, inputs: [{ name: "model", type: "MODEL", link: 22 }, { name: "clip", type: "CLIP", link: null }], outputs: [{ type: "MODEL", links: [23] }, { type: "CLIP", links: [] }], widgets_values: ["a.safetensors", 1, 1] } as never);
  g.nodes.push({ id: 22, type: "PrimitiveNode", mode: 0, inputs: [], outputs: [{ type: "INT", links: [24], widget: { name: "steps" } }], widgets_values: [33, "fixed"] } as never);
  g.nodes.push({ id: 23, type: "SaveImage", mode: 2, inputs: [{ name: "images", type: "IMAGE", link: null }], outputs: [], widgets_values: ["silenciado"] } as never);
  g.links = g.links.filter((l) => l[0] !== 8 && l[0] !== 1);
  g.links.push([20, 4, 2, 20, 0, "VAE"], [21, 20, 0, 8, 1, "VAE"], [22, 4, 0, 21, 0, "MODEL"], [23, 21, 0, 3, 0, "MODEL"], [24, 22, 0, 3, 4, "INT"]);
  const ks = g.nodes.find((n) => n.id === 3)!;
  ks.inputs = [...ks.inputs!.map((i) => (i.name === "model" ? { ...i, link: 23 } : i)), { name: "steps", type: "INT", link: 24, widget: { name: "steps" } }];
  g.nodes.find((n) => n.id === 8)!.inputs![1].link = 21;
  const r = convertirVisualAApi(g, ESQUEMA);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.api["8"].inputs.vae, ["4", 2], "Reroute resuelto");
  assert.deepEqual(r.api["3"].inputs.model, ["4", 0], "LoRA en bypass: pasa la entrada del mismo tipo");
  assert.equal(r.api["3"].inputs.steps, 33, "PrimitiveNode → valor literal");
  assert.equal(r.api["21"], undefined); assert.equal(r.api["22"], undefined); assert.equal(r.api["23"], undefined); assert.equal(r.api["20"], undefined);
});

test("errores claros: sin esquema, nodo desconocido, subgrafos, entrada obligatoria sin conectar", () => {
  assert.match(String((convertirVisualAApi(porDefecto(), undefined) as { errores: string[] }).errores), /object_info/);
  const g = porDefecto(); g.nodes[0].type = "NodoPersonalizado";
  const r = convertirVisualAApi(g, ESQUEMA);
  assert.equal(r.ok, false);
  assert.match((r as { errores: string[] }).errores.join(" "), /NodoPersonalizado.*no está en el esquema/);
  assert.match((r as { errores: string[] }).errores.join(" "), /apunta al nodo 4/);
  assert.match(String((convertirVisualAApi({ ...porDefecto(), definitions: { subgraphs: [{}] } }, ESQUEMA) as { errores: string[] }).errores), /subgrafos/);
  const g2 = porDefecto(); g2.nodes.find((n) => n.id === 8)!.inputs![1].link = null;
  assert.match(String((convertirVisualAApi(g2, ESQUEMA) as { errores: string[] }).errores), /falta la entrada obligatoria «vae»/);
  assert.equal(convertirVisualAApi({ "1": { class_type: "X", inputs: {} } }, ESQUEMA).ok, false);
});

test("REAL HTTP + SIMULADO(object_info): «Convertir a formato API» crea una versión nueva en formato API", async () => {
  const falso = createServer((q, r) => {
    r.setHeader("content-type", "application/json");
    r.end(q.url === "/object_info" ? JSON.stringify(ESQUEMA) : JSON.stringify({ system: { comfyui_version: "falso" }, devices: [] }));
  });
  await new Promise<void>((ok) => falso.listen(0, "127.0.0.1", ok));
  const s = await crearServicios({ datos: await mkdtemp(join(tmpdir(), "nx-conv-")), motor: { cacheMs: 0 } });
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    const { token } = await s.sesiones.entrar("ana", "contrasena-larga-1");
    const csrf = (await s.sesiones.deToken(token))!.csrf;
    const cookie = `nx_sesion=${encodeURIComponent(token)}`;
    const post = (ruta: string, d: Record<string, string>) => fetch(base + ruta, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded", referer: base + "/workflows" }, body: new URLSearchParams({ _csrf: csrf, ...d }) });
    const r = await post("/workflows/importar", { nombre: "Por defecto", contenido: JSON.stringify(porDefecto()), tipo: "imagen" });
    const id = /\/workflows\/([\w-]+)/.exec(r.headers.get("location") ?? "")![1];
    const act = { id: "ana", role: "user" as const };
    // Sin ComfyUI: el botón explica que hace falta y convertir falla sin crear versión.
    assert.match(await (await fetch(`${base}/workflows/${id}`, { headers: { cookie } })).text(), /Necesita ComfyUI en marcha/);
    await post(`/workflows/${id}/convertir`, {});
    assert.equal((await s.workflows.obtener(act, id)).versionActual, 1);
    // Con el /object_info (falso): convierte.
    await s.guardarAjustes({ comfyUrl: `http://127.0.0.1:${(falso.address() as { port: number }).port}` });
    const c = await post(`/workflows/${id}/convertir`, {});
    assert.equal(c.status, 303);
    const w = await s.workflows.obtener(act, id);
    assert.equal(w.versionActual, 2);
    assert.equal(w.formato, "api");
    const contenido = (await s.workflows.leerContenido(act, id)) as Record<string, { class_type: string }>;
    assert.equal(contenido["3"].class_type, "KSampler");
    // La versión visual sigue en el historial.
    assert.equal((await s.workflows.versiones(act, id)).length, 2);
  } finally { await new Promise<void>((ok) => srv.close(() => ok())); falso.close(); }
});

test("bypass con dos entradas del mismo tipo: como ComfyUI, la del mismo índice que la salida; si está desconectada, sin conectar", () => {
  const esq = {
    LoadImage: { input: { required: { image: [["a.png", "b.png"]] } }, output: ["IMAGE", "MASK"] },
    Mezcla: { input: { required: { a: ["IMAGE"], b: ["IMAGE"] } }, output: ["IMAGE", "IMAGE"] },
    SaveImage: { input: { required: { images: ["IMAGE"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
  };
  const g = (enlaceB: number | null) => ({
    nodes: [
      { id: 1, type: "LoadImage", mode: 0, inputs: [], outputs: [{ type: "IMAGE", links: [1] }], widgets_values: ["a.png", "image"] },
      { id: 2, type: "LoadImage", mode: 0, inputs: [], outputs: [{ type: "IMAGE", links: enlaceB ? [2] : [] }], widgets_values: ["b.png", "image"] },
      { id: 3, type: "Mezcla", mode: 4, inputs: [{ name: "a", type: "IMAGE", link: 1 }, { name: "b", type: "IMAGE", link: enlaceB }], outputs: [{ type: "IMAGE", links: [] }, { type: "IMAGE", links: [3] }] },
      { id: 4, type: "SaveImage", mode: 0, inputs: [{ name: "images", type: "IMAGE", link: 3 }], outputs: [], widgets_values: ["x"] },
    ],
    links: [[1, 1, 0, 3, 0, "IMAGE"], ...(enlaceB ? [[2, 2, 0, 3, 1, "IMAGE"]] : []), [3, 3, 1, 4, 0, "IMAGE"]],
  });
  const r = convertirVisualAApi(g(2), esq);
  assert.ok(r.ok); assert.deepEqual(r.api["4"].inputs.images, ["2", 0], "salida 1 → entrada 1 (b)");
  const r2 = convertirVisualAApi(g(null), esq);
  assert.equal(r2.ok, false, "la entrada del mismo índice está desconectada → SaveImage queda sin «images»");
});
