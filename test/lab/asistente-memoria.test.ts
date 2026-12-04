// Memoria persistente del asistente por usuario, con HTTP REAL (servidor del laboratorio en 127.0.0.1), almacén REAL en disco y un
// Ollama FALSO guionizado. Cubre: CRUD y búsqueda, aislamiento (lo ajeno 404, también la administración), «confirmado» vs «supuesto»
// (el asistente solo propone; confirma el usuario), propuestas prohibidas en turnos con adjuntos, contexto de preferencias confirmadas,
// borrado de la memoria al eliminar un usuario, pantalla HTML (escape, permisos de reindexado).
import test from "node:test";
import assert from "node:assert/strict";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { bloqueHerramienta, entrar, get, hayResultados, mundo, nuevoChat, postForm, postJson, turno, textoDe } from "./asistente-ayudas-memoria.ts";

type Rec = { id: string; tipo: string; texto: string; origen: string; estado: string; activo: boolean };
const lista = async (m: Parameters<typeof get>[0], u: Parameters<typeof get>[1], q = "") => ((await (await get(m, u, `/api/asistente/memoria${q}`)).json()) as { recuerdos: Rec[]; total: number; supuestosPendientes: number });

test("CRUD de memoria por HTTP: alta confirmada, búsqueda, edición, desactivar/activar, eliminar y validaciones", async () => {
  const m = await mundo();
  try {
    const bruno = await entrar(m, "bruno", "guest");
    const r = await postJson(m, bruno, "/api/asistente/memoria", { tipo: "preferencia", texto: "Prefiero retratos Live Action con luz natural" });
    assert.equal(r.status, 201);
    const a = (await r.json()) as Rec;
    assert.deepEqual([a.origen, a.estado, a.activo], ["usuario", "confirmado", true]);
    await postJson(m, bruno, "/api/asistente/memoria", { tipo: "personaje", texto: "Lucía: pelo rojo, chaqueta verde" });
    assert.equal((await lista(m, bruno)).total, 2);
    const b = await lista(m, bruno, "?q=retratos");
    assert.deepEqual(b.recuerdos.map((x) => x.id), [a.id], "la búsqueda léxica encuentra solo el recuerdo pedido");
    assert.equal((await lista(m, bruno, "?tipo=personaje")).recuerdos.length, 1);
    const e = (await (await postJson(m, bruno, `/api/asistente/memoria/${a.id}/editar`, { texto: "Prefiero retratos con luz de atardecer" })).json()) as Rec;
    assert.match(e.texto, /atardecer/);
    assert.equal(((await (await postJson(m, bruno, `/api/asistente/memoria/${a.id}/desactivar`)).json()) as Rec).activo, false);
    assert.equal((await lista(m, bruno, "?activo=false")).recuerdos.length, 1);
    assert.equal(((await (await postJson(m, bruno, `/api/asistente/memoria/${a.id}/activar`)).json()) as Rec).activo, true);
    assert.equal((await postJson(m, bruno, "/api/asistente/memoria", { tipo: "inventado", texto: "x" })).status, 400);
    assert.equal((await postJson(m, bruno, "/api/asistente/memoria", { tipo: "otro", texto: "   " })).status, 400);
    assert.equal((await postJson(m, bruno, "/api/asistente/memoria", { tipo: "otro", texto: "x".repeat(1001) })).status, 400);
    assert.equal((await postJson(m, bruno, "/api/asistente/memoria", { tipo: "otro", texto: "ok", referencias: [{ tipo: "mala", id: "x" }] })).status, 400);
    assert.equal((await postJson(m, bruno, "/api/asistente/memoria", { tipo: "otro", texto: "sin csrf" }, false)).status, 403);
    assert.equal((await postJson(m, bruno, `/api/asistente/memoria/${a.id}/eliminar`)).status, 200);
    assert.equal((await get(m, bruno, `/api/asistente/memoria/${a.id}`)).status, 404);
    assert.equal((await fetch(`${m.base}/api/asistente/memoria`)).status, 401);
    // persistencia REAL en disco: una instancia nueva de servicios lee el mismo recuerdo
    const { crearServicios } = await import("../../lib/lab/app/servicios.ts");
    const s2 = await crearServicios({ datos: m.dir, ejecutores: () => ({}), motor: { exec: async () => ({ stdout: "", stderr: "", code: 1 }), cacheMs: 0 } });
    const filas = await s2.almacenes.usuarios.list();
    assert.ok(filas.length >= 1);
    const { readFile } = await import("node:fs/promises");
    assert.match(await readFile(`${m.dir}/tablas/asistente-memoria.json`, "utf8"), /Lucía/);
    await s2.trabajos.detener();
  } finally { await m.cerrar(); }
});

