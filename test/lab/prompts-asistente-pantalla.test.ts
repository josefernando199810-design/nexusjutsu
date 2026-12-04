// Pantalla «Herramientas del asistente» (/creacion-prompts/herramientas). SIMULADO: el «Ollama» es un servidor HTTP FALSO en 127.0.0.1
// (puerto libre; se le dice a la app que ese puerto es el de Ollama) y el OpenAI-compatible también es falso. La app es el servidor
// HTTP REAL del laboratorio con servicios reales sobre una carpeta temporal. No hay modelo de lenguaje real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { AJUSTES_OLLAMA } from "../../lib/lab/asistente/ollama.ts";

const H = "/creacion-prompts/herramientas";
type Sesion = { cookie: string; csrf: string; id: string };

// ---- Ollama falso ---------------------------------------------------------------------------------------------------------
type Fake = { puerto: number; cuerpos: Record<string, any>[]; cierres: number; responder: (c: Record<string, any>) => string | "colgar"; modelos: string[]; cerrar(): Promise<void> };
async function ollamaFalso(): Promise<Fake> {
  const f: Fake = { puerto: 0, cuerpos: [], cierres: 0, responder: () => "ok", modelos: ["qwen3.5:9b"], cerrar: async () => {} };
  const srv = createServer((req: IncomingMessage, res) => {
    req.on("close", () => { if (!res.writableEnded) f.cierres++; });
    if (req.method === "GET" && req.url === "/api/tags") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ models: f.modelos.map((name) => ({ name })) })); return; }
    let t = "";
    req.on("data", (d) => (t += d));
    req.on("end", () => {
      if (req.url !== "/api/chat") { res.statusCode = 404; res.end("no"); return; }
      const cuerpo = JSON.parse(t);
      f.cuerpos.push(cuerpo);
      const r = f.responder(cuerpo);
      if (r === "colgar") { res.writeHead(200, { "content-type": "application/x-ndjson" }); res.write(JSON.stringify({ message: { content: "" }, done: false }) + "\n"); return; }
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(JSON.stringify({ message: { content: r.slice(0, 5) }, done: false }) + "\n");
      res.write(JSON.stringify({ message: { content: r.slice(5) }, done: false }) + "\n");
      res.end(JSON.stringify({ message: { content: "" }, done: true }) + "\n");
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  f.puerto = (srv.address() as AddressInfo).port;
  f.cerrar = () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); });
  return f;
}

