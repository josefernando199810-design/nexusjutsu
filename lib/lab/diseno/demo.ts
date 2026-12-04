// Demostración del nuevo diseño (prioridad 4): genera UNA página HTML estática con todos los componentes en sus
// estados, alimentados por los contratos REALES del laboratorio (menú, plan de selección, eventos del asistente,
// edición de regiones). Los datos son de ejemplo (simulados). Se verifica en navegador con
// test/lab/diseno-navegador.test.ts. Regenerar: node --experimental-strip-types docs/lab/diseno/generar-demo.ts
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Resource } from "../biblioteca/recurso.ts";
import { buildMenu } from "../interfaz/menu.ts";
import type { EventoAsistente } from "../prompts/asistente.ts";
import { planificarSeleccion } from "../seleccion/planificador.ts";
import { NxBorrador, NxMenu, NxMensaje, NxPlan, NxProgreso, NxReferencias, NxRegiones, NxSelector } from "./componentes.ts";
import { aplicarEvento, chatInicial, editarRegiones, enviarUsuario, vistaPlan } from "./estado.ts";

const lic = { name: "Apache-2.0", url: "https://example.org", kind: "open" as const, personalUse: true, commercialUse: "yes" as const, commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" };
const recurso = (id: string, o: Partial<Resource>): Resource => ({
  id, name: id, kind: "checkpoint", architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1.0", source: { origin: "local", url: null, retrievedAt: null },
  license: lic, sizeBytes: 1, sha256: "a".repeat(64), dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 7000, measuredMB: null }, tests: [],
  physicalPath: `/m/${id}.safetensors`, references: [], inventory: "verificado", usage: "activado-automatico", ...o,
});

