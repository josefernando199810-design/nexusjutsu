// Pantalla «Memoria del asistente» (/creacion-prompts/memoria): consultar, buscar, añadir, editar, confirmar, desactivar y eliminar los
// recuerdos PROPIOS (lo que el asistente usa para mejorar sin reentrenar), ver las mediciones de tus trabajos y el estado de la
// biblioteca de conocimiento (búsqueda semántica o por palabras). Va DENTRO del asistente: no tiene entrada propia en el menú.
// Reglas: todo es del usuario que mira (lo ajeno responde 404, también a la administración); el asistente solo PROPONE («supuesto» e
// inactivo) y aquí se confirma o se descarta; las mediciones («experiencia») no se reescriben, solo se desactivan o eliminan. La
// reindexación de la biblioteca (incremental por hash de fragmento) es solo de la administración y NO toca la memoria de nadie.
// Todo texto de recuerdos, errores y fragmentos se pinta ESCAPADO. Los POST llevan CSRF (lo exige el servidor).
import { ErrorHttp, esc } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import { actores, volver, type Rutas } from "../servidor.ts";
import { ETIQUETA_TIPO, TIPOS_RECUERDO, type Recuerdo } from "../../asistente/memoria/memoria.ts";
import { formatearDuracion } from "../../asistente/experiencias/experiencias.ts";
import { asistenteDe, eliminarRecuerdo } from "./asistente-comun.ts";

const RUTA = "/creacion-prompts/memoria";
const css = `<link rel="stylesheet" href="/estatico/prompts.css">`;
const opciones = (sel: string, items: readonly (readonly [string, string])[], vacio?: string) => `${vacio !== undefined ? `<option value="">${esc(vacio)}</option>` : ""}${items.map(([v, t]) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(t)}</option>`).join("")}`;
const TIPOS_OPC = TIPOS_RECUERDO.map((t) => [t, ETIQUETA_TIPO[t]] as const);
const ORIGEN: Record<string, string> = { usuario: "Tú", experiencia: "Medido (cola)", asistente: "Propuesto por el asistente" };

export function registrarMemoria(r: Rutas) {
  r.get(RUTA, async (p, c) => {
    const u = c.v.usuario!;
    const as = asistenteDe(c.s);
    const a = actores(u).chat;
    await as.sincronizar(u.id).catch(() => 0); // registra lo terminado desde la última vez (idempotente)
    const q = (p.query.get("q") ?? "").trim().slice(0, 100);
    const tipo = p.query.get("tipo") ?? "", estado = p.query.get("estado") ?? "", origen = p.query.get("origen") ?? "";
    const todos = await as.memoria.listar(a);
    const lista = await as.memoria.listar(a, { q, ...(tipo ? { tipo } : {}), ...(estado ? { estado } : {}), ...(origen ? { origen } : {}) });
    const pendientes = todos.filter((x) => x.estado === "supuesto" && !x.activo);
    const exps = new Map((await as.experiencias.listar(a, 500)).map((e) => [e.id, e]));

    const fila = (x: Recuerdo) => {
      const base = `${RUTA}/${esc(x.id)}`;
      const e = x.experienciaId ? exps.get(x.experienciaId) : undefined;
      const medicion = e ? `<details><summary class="nx-pequeno">Ver medición</summary><dl class="me-medicion"><dt>Trabajo</dt><dd><code>${esc(e.trabajoId)}</code> · ${esc(e.tipoTrabajo)} · ${esc(e.resultado)}</dd><dt>Motor</dt><dd>${esc(e.motor)}</dd><dt>Modelo / LoRA</dt><dd>${esc(e.modelo ?? "no consta")}${e.loras.length ? ` + ${esc(e.loras.join(", "))}` : ""}</dd><dt>Duración</dt><dd>${esc(formatearDuracion(e.duracionMs))}</dd><dt>Consumo</dt><dd>No medido (el motor no lo reporta)</dd>${e.calidad ? `<dt>Calidad</dt><dd>${esc(e.calidad.accion)} · ${esc(e.calidad.motivo)}</dd>` : ""}${e.error ? `<dt>Error</dt><dd>${esc(e.error)}</dd>` : ""}${e.solucion ? `<dt>Solución (medida)</dt><dd>${esc(e.solucion)}</dd>` : ""}</dl></details>` : "";
      const editar = x.origen === "experiencia" ? "" : `<details><summary class="nx-pequeno">Editar</summary>${formulario(c.v, `${base}/editar`, `<label>Tipo <select name="tipo">${opciones(x.tipo, TIPOS_OPC)}</select></label><label>Texto <textarea name="texto" rows="3" maxlength="1000" required>${esc(x.texto)}</textarea></label><button class="nx-boton nx-boton--pequeno" type="submit">Guardar cambios</button>`, `class="nx-form"`)}</details>`;
      const acciones = [
        x.estado === "supuesto" ? botonAccion(c.v, `${base}/confirmar`, "Confirmar", { clase: "nx-boton--primario nx-boton--pequeno" }) : "",
        botonAccion(c.v, `${base}/${x.activo ? "desactivar" : "activar"}`, x.activo ? "Desactivar" : "Activar", { clase: "nx-boton--pequeno" }),
        botonAccion(c.v, `${base}/eliminar`, x.estado === "supuesto" && !x.activo ? "Descartar" : "Eliminar", { clase: "nx-boton--peligro nx-boton--pequeno", confirmar: "¿Eliminar este recuerdo? No se puede deshacer." }),
      ].join(" ");
      return `<tr id="r-${esc(x.id)}"><td>${esc(ETIQUETA_TIPO[x.tipo])}</td><td class="me-texto">${esc(x.texto)}${medicion}${editar}</td><td>${esc(ORIGEN[x.origen] ?? x.origen)}</td><td>${x.estado === "confirmado" ? insignia("confirmado", "ok") : insignia("supuesto", "aviso")} ${x.activo ? insignia("activo", "info") : insignia("desactivado", "pendiente")}</td><td>${esc(fecha(x.actualizadoEn))}</td><td class="me-acciones">${acciones}</td></tr>`;
    };

    const kq = (p.query.get("kq") ?? "").trim().slice(0, 200);
    const resK = kq ? await as.conocimiento.buscar(kq, { limite: 4 }) : null;
    const est = await as.conocimiento.estado();
    const bloqueProp = pendientes.length ? tarjeta(`El asistente propone recordar (${pendientes.length})`, `<p class="nx-pequeno">Son suposiciones del asistente: <strong>no se usan</strong> hasta que las confirmes. Revísalas y confirma solo lo que sea cierto.</p><div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Tipo</th><th>Recuerdo</th><th>Origen</th><th>Estado</th><th>Fecha</th><th>Acciones</th></tr></thead><tbody>${pendientes.map(fila).join("")}</tbody></table></div>`) : "";
    const cuerpo = `${css}