// ---- Entorno ----------------------------------------------------------------------------------------------------------------
type Entorno = { dir: string; s: Servicios; server: Server; base: string; cerrar(): Promise<void> };
async function entorno(): Promise<Entorno> {
  const dir = await mkdtemp(join(tmpdir(), "nx-asist-"));
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}), motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { dir, s, server, base, async cerrar() { server.closeAllConnections(); server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); } };
}
async function entrar(e: Entorno, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  const u = await e.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await e.s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await e.s.sesiones.deToken(token))!.csrf, id: u.id };
}
const pedir = (e: Entorno, u: Sesion | null, ruta: string, cuerpo?: Record<string, string>, senal?: AbortSignal) =>
  fetch(e.base + ruta, { method: cuerpo ? "POST" : "GET", redirect: "manual", signal: senal, headers: { ...(u ? { cookie: u.cookie } : {}), ...(cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: cuerpo ? new URLSearchParams({ ...(u ? { _csrf: u.csrf } : {}), ...cuerpo }) : undefined });
const apuntarA = (e: Entorno, f: Fake, modelo: string | null = null) => { AJUSTES_OLLAMA.puerto = String(f.puerto); return e.s.guardarAjustes({ llmUrl: `http://127.0.0.1:${f.puerto}`, llmModelo: modelo }); };
const enlaces = (html: string) => [...html.matchAll(/<a class="nx-boton[^"]*" href="([^"]+)">Usar en ([^<]+)<\/a>/g)].map((m) => ({ href: m[1].replace(/&amp;/g, "&"), destino: m[2] }));

/** Trabajo propio terminado, insertado directamente (sin ejecutor): fallido con mensaje y/o con informe de calidad. */
async function trabajoFalso(e: Entorno, dueno: Sesion, o: { mensaje?: string; informe?: unknown; titulo?: string }): Promise<string> {
  const salidas = o.informe === undefined ? [] : [{ nombre: "informe-calidad.json", mime: "application/json", bytes: 100 }];
  const t = await e.s.almacenes.trabajos.insert({ ownerId: dueno.id, tipo: "crear-imagen", titulo: o.titulo ?? "Trabajo de prueba", parametros: {}, estado: o.mensaje ? "fallido" : "completado", progreso: null, etapa: null, mensaje: o.mensaje ?? null, salidas, intentos: 1, queuedAt: new Date().toISOString(), iniciadoEn: null, terminadoEn: new Date().toISOString(), elementoId: null } as never);
  if (o.informe !== undefined) { const dir = join(e.dir, "salidas", dueno.id, t.id); await mkdir(dir, { recursive: true }); await writeFile(join(dir, "informe-calidad.json"), JSON.stringify(o.informe)); }
  return t.id;
}
const INFORME = { decision: { accion: "revision-usuario", motivo: "Se requiere revisión <b>manual</b>" }, estadoReintento: "agotado", criterios: [{ etiqueta: "Nitidez", evidencia: "medido-ffmpeg", puntuacion: 0.4 }, { etiqueta: "Identidad", evidencia: "no-evaluado", detalle: "Sin motor" }], intentos: [{}, {}], limiteReintentos: 2 };

const limpiar = async (e: Entorno, f?: Fake) => { if (f) await f.cerrar(); await e.cerrar(); AJUSTES_OLLAMA.puerto = "11434"; };
const dec = (r: Response) => decodeURIComponent((r.headers.getSetCookie().find((c) => c.startsWith("nx_flash=")) ?? "").split(";")[0].slice(9));

test("Mejorar y Traducir: usan el Ollama falso, el texto del modelo sale ESCAPADO y el botón prellena Crear imagen/vídeo sin encolar", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest");
    f.responder = () => "Un gato bajo la lluvia <script>alert(1)</script> con luz de neón";
    const r = await pedir(e, ana, `${H}/mejorar`, { prompt: "un gato bajo la lluvia", destino: "imagen" });
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /Un gato bajo la lluvia &lt;script&gt;alert\(1\)&lt;\/script&gt; con luz de neón/);
    assert.ok(!html.includes("<script>alert(1)"), "el texto del modelo nunca se inserta sin escapar");
    const [uso] = enlaces(html);
    assert.equal(uso.destino, "Crear imagen");
    assert.ok(uso.href.startsWith("/crear-imagen?prompt="));
    const cuerpo = f.cuerpos.at(-1)!;
    assert.equal(cuerpo.model, "qwen3.5:9b");
    assert.equal(cuerpo.stream, true);
    assert.match(JSON.stringify(cuerpo.messages), /<<<DATOS\\nun gato bajo la lluvia\\nDATOS>>>/);
    const dest = await (await pedir(e, ana, uso.href)).text();
    assert.match(dest, /<textarea id="prompt"[^>]*>Un gato bajo la lluvia &lt;script&gt;/);
    assert.match(dest, /Formulario prellenado con la sugerencia del asistente/);
    assert.ok(!dest.includes("<script>alert(1)"));
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "prellenar no encola nada");

    // Para vídeo el enlace va a Crear vídeo y el formulario queda prellenado.
    f.responder = () => "Plano lento de un gato en la lluvia";
    const v = await (await pedir(e, ana, `${H}/mejorar`, { prompt: "gato", destino: "video" })).text();
    const [uv] = enlaces(v);
    assert.equal(uv.destino, "Crear vídeo");
    const vd = await (await pedir(e, ana, uv.href)).text();
    assert.match(vd, /<textarea name="prompt"[^>]*>Plano lento de un gato en la lluvia<\/textarea>/);
    assert.match(vd, /Formulario prellenado con la sugerencia del asistente/);

    // Traducir: respuesta escapada, sin botón de uso, y la instrucción pide inglés.
    f.responder = () => "A cat <img src=x onerror=alert(1)> in the rain";
    const t = await (await pedir(e, ana, `${H}/traducir`, { prompt: "un gato en la lluvia", idioma: "en" })).text();
    assert.match(t, /A cat &lt;img src=x onerror=alert\(1\)&gt; in the rain/);
    assert.ok(!t.includes("<img src=x"));
    assert.match(JSON.stringify(f.cuerpos.at(-1)!.messages), /inglés/);
    // Prompt vacío: aviso sin llamar al modelo.
    const n = f.cuerpos.length;
    const vacio = await pedir(e, ana, `${H}/traducir`, { prompt: "   ", idioma: "en" });
    assert.equal(vacio.status, 303);
    assert.match(dec(vacio), /Escribe el prompt/);
    assert.equal(f.cuerpos.length, n);
  } finally { await limpiar(e, f); }
});