export function generarDemo(): string {
  const menu = buildMenu("admin", { "asistente-local": null, "crear-imagen": null, "crear-video": "Falta un modelo de vídeo instalado.", "editar-imagen": null, "editar-video": null, "video-referencia": null, "historias-animadas": null });
  const plan = planificarSeleccion({
    tarea: { tipo: "imagen", capacidades: ["piel realista"], estilo: "Live Action", etapa: "base" },
    recursos: [
      recurso("RealVis XL 5", { capabilities: ["piel-realista", "estilo:live-action"], memory: { estimatedMB: 7000, measuredMB: 6800 } }),
      recurso("Flux Dev (22 GB)", { architecture: "flux", memory: { estimatedMB: 22000, measuredMB: null } }),
      recurso("Piel natural", { kind: "lora", capabilities: ["piel-realista"], memory: { estimatedMB: 300, measuredMB: null } }),
    ],
    workflows: [], memoria: { vramLibreMB: 14500, ramLibreMB: 28000, permitirDescargaParcial: false },
    entorno: { acceptedFormats: ["safetensors"], installedNodes: {}, installedResourceIds: [], license: { region: "EU", purpose: "personal", authorizations: [], now: new Date("2026-12-03") } },
  });
  let chat = enviarUsuario(chatInicial(), "Quiero un retrato de @1 en la playa al atardecer");
  const eventos: EventoAsistente[] = [
    { tipo: "inicio", mensajeId: "m1" },
    { tipo: "herramienta", nombre: "consultarCatalogo", ok: true },
    { tipo: "texto", delta: "Tienes RealVis XL 5 y el LoRA «Piel natural». Te propongo este borrador:" },
    { tipo: "borrador", borrador: { destino: "crear-imagen", prompt: "@1 en la orilla al atardecer, luz dorada, piel natural, 85 mm", referencias: [{ numero: 1, tipo: "personaje", id: "p1", papel: "persona principal" }], estilo: "Live Action", calidad: "Medio" }, validacion: { ok: true, errors: [], warnings: [] }, preparado: { requiresConfirmation: true, estimatedCost: { unidades: 3, aproximado: true, descripcion: "" }, confirmationToken: "t", expiresAt: 0 } },
    { tipo: "borrador", borrador: { destino: "crear-video", prompt: "@2 baila", referencias: [], estilo: "Auto", calidad: "Ultra" }, validacion: { ok: false, errors: ["El destino «crear-video» no está disponible en este equipo.", "El prompt menciona @2, que no existe."], warnings: [] }, preparado: null },
    { tipo: "fin", estado: "completo" },
  ];
  for (const e of eventos) chat = aplicarEvento(chat, e);
  chat = aplicarEvento(aplicarEvento(enviarUsuario(chat, "¿Y en vídeo?"), { tipo: "inicio", mensajeId: "m2" }), { tipo: "texto", delta: "Para vídeo necesitarías" });
  chat = aplicarEvento(chat, { tipo: "fin", estado: "incompleto", motivo: "cancelado" });

  let regiones = editarRegiones([], { tipo: "añadir", region: { tipo: "persona", prompt: "chaqueta de cuero roja", negativo: "logotipos", fuerza: 0.7, inicio: 0, fin: 6 } }, 12).regiones;
  regiones = editarRegiones(regiones, { tipo: "añadir", region: { tipo: "fondo", prompt: "atardecer con nubes violetas", fuerza: 0.5, inicio: 3, fin: 12, aviso: "Se solapa con la región 1 entre 0:03 y 0:06: gana la 1 (prioridad)." } }, 12).regiones;
  regiones = editarRegiones(regiones, { tipo: "añadir", region: { tipo: "objeto", prompt: "", fuerza: 0.4, inicio: 8, fin: 10 } }, 12).regiones;

  const tarjeta = (titulo: string, ...hijos: unknown[]) => h("section", { className: "nx-demo__tarjeta" }, h("h2", null, titulo), ...(hijos as never[]));
  const cuerpo = h("div", { className: "nx-raiz nx-demo" },
    NxMenu({ secciones: menu, activa: "crear-imagen" }),
    h("main", { className: "nx-demo__principal", id: "principal" },
      h("h1", { style: { margin: 0, fontSize: "clamp(26px, 3vw, 36px)" } }, "Crear imagen"),
      tarjeta("Estilo y calidad",
        NxSelector({ nombre: "estilo", etiqueta: "Estilo", valor: "Live Action", opciones: ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"].map((v) => ({ valor: v, etiqueta: v })) }),
        NxSelector({ nombre: "calidad", etiqueta: "Calidad", valor: "Medio", opciones: [{ valor: "Normal", etiqueta: "Normal", detalle: "Rápida" }, { valor: "Medio", etiqueta: "Medio", detalle: "Equilibrada" }, { valor: "Ultra", etiqueta: "Ultra", detalle: "Necesita 20 GB", desactivada: "Tu GPU tiene 16 GB" }] })),
      tarjeta("Referencias", NxReferencias({ referencias: [{ numero: 1, nombre: "Lucía", papel: "persona principal" }, { numero: 2, nombre: "atardecer.jpg", papel: "estilo de luz" }] }), NxReferencias({ referencias: [] })),
      tarjeta("Plan de generación", NxPlan({ p: vistaPlan(plan) })),
      tarjeta("Progreso", NxProgreso({ etiqueta: "Etapa base", fraccion: 0.42, etaSegundos: 95, etapa: "Etapa 1 de 3 · RealVis XL 5" }), NxProgreso({ etiqueta: "Ampliación", fraccion: null, etaSegundos: null })),
      tarjeta("Creación de prompts",
        ...chat.mensajes.map((m, i) => h("div", { key: i, className: "nx-demo__turno" }, NxMensaje(m), ...chat.borradores.filter((b) => b.mensaje === i).map((b, k) => h("div", { key: k }, NxBorrador({ b })))))),
      tarjeta("Editar vídeo · regiones", NxRegiones({ regiones, duracion: 12, seleccionada: 1 }))));
  const css = readFileSync(new URL("./nexus-lab.css", import.meta.url), "utf8");
  return `<!DOCTYPE html>\n<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nexusjutsu · nuevo diseño (demo de laboratorio)</title><style>body{margin:0;background:#05070f}${css}</style></head><body>${renderToStaticMarkup(cuerpo)}</body></html>\n`;
}