<p><a href="/creacion-prompts">← Conversaciones</a> · <a href="/creacion-prompts/herramientas">Herramientas del asistente</a></p>
<p class="nx-texto-2">Lo que el asistente recuerda de ti para mejorar con el uso <strong>sin reentrenar ningún modelo</strong>. Es solo tuyo: nadie más lo ve (ni la administración). Los recuerdos «confirmados» los dijiste o aprobaste tú, o los midió el sistema; los «supuestos» son inferencias y no cuentan hasta que los confirmes.</p>
${bloqueProp}
${tarjeta("Añadir un recuerdo", formulario(c.v, `${RUTA}/nuevo`, `<label>Tipo <select name="tipo">${opciones("preferencia", TIPOS_OPC)}</select></label><label>Qué debe recordar el asistente <textarea name="texto" rows="3" maxlength="1000" required placeholder="Ej.: Prefiero retratos en estilo Live Action con luz natural."></textarea></label><button class="nx-boton nx-boton--primario" type="submit">Guardar recuerdo</button>`, `class="nx-form"`))}
${tarjeta(`Tus recuerdos (${todos.length})`, `<form method="get" action="${RUTA}" class="nx-fila"><label>Buscar <input name="q" value="${esc(q)}" maxlength="100"></label><label>Tipo <select name="tipo">${opciones(tipo, TIPOS_OPC, "Todos")}</select></label><label>Estado <select name="estado">${opciones(estado, [["confirmado", "Confirmado"], ["supuesto", "Supuesto"]], "Todos")}</select></label><label>Origen <select name="origen">${opciones(origen, [["usuario", "Tú"], ["experiencia", "Medido"], ["asistente", "Asistente"]], "Todos")}</select></label><button class="nx-boton" type="submit">Filtrar</button></form>
${lista.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Tipo</th><th>Recuerdo</th><th>Origen</th><th>Estado</th><th>Fecha</th><th>Acciones</th></tr></thead><tbody>${lista.map(fila).join("")}</tbody></table></div>` : `<p class="nx-vacio-grande">${todos.length ? "Ningún recuerdo coincide." : "Aún no hay recuerdos. Añade uno, o aparecerán solos las mediciones de tus trabajos terminados."}</p>`}`)}
${tarjeta("Biblioteca de conocimiento de Nexusjutsu", `<p>${est.fragmentos ? `${est.archivos} documentos · ${est.fragmentos} fragmentos indexados.` : "Aún sin indexar (se indexa sola en la primera consulta)."} Búsqueda: ${est.embeddings.modelo && est.embeddings.vectores ? `semántica con <code>${esc(est.embeddings.modelo)}</code> (${est.embeddings.vectores} vectores) + palabras` : "<strong>sin embeddings: búsqueda por palabras</strong> (no se instala ni descarga ningún modelo)"}.</p>
<p class="nx-pequeno">Es la documentación del proyecto (global, sin datos de personas). Los datos vivos —modelos, LoRA, workflows, motores, equipo— los consulta el asistente en el momento. Al actualizar Nexusjutsu solo se reindexan los fragmentos que cambiaron; tu memoria no se toca.</p>
<form method="get" action="${RUTA}" class="nx-fila"><label>Probar la búsqueda <input name="kq" value="${esc(kq)}" maxlength="200"></label><button class="nx-boton" type="submit">Buscar</button></form>
${resK ? `<p class="nx-pequeno">${resK.modo === "hibrido" ? "Búsqueda semántica + palabras." : esc(resK.aviso ?? "Búsqueda por palabras.")}</p>${resK.resultados.length ? `<ol>${resK.resultados.map((x) => `<li><strong>${esc(x.titulo)}</strong> <code>${esc(x.fuente)}</code><div class="me-fragmento">${esc(x.texto.slice(0, 500))}</div></li>`).join("")}</ol>` : "<p>Sin resultados.</p>"}` : ""}
${u.rol === "admin" ? formulario(c.v, `${RUTA}/conocimiento/reindexar`, `<button class="nx-boton" type="submit">Actualizar la biblioteca ahora</button> <span class="nx-pequeno">Solo reindexa lo cambiado; los embeddings se calculan si hay un modelo instalado y no hay una generación en curso.</span>`, `class="nx-en-linea"`) : ""}`)}`;
    return pagina(c.v, { titulo: "Memoria del asistente", activa: "prompts", cuerpo });
  });

  const form = (ruta: string, f: (id: string, d: URLSearchParams, c: Parameters<Parameters<Rutas["post"]>[1]>[1]) => Promise<string>) => r.post(ruta, async (p, c) => {
    const msg = await f(p.params.mid ?? "", await p.formulario(), c);
    return volver(RUTA, "ok", msg);
  });
  r.post(`${RUTA}/nuevo`, async (p, c) => {
    const d = await p.formulario();
    await asistenteDe(c.s).memoria.crearDelUsuario(actores(c.v.usuario!).chat, { tipo: d.get("tipo"), texto: d.get("texto") });
    return volver(RUTA, "ok", "Recuerdo guardado.");
  });
  form(`${RUTA}/:mid/editar`, async (id, d, c) => { await asistenteDe(c.s).memoria.editar(actores(c.v.usuario!).chat, id, { texto: d.get("texto") ?? undefined, tipo: d.get("tipo") ?? undefined }); return "Recuerdo actualizado."; });
  form(`${RUTA}/:mid/confirmar`, async (id, _d, c) => { await asistenteDe(c.s).memoria.confirmar(actores(c.v.usuario!).chat, id); return "Recuerdo confirmado: el asistente ya puede usarlo."; });
  form(`${RUTA}/:mid/activar`, async (id, _d, c) => { await asistenteDe(c.s).memoria.activar(actores(c.v.usuario!).chat, id); return "Recuerdo activado."; });
  form(`${RUTA}/:mid/desactivar`, async (id, _d, c) => { await asistenteDe(c.s).memoria.desactivar(actores(c.v.usuario!).chat, id); return "Recuerdo desactivado: el asistente dejará de usarlo."; });
  form(`${RUTA}/:mid/eliminar`, async (id, _d, c) => { await eliminarRecuerdo(c.s, actores(c.v.usuario!).chat, id); return "Recuerdo eliminado."; });
  r.post(`${RUTA}/conocimiento/reindexar`, async (_p, c) => {
    if (c.v.usuario!.rol !== "admin") throw new ErrorHttp(403, "Solo la administración puede reindexar la biblioteca.");
    const k = asistenteDe(c.s).conocimiento;
    const inf = await k.reindexar();
    const emb = await k.completarEmbeddings().catch(() => ({ nuevos: 0, pendientes: 0, motivo: "No se pudieron calcular embeddings." }));
    return volver(RUTA, "ok", `Biblioteca actualizada: ${inf.archivosLeidos} documentos leídos, ${inf.fragmentosNuevos} fragmentos nuevos, ${inf.fragmentosEliminados} eliminados, ${inf.fragmentosConservados} conservados (${inf.ms} ms). ${emb.nuevos ? `${emb.nuevos} embeddings nuevos. ` : ""}${emb.motivo ?? ""}`.trim());
  });
}