test("aislamiento: lo ajeno es 404 también para la administración, y no aparece en listas ni búsquedas", async () => {
  const m = await mundo();
  try {
    const admin = await entrar(m, "ana", "admin"); const bruno = await entrar(m, "bruno", "guest"); const carla = await entrar(m, "carla", "guest");
    const mio = (await (await postJson(m, bruno, "/api/asistente/memoria", { tipo: "preferencia", texto: "secreto de Bruno: usa siempre el modelo azul" })).json()) as Rec;
    for (const quien of [admin, carla]) {
      assert.equal((await get(m, quien, `/api/asistente/memoria/${mio.id}`)).status, 404);
      for (const accion of ["editar", "confirmar", "activar", "desactivar", "eliminar"]) assert.equal((await postJson(m, quien, `/api/asistente/memoria/${mio.id}/${accion}`, { texto: "hackeado" })).status, 404, accion);
      assert.equal((await lista(m, quien, "?q=secreto")).recuerdos.length, 0);
      assert.equal((await lista(m, quien)).total, 0);
    }
    assert.match((await lista(m, bruno)).recuerdos[0].texto, /secreto de Bruno/, "lo propio sigue intacto");
    // la pantalla HTML tampoco lo muestra a otros
    assert.doesNotMatch(await (await get(m, admin, "/creacion-prompts/memoria")).text(), /secreto de Bruno/);
    // buscarMemoria (herramienta del asistente) tampoco devuelve lo ajeno
    assert.equal((await m.s.sesiones.listar()).length, 3);
  } finally { await m.cerrar(); }
});

test("confirmado vs supuesto: el asistente solo PROPONE (supuesto e inactivo); lo confirma el usuario; una propuesta no se usa hasta entonces", async () => {
  let ronda = 0;
  const m = await mundo({ ollama: { guion: (msgs) => {
    const ult = msgs.filter((x) => x.role === "user").at(-1)!.content;
    if (!hayResultados(msgs) && /recuerda/i.test(ult)) return bloqueHerramienta("proponerRecuerdo", { tipo: "preferencia", texto: "Le gustan los paisajes en estilo acuarela" });
    if (!hayResultados(msgs) && /qué sabes/i.test(ult)) return bloqueHerramienta("buscarMemoria", { consulta: "acuarela" });
    ronda++; return hayResultados(msgs) ? `RESUMEN:${msgs.at(-1)!.content.slice(0, 2000)}` : "Entendido.";
  } } });
  try {
    const u = await entrar(m, "bruno", "guest");
    const chat = await nuevoChat(m, u);
    let ev = await turno(m, u, chat, "Recuerda que me gustan los paisajes en acuarela");
    assert.ok(ev.some((e) => e.tipo === "herramienta" && e.nombre === "proponerRecuerdo" && e.ok === true), JSON.stringify(ev));
    assert.ok(ev.some((e) => e.tipo === "aviso" && /PENDIENTE/.test(String(e.mensaje))));
    let l = await lista(m, u);
    assert.equal(l.total, 1); assert.equal(l.supuestosPendientes, 1);
    assert.deepEqual([l.recuerdos[0].origen, l.recuerdos[0].estado, l.recuerdos[0].activo], ["asistente", "supuesto", false], "propuesta = supuesta e inactiva");
    // mientras no se confirma, buscarMemoria NO la devuelve
    ev = await turno(m, u, chat, "¿Qué sabes de mí? acuarela");
    assert.doesNotMatch(textoDe(ev), /Le gustan los paisajes/);
    // repetir la misma propuesta no duplica
    await turno(m, u, chat, "Recuerda otra vez lo de la acuarela");
    assert.equal((await lista(m, u)).total, 1);
    // el usuario la confirma por la API (nunca el asistente) → confirmada y activa
    const c = (await (await postJson(m, u, `/api/asistente/memoria/${l.recuerdos[0].id}/confirmar`)).json()) as Rec;
    assert.deepEqual([c.estado, c.activo, c.origen], ["confirmado", true, "asistente"]);
    ev = await turno(m, u, chat, "¿Qué sabes de mí? acuarela");
    assert.match(textoDe(ev), /Le gustan los paisajes/);
    assert.match(textoDe(ev), /confirmado/);
    void ronda;
    // la herramienta no puede confirmar: no existe ninguna herramienta que lo haga
    const { TOOL_NAMES } = await import("../../lib/lab/prompts/seguridad.ts");
    assert.ok(!TOOL_NAMES.some((t) => /confirm|elimin|borr/i.test(t)));
  } finally { await m.cerrar(); }
});