test("Explicar error: solo trabajos PROPIOS (otro usuario y administración → 303 sin datos ni llamada al modelo)", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest"), luis = await entrar(e, "luis", "guest"), root = await entrar(e, "root", "admin");
    const id = await trabajoFalso(e, ana, { mensaje: "Fallo de prueba <script>alert(2)</script> en el motor", titulo: "Mi gato" });
    f.responder = () => "Probablemente el motor no está encendido <b>reinícialo</b>.";
    for (const intruso of [luis, root]) {
      const r = await pedir(e, intruso, `${H}/error`, { trabajo: id });
      assert.equal(r.status, 303);
      assert.equal(r.headers.get("location"), H);
      assert.match(dec(r), /Trabajo no encontrado/);
      assert.equal(await r.text(), "");
    }
    for (const raro of ["no-existe", "../../x", "a b"]) assert.equal((await pedir(e, luis, `${H}/error`, { trabajo: raro })).status, 303);
    assert.equal(f.cuerpos.length, 0, "ningún intento ajeno llegó al modelo");
    const ok = await pedir(e, ana, `${H}/error`, { trabajo: id });
    assert.equal(ok.status, 200);
    const html = await ok.text();
    assert.match(html, /Probablemente el motor no está encendido &lt;b&gt;reinícialo&lt;\/b&gt;\./);
    assert.match(html, /Fallo de prueba &lt;script&gt;alert\(2\)&lt;\/script&gt;/);
    assert.ok(!html.includes("<script>alert(2)") && !html.includes("<b>reinícialo"));
    assert.match(JSON.stringify(f.cuerpos[0].messages), /Fallo de prueba/);
    // Un trabajo sin mensaje de error no tiene nada que explicar.
    const sin = await trabajoFalso(e, ana, {});
    const r2 = await pedir(e, ana, `${H}/error`, { trabajo: sin });
    assert.equal(r2.status, 303);
    assert.match(dec(r2), /no tiene un mensaje de error/);
    // Las listas de ayuda de la página solo incluyen trabajos propios.
    const pagina = await (await pedir(e, luis, H)).text();
    assert.ok(!pagina.includes(id));
    assert.ok((await (await pedir(e, ana, H)).text()).includes(id));
  } finally { await limpiar(e, f); }
});

