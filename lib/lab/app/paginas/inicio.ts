// Aplicación de laboratorio — pantalla Inicio (/): estado real del motor, accesos a herramientas con su estado,
// últimos trabajos y generaciones del usuario y transferencias pendientes (aceptar/rechazar de verdad).
// Depende de: servicios (motor.estado, trabajos.listar, compartir.buscar/transferenciasPendientes) y del menú (interfaz/menu.ts).
// Nada se simula: lo que falta (ComfyUI, chat local, ffmpeg, GPU) se muestra con su motivo.
import { buildMenu, type EntradaResuelta } from "../../interfaz/menu.ts";
import { esc } from "../nucleo/http.ts";
import { botonAccion, fecha, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import { actores, volver, type Rutas } from "../servidor.ts";
import type { EstadoMotor } from "../nucleo/motor.ts";

/** Filas «componente + insignia honesta + motivo» del estado del motor. Reutilizada también por /recursos. */
export function filasMotor(e: EstadoMotor): { nombre: string; ok: boolean; detalle: string }[] {
  return [
    { nombre: "ComfyUI", ok: e.comfy.ok, detalle: e.comfy.ok ? `Versión ${e.comfy.version ?? "?"}, ${e.comfy.nodos} nodos.` : e.comfy.motivo },
    { nombre: "Chat local", ok: e.llm.ok, detalle: e.llm.ok ? `${e.llm.modelos.length} modelo(s): ${e.llm.modelos.slice(0, 3).join(", ")}` : e.llm.motivo },
    { nombre: "ffmpeg", ok: e.ffmpeg.ok, detalle: e.ffmpeg.ok ? `Versión ${e.ffmpeg.version}.` : e.ffmpeg.motivo },
    { nombre: "GPU NVIDIA", ok: Array.isArray(e.gpu), detalle: Array.isArray(e.gpu) ? e.gpu.map((g) => `${g.nombre} (${g.vramLibreMB}/${g.vramTotalMB} MB libres)`).join("; ") : e.gpu.motivo },
  ];
}
export const tablaMotor = (e: EstadoMotor) =>
  `<ul class="nx-lista-estado">${filasMotor(e).map((f) => `<li><strong>${esc(f.nombre)}</strong> ${f.ok ? insignia("Disponible", "ok") : insignia("No disponible", "aviso")} <span class="nx-texto-2 nx-pequeno">${esc(f.detalle)}</span></li>`).join("")}</ul>`;

const ETIQUETA_ESTADO: Record<string, [string, "ok" | "aviso" | "error" | "info"]> = {
  "en-cola": ["En cola", "info"], ejecutando: ["Ejecutando", "info"], completado: ["Completado", "ok"],
  fallido: ["Fallido", "error"], cancelado: ["Cancelado", "aviso"], "pendiente-validacion": ["Pendiente de validación", "aviso"],
};

function herramientas(entradas: EntradaResuelta[]): EntradaResuelta[] {
  const out: EntradaResuelta[] = [];
  for (const e of entradas) { if (e.hijos?.length) out.push(...herramientas(e.hijos)); else if (e.capacidad) out.push(e); }
  return out;
}

export function registrar(r: Rutas) {
  r.get("/", async (_p, c) => {
    const u = c.v.usuario!;
    const a = actores(u);
    const [estado, trabajos, generaciones, transferencias] = await Promise.all([
      c.s.motor.estado(), c.s.trabajos.listar(a.trabajos), c.s.compartir.buscar(a.compartir, { filtro: "mios", tipo: "generacion" }), c.s.compartir.transferenciasPendientes(a.compartir),
    ]);
    const caps = await c.s.motor.capacidades();
    const tools = herramientas(buildMenu(u.rol, caps).flatMap((s) => s.entradas));
    const accesos = tools.map((t) => `<li><a href="${esc(t.ruta)}">${esc(t.etiqueta)}</a> ${t.estado === "disponible" ? insignia("Disponible", "ok") : insignia("Pendiente de validación", "aviso")}${t.motivo ? `<br><span class="nx-texto-2 nx-pequeno">${esc(t.motivo)}</span>` : ""}</li>`).join("");
    const ult = trabajos.slice(0, 5);
    const filasTrabajos = ult.length
      ? `<ul>${ult.map((t) => { const [txt, tipo] = ETIQUETA_ESTADO[t.estado] ?? [t.estado, "info" as const]; return `<li>${esc(t.titulo)} ${insignia(txt, tipo)} <span class="nx-texto-2 nx-pequeno">${esc(fecha(t.queuedAt))}</span></li>`; }).join("")}</ul>`
      : `<p class="nx-vacio-grande">Aún no has lanzado trabajos.</p>`;
    const gens = generaciones.slice(0, 6);
    const filasGen = gens.length
      ? `<ul>${gens.map((g) => `<li><a href="/biblioteca">${esc(g.nombre)}</a> <span class="nx-texto-2 nx-pequeno">${esc(fecha(g.updatedAt))}</span></li>`).join("")}</ul>`
      : `<p class="nx-vacio-grande">Todavía no hay generaciones. Aparecerán aquí cuando un trabajo termine.</p>`;
    const transf = transferencias.length
      ? tarjeta("Transferencias pendientes", `<p class="nx-texto-2">Otra persona te ofrece estos elementos. Al aceptar pasan a ser tuyos y privados.</p><ul>${transferencias.map((t) => `<li>${esc(t.nombre)} <span class="nx-texto-2 nx-pequeno">(${esc(t.tipo)} de ${esc(t.de ?? "—")}, ${esc(fecha(t.propuestaEn))})</span>
<div class="nx-acciones">${botonAccion(c.v, `/transferencias/${encodeURIComponent(t.id)}/aceptar`, "Aceptar", { clase: "nx-boton--primario nx-boton--pequeno" })}${botonAccion(c.v, `/transferencias/${encodeURIComponent(t.id)}/rechazar`, "Rechazar", { clase: "nx-boton--pequeno" })}</div></li>`).join("")}</ul>`)
      : "";
    const cuerpo = `${transf}
<div class="nx-rejilla nx-rejilla--2">
${tarjeta("Estado del motor", `${tablaMotor(estado)}<p class="nx-texto-2 nx-pequeno">Comprobado ${esc(fecha(estado.comprobadoEn))}. <a href="/recursos">Ver recursos</a> · <a href="/configuracion">Configuración</a></p>`)}
${tarjeta("Últimos trabajos", `${filasTrabajos}<p><a href="/cola">Ver la cola de generación</a></p>`)}
</div>
${tarjeta("Herramientas", `<ul class="nx-lista-estado">${accesos}</ul>`)}
${tarjeta("Últimas generaciones", `${filasGen}<p><a href="/biblioteca">Abrir mi biblioteca</a></p>`)}`;
    return pagina(c.v, { titulo: "Inicio", activa: "inicio", cuerpo });
  });

  for (const accion of ["aceptar", "rechazar"] as const) {
    r.post(`/transferencias/:id/${accion}`, async (p, c) => {
      const a = actores(c.v.usuario!).compartir;
      if (accion === "aceptar") await c.s.compartir.aceptarTransferencia(a, p.params.id);
      else await c.s.compartir.rechazarTransferencia(a, p.params.id);
      return volver("/", "ok", accion === "aceptar" ? "Transferencia aceptada: el elemento ya es tuyo." : "Transferencia rechazada.");
    });
  }
}