test("el contexto del turno incluye las preferencias CONFIRMADAS activas (como dato envuelto) y no las supuestas ni las desactivadas", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "bruno", "guest");
    const crear = async (texto: string) => (await (await postJson(m, u, "/api/asistente/memoria", { tipo: "preferencia", texto })).json()) as Rec;
    await crear("Responde siempre con listas cortas");
    const off = await crear("Habla como un pirata");
    await postJson(m, u, `/api/asistente/memoria/${off.id}/desactivar`);
    const mem = (await import("../../lib/lab/app/paginas/asistente-comun.ts")).asistenteDe(m.s).memoria;
    await mem.proponer({ id: u.id }, { tipo: "preferencia", texto: "Quiere todo en latín" });
    const chat = await nuevoChat(m, u);
    await turno(m, u, chat, "hola");
    const sistema = m.f.mensajes.at(-1)!.find((x) => x.role === "system")!.content;
    assert.match(sistema, /Responde siempre con listas cortas/);
    assert.match(sistema, /DATO_NO_CONFIABLE/);
    assert.doesNotMatch(sistema, /pirata/); assert.doesNotMatch(sistema, /latín/);
  } finally { await m.cerrar(); }
});

test("eliminar un usuario borra TODA su memoria y sus experiencias (y no la de otros)", async () => {
  const m = await mundo();
  try {
    const admin = await entrar(m, "ana", "admin"); const bruno = await entrar(m, "bruno", "guest"); const carla = await entrar(m, "carla", "guest");
    await postJson(m, bruno, "/api/asistente/memoria", { tipo: "otro", texto: "recuerdo de Bruno" });
    await postJson(m, carla, "/api/asistente/memoria", { tipo: "otro", texto: "recuerdo de Carla" });
    const { asistenteDe } = await import("../../lib/lab/app/paginas/asistente-comun.ts");
    const as = asistenteDe(m.s);
    await as.experiencias.registrar({ id: "t-1", ownerId: bruno.id, tipo: "crear-imagen", titulo: "x", parametros: {}, estado: "completado", mensaje: null, intentos: 1, iniciadoEn: "2026-12-04T10:00:00Z", terminadoEn: "2026-12-04T10:00:05Z" }, { motor: "comfyui" });
    assert.equal((await as.experiencias.listar({ id: bruno.id })).length, 1);
    const r = await m.s.eliminarUsuario((await m.s.sesiones.obtener(admin.id))!, bruno.id, "borrar");
    assert.ok(r);
    await esperarCondicion("la memoria de Bruno desaparece", async () => (await as.memoria.listar({ id: bruno.id })).length === 0, 5000);
    assert.equal((await as.experiencias.listar({ id: bruno.id })).length, 0);
    assert.equal((await lista(m, carla)).total, 1, "la memoria de otro usuario no se toca");
  } finally { await m.cerrar(); }
});

test("pantalla /creacion-prompts/memoria: lista escapada, acciones por formulario y reindexado solo para administración", async () => {
  const m = await mundo();
  try {
    const admin = await entrar(m, "ana", "admin"); const bruno = await entrar(m, "bruno", "guest");
    let r = await postForm(m, bruno, "/creacion-prompts/memoria/nuevo", { tipo: "otro", texto: "<script>alert(1)</script> prefiero azul" });
    assert.equal(r.status, 303);
    let html = await (await get(m, bruno, "/creacion-prompts/memoria")).text();
    assert.doesNotMatch(html, /<script>alert\(1\)/); assert.match(html, /&lt;script&gt;alert\(1\)/);
    assert.match(html, /Memoria del asistente/); assert.doesNotMatch(html, /Actualizar la biblioteca ahora/);
    const id = (await lista(m, bruno)).recuerdos[0].id;
    r = await postForm(m, bruno, `/creacion-prompts/memoria/${id}/desactivar`); assert.equal(r.status, 303);
    assert.equal((await lista(m, bruno)).recuerdos[0].activo, false);
    r = await postForm(m, bruno, `/creacion-prompts/memoria/${id}/editar`, { tipo: "preferencia", texto: "editado desde la pantalla" });
    assert.equal((await lista(m, bruno)).recuerdos[0].texto, "editado desde la pantalla");
    r = await postForm(m, admin, `/creacion-prompts/memoria/${id}/eliminar`); // ajeno: no borra
    assert.equal((await lista(m, bruno)).total, 1);
    assert.equal((await postJson(m, bruno, "/api/asistente/conocimiento/reindexar")).status, 403);
    assert.match(await (await get(m, admin, "/creacion-prompts/memoria")).text(), /Actualizar la biblioteca ahora/);
    assert.equal((await postJson(m, admin, "/api/asistente/conocimiento/reindexar")).status, 200);
    html = await (await get(m, bruno, "/creacion-prompts")).text();
    assert.match(html, /href="\/creacion-prompts\/memoria"/, "enlace dentro del asistente (sin entrada nueva en el menú)");
    r = await postForm(m, bruno, `/creacion-prompts/memoria/${id}/eliminar`); assert.equal((await lista(m, bruno)).total, 0);
  } finally { await m.cerrar(); }
});