test("Explicar informe de calidad: solo el informe de un trabajo propio (vía cargarVistaCalidad); lo ajeno o sin informe → 303", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest"), luis = await entrar(e, "luis", "guest"), root = await entrar(e, "root", "admin");
    const id = await trabajoFalso(e, ana, { informe: INFORME });
    const sinInforme = await trabajoFalso(e, ana, {});
    const roto = await trabajoFalso(e, ana, { informe: "esto no es un informe" });
    f.responder = () => "La nitidez es baja <u>revisa</u> el origen.";
    for (const intruso of [luis, root]) assert.equal((await pedir(e, intruso, `${H}/informe`, { trabajo: id })).status, 303);
    assert.equal(f.cuerpos.length, 0);
    const r2 = await pedir(e, ana, `${H}/informe`, { trabajo: sinInforme });
    assert.equal(r2.status, 303);
    assert.match(dec(r2), /no tiene informe de calidad/);
    assert.match(dec(await pedir(e, ana, `${H}/informe`, { trabajo: roto })), /no se puede leer/);
    assert.equal(f.cuerpos.length, 0);
    const ok = await pedir(e, ana, `${H}/informe`, { trabajo: id });
    assert.equal(ok.status, 200);
    const html = await ok.text();
    assert.match(html, /La nitidez es baja &lt;u&gt;revisa&lt;\/u&gt; el origen\./);
    assert.ok(!html.includes("<u>revisa"));
    const enviado = JSON.stringify(f.cuerpos[0].messages);
    assert.match(enviado, /Nitidez/);
    assert.match(enviado, /revision-usuario/);
    assert.ok(!enviado.includes(e.dir), "al modelo no se le envían rutas del disco");
  } finally { await limpiar(e, f); }
});

test("Proponer parámetros (imagen): con propuesta válida hay botón «Usar en Crear imagen» que prellena; no aplicable → sin botón", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest");
    f.responder = () => '```json\n{"prompt":"Retrato de un zorro","estilo":"Anime 2.5D","calidad":"Medio","aspecto":"16:9","pasos":30,"cfg":6.5,"explicacion":"Más pasos <i>mejor</i> detalle"}\n```';
    const r = await pedir(e, ana, `${H}/parametros`, { peticion: "un zorro en anime", destino: "imagen" });
    assert.equal(r.status, 200);
    const html = await r.text();
    const us = enlaces(html);
    assert.equal(us.length, 1);
    assert.equal(us[0].destino, "Crear imagen");
    assert.match(html, /Más pasos &lt;i&gt;mejor&lt;\/i&gt; detalle/);
    assert.ok(!html.includes("<i>mejor"));
    const dest = await (await pedir(e, ana, us[0].href)).text();
    assert.match(dest, /<textarea id="prompt"[^>]*>Retrato de un zorro<\/textarea>/);
    assert.match(dest, /<option selected>16:9<\/option>/);
    assert.match(dest, /id="pasos"[^>]*value="30"/);
    assert.match(dest, /id="cfg"[^>]*value="6.5"/);
    assert.match(dest, /name="estilo" checked="" value="Anime 2.5D"/);
    assert.match(dest, /name="calidad" checked="" value="Medio"/);

    const malas: [string, RegExp][] = [
      ['{"pasos":9999}', /pasos/i],
      ['{"aspecto":"99:1"}', /aspecto/i],
      ['{"ancho":512}', /Campos no permitidos: ancho/],
      ['{"modeloId":"../../etc/passwd"}', /Campos no permitidos: modeloId/],
      ['{"estilo":"../../etc"}', /identificador seguro/],
      ['{"__proto__":{"x":1}}', /Clave no permitida|no permitidos/],
      ["Claro, aquí tienes unos parámetros estupendos", /no es JSON válido/],
      ['{"calidad":"Gigante"}', /Calidad no válida/],
    ];
    for (const [resp, patron] of malas) {
      f.responder = () => resp;
      const m = await (await pedir(e, ana, `${H}/parametros`, { peticion: "algo", destino: "imagen" })).text();
      assert.match(m, /La propuesta no se puede aplicar/, resp);
      assert.match(m, patron, resp);
      assert.equal(enlaces(m).length, 0, `sin botón para ${resp}`);
    }
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
  } finally { await limpiar(e, f); }
});

test("Proponer parámetros (vídeo): propuesta válida → «Usar en Crear vídeo» prellenado; duración fuera de rango → sin botón", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest");
    f.responder = () => '{"prompt":"Un faro al amanecer","calidad":720,"duracion":8,"fps":24,"memoria":"bajo","escenas":["Amanece","El mar se calma"]}';
    const html = await (await pedir(e, ana, `${H}/parametros`, { peticion: "un faro", destino: "video" })).text();
    const us = enlaces(html);
    assert.equal(us.length, 1);
    assert.equal(us[0].destino, "Crear vídeo");
    const dest = await (await pedir(e, ana, us[0].href)).text();
    // Las escenas ahora son una casilla por escena (5 por defecto): las dos sugeridas van en las dos primeras.
    assert.match(dest, /name="escena"[^>]*value="Amanece"><\/label><label class="nx-escena">Escena 2 <input type="text" name="escena"[^>]*value="El mar se calma"/);
    assert.match(dest, /name="duracion"[^>]*value="8"/);
    assert.match(dest, /Formulario prellenado con la sugerencia del asistente/);
    for (const resp of ['{"duracion":99999}', '{"calidad":4000}', '{"memoria":"extremo"}', '{"fps":2}', '{"referencias":["x"]}']) {
      f.responder = () => resp;
      const m = await (await pedir(e, ana, `${H}/parametros`, { peticion: "un faro", destino: "video" })).text();
      assert.match(m, /La propuesta no se puede aplicar/, resp);
      assert.equal(enlaces(m).length, 0, resp);
    }
  } finally { await limpiar(e, f); }
});

test("Prellenado validado en el DESTINO: valores fuera de rango o desconocidos se rechazan y el texto se escapa", async () => {
  const e = await entorno();
  try {
    const ana = await entrar(e, "ana", "guest");
    const img = await (await pedir(e, ana, "/crear-imagen?prompt=hola&pasos=999&estilo=Hack&aspecto=99:1&cfg=abc&calidad=Gigante")).text();
    assert.match(img, /<textarea id="prompt"[^>]*>hola<\/textarea>/);
    assert.match(img, /id="pasos"[^>]*value="25"/);
    assert.match(img, /id="cfg"[^>]*value="7"/);
    assert.match(img, /pasos propuestos están fuera de rango/);
    assert.match(img, /estilo propuesto no es válido/);
    assert.match(img, /relación de aspecto propuesta no es válida/i);
    assert.ok(!img.includes("Hack") && !img.includes("Gigante") && !img.includes("99:1"));
    const xss = await (await pedir(e, ana, `/crear-imagen?prompt=${encodeURIComponent("<script>alert(3)</script>")}`)).text();
    assert.ok(!xss.includes("<script>alert(3)"));
    assert.match(xss, /&lt;script&gt;alert\(3\)/);
    const largo = await (await pedir(e, ana, `/crear-imagen?prompt=${"a".repeat(4001)}`)).text();
    assert.match(largo, /supera los 4000 caracteres/);
    const sinQuery = await (await pedir(e, ana, "/crear-imagen")).text();
    assert.ok(!sinQuery.includes("prellenado con la sugerencia"));
    for (const q of ["duracion=99999&prompt=x", "calidad=4000&prompt=x", "estilo=Hack&prompt=x", "memoria=extremo&prompt=x"]) {
      const v = await (await pedir(e, ana, `/crear-video?${q}`)).text();
      assert.match(v, /No se prellenó el formulario/, q);
      assert.ok(!/99999|Hack|extremo/.test(v.replace(/max="\d+"/g, "")), q);
    }
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
  } finally { await limpiar(e); }
});

test("Sin Ollama (servidor apagado) o con un OpenAI-compatible apagado: «Asistente no disponible: …» (503), nunca una respuesta inventada", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest");
    await f.cerrar();
    const r = await pedir(e, ana, `${H}/mejorar`, { prompt: "un gato", destino: "imagen" });
    assert.equal(r.status, 503);
    const html = await r.text();
    assert.match(html, /Asistente no disponible: /);
    assert.equal(enlaces(html).length, 0);
    // Mismo puerto apagado pero tratado como OpenAI-compatible (no es el puerto de Ollama).
    AJUSTES_OLLAMA.puerto = "11434";
    await e.s.guardarAjustes({ llmModelo: "m" });
    const r2 = await pedir(e, ana, `${H}/parametros`, { peticion: "algo", destino: "imagen" });
    assert.equal(r2.status, 503);
    assert.match(await r2.text(), /Asistente no disponible: /);
  } finally { await limpiar(e); }
});

test("Servidor OpenAI-compatible falso: la misma pantalla funciona vía openAiCompatibleLocal y escapa el texto", async () => {
  const e = await entorno();
  const cuerpos: Record<string, any>[] = [];
  const srv = createServer((req, res) => {
    let t = ""; req.on("data", (d) => (t += d));
    req.on("end", () => {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") { res.statusCode = 404; res.end("no"); return; }
      cuerpos.push(JSON.parse(t));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Prompt mejorado " } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "<b>negrita</b>" }, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    await e.s.guardarAjustes({ llmUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, llmModelo: "modelo-x" });
    const ana = await entrar(e, "ana", "guest");
    const html = await (await pedir(e, ana, `${H}/mejorar`, { prompt: "un gato", destino: "imagen" })).text();
    assert.match(html, /Prompt mejorado &lt;b&gt;negrita&lt;\/b&gt;/);
    assert.ok(!html.includes("<b>negrita"));
    assert.equal(cuerpos[0].model, "modelo-x");
    assert.equal(cuerpos[0].stream, true);
  } finally { srv.closeAllConnections(); srv.close(); await limpiar(e); }
});

test("Cancelable y una petición por usuario: cerrar la página corta la llamada al modelo y libera al usuario", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest");
    f.responder = () => "colgar";
    const ctl = new AbortController();
    const primera = pedir(e, ana, `${H}/mejorar`, { prompt: "un gato", destino: "imagen" }, ctl.signal).catch(() => null);
    for (let i = 0; i < 100 && f.cuerpos.length < 1; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(f.cuerpos.length, 1, "la primera petición llegó al modelo");
    const segunda = await pedir(e, ana, `${H}/mejorar`, { prompt: "otro", destino: "imagen" });
    assert.equal(segunda.status, 303);
    assert.match(dec(segunda), /en curso/);
    assert.equal(f.cuerpos.length, 1, "la segunda no llegó al modelo");
    ctl.abort();
    await primera;
    for (let i = 0; i < 100 && f.cierres < 1; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(f.cierres >= 1, "el modelo vio la conexión cerrada (la generación se canceló)");
    f.responder = () => "Listo de nuevo";
    let estado = 303;
    for (let i = 0; i < 50 && estado === 303; i++) { estado = (await pedir(e, ana, `${H}/mejorar`, { prompt: "otra vez", destino: "imagen" })).status; if (estado === 303) await new Promise((r) => setTimeout(r, 20)); }
    assert.equal(estado, 200, "el usuario quedó libre tras cancelar");
  } finally { await limpiar(e, f); }
});

test("Acceso: sin sesión → /entrar; sin token CSRF no se llama al modelo; la lista de conversaciones enlaza la pantalla", async () => {
  const e = await entorno(); const f = await ollamaFalso();
  try {
    await apuntarA(e, f);
    const ana = await entrar(e, "ana", "guest");
    const anon = await pedir(e, null, H);
    assert.equal(anon.status, 303);
    assert.match(anon.headers.get("location") ?? "", /^\/entrar/);
    const sinCsrf = await fetch(`${e.base}${H}/mejorar`, { method: "POST", redirect: "manual", headers: { cookie: ana.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ prompt: "x", destino: "imagen" }) });
    assert.equal(sinCsrf.status, 303);
    assert.equal(f.cuerpos.length, 0);
    const lista = await (await pedir(e, ana, "/creacion-prompts")).text();
    assert.match(lista, new RegExp(`href="${H}">Herramientas del asistente`));
    const pag = await (await pedir(e, ana, H)).text();
    for (const t of ["Mejorar prompt", "Traducir prompt", "Explicar error", "Explicar informe de calidad", "Proponer parámetros"]) assert.ok(pag.includes(t), t);
    assert.equal((pag.match(/<h1>/g) ?? []).length, 1);
  } finally { await limpiar(e, f); }
});
