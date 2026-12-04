// Pruebas de formatos y análisis local de adjuntos del asistente. REAL: ffmpeg/ffprobe/pdftotext del sistema, archivos generados
// (vídeo y audio lavfi, PDF escrito a mano, DOCX/XLSX/ZIP construidos aquí). FALSO: el Ollama (servidor local que imita /api/tags,
// /api/show y /api/chat) y el transcriptor (whisper-cli simulado por un ejecutor inyectado). Sin Ollama de visión → «no-disponible».
import { esperarCondicion } from "./ayudantes/esperar.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { detectarAdjunto } from "../../lib/lab/asistente/formatos.ts";
import { leerEntradaZip, listarZip } from "../../lib/lab/asistente/analisis/zip.ts";
import { crearAnalizador } from "../../lib/lab/asistente/analisis/index.ts";
import { crearHerramientas, ejecutarReal, type EjecutarCmd } from "../../lib/lab/asistente/analisis/herramientas.ts";
import { crearVision } from "../../lib/lab/asistente/analisis/vision.ts";
import { crearPesadoConArbitro } from "../../lib/lab/asistente/analisis/arbitro.ts";
import { Arbitro } from "../../lib/lab/recursos/arbitro.ts";
import { audioSeno, docx, ollamaFalso, pdf, png, videoDosEscenas, xlsx, zip } from "./asistente-ayudas.ts";

const T = (s: string) => new TextEncoder().encode(s);
const ejecutable = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff, 0, 0]);

test("formatos: firma real y extensión coherentes; .png con contenido de .exe → rechazado", () => {
  const ok = detectarAdjunto("foto.png", png(4, 4));
  assert.ok(ok.ok && ok.formato.tipo === "imagen" && ok.formato.formato === "png");
  for (const [nombre, datos, parte] of [["foto.png", ejecutable, /ejecutable/i], ["foto.png", T("hola, esto es texto"), /no admitido/], ["foto.jpg", png(2, 2), /no coincide/], ["a.txt", new Uint8Array([104, 0, 105, 0, 1, 2, 3]), /nulos/], ["x.json", T("{no es json"), /JSON/], ["vacio.txt", new Uint8Array(0), /vac/], ["a.bin", T("hola hola hola"), /no admitido/]] as const) {
    const r = detectarAdjunto(nombre, datos);
    assert.ok(!r.ok && parte.test(r.motivo), `${nombre}: ${JSON.stringify(r)}`);
  }
});

test("formatos: texto, código, JSON, workflow de ComfyUI, PDF, Word, Excel, ZIP, audio y vídeo", () => {
  const tipo = (n: string, d: Uint8Array) => { const r = detectarAdjunto(n, d); assert.ok(r.ok, `${n}: ${!r.ok ? r.motivo : ""}`); return r.formato.tipo; };
  assert.equal(tipo("notas.txt", T("hola ñandú")), "texto");
  assert.equal(tipo("app.py", T("print(1)")), "codigo");
  assert.equal(tipo("d.json", T('{"a":1}')), "json");
  assert.equal(tipo("w.json", T(JSON.stringify({ "3": { class_type: "KSampler", inputs: { seed: 1 } } }))), "workflow");
  assert.equal(tipo("d.pdf", pdf("hola")), "pdf");
  assert.equal(tipo("d.docx", docx(["x"])), "word");
  assert.equal(tipo("d.xlsx", xlsx("H", [["a"]])), "excel");
  assert.equal(tipo("d.zip", zip([{ nombre: "a.txt", datos: T("x") }])), "zip");
  assert.equal(tipo("v.mp4", videoDosEscenas()), "video");
  assert.equal(tipo("s.wav", audioSeno()), "audio");
  // .docx que en realidad es un ZIP cualquiera → rechazado; .doc antiguo (OLE) → word con formato doc.
  assert.ok(!detectarAdjunto("falso.docx", zip([{ nombre: "a.txt", datos: T("x") }])).ok);
  const ole = new Uint8Array(64); ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const doc = detectarAdjunto("viejo.doc", ole); assert.ok(doc.ok && doc.formato.tipo === "word" && doc.formato.formato === "doc");
});

test("formatos: ZIP con entrada «../evil» rechazado; bomba de compresión (declarada y real) rechazada", () => {
  const evil = detectarAdjunto("malo.zip", zip([{ nombre: "../evil", datos: T("x") }]));
  assert.ok(!evil.ok && /ruta peligrosa/.test(evil.motivo));
  const abs = detectarAdjunto("malo2.zip", zip([{ nombre: "/etc/passwd", datos: T("x") }]));
  assert.ok(!abs.ok);
  // Bomba REAL: 120 MB de ceros comprimidos (unos cientos de KB) con tamaño descomprimido declarado de 120 MB.
  const ceros = new Uint8Array(120 * 1024 * 1024);
  const bomba = zip([{ nombre: "bomba.txt", datos: ceros }]);
  assert.ok(bomba.length < 1_000_000, `la bomba comprimida pesa ${bomba.length}`);
  const r = detectarAdjunto("bomba.zip", bomba);
  assert.ok(!r.ok && /bomba/i.test(r.motivo), JSON.stringify(r));
  // Cabecera MENTIROSA: declara 10 B pero descomprime 5 MB → la lectura en memoria se corta en el límite (no hay bomba en RAM).
  const mentira = zip([{ nombre: "notas.txt", datos: new Uint8Array(5 * 1024 * 1024), declarado: 10 }]);
  const l = listarZip(mentira); assert.ok(l.ok);
  const lec = leerEntradaZip(mentira, l.entradas[0], 16 * 1024);
  assert.ok(!lec.ok && /límite|bomba/.test(lec.motivo));
  // Entrada cifrada y método no admitido
  assert.ok(!leerEntradaZip(zip([{ nombre: "a.txt", datos: T("x"), metodo: 0 }]), { ...l.entradas[0], cifrado: true }, 100).ok);
});

// ---- Análisis ---------------------------------------------------------------------------------------------------------------
async function carpeta() { return mkdtemp(join(tmpdir(), "nx-an-")); }
async function guardar(dir: string, nombre: string, datos: Uint8Array) {
  const f = detectarAdjunto(nombre, datos); assert.ok(f.ok, nombre);
  const ruta = join(dir, nombre); await writeFile(ruta, datos);
  return { ruta, nombre, formato: f.formato, bytes: datos.length };
}
const sinVision = async () => null;

test("imagen sin modelo de visión: «no-disponible», dimensiones reales y NINGUNA descripción inventada", async () => {
  const dir = await carpeta();
  try {
    const a = crearAnalizador({ vision: sinVision });
    const r = await a.analizar(await guardar(dir, "roja.png", png(32, 16)));
    assert.equal(r.estado, "no-disponible");
    assert.match(r.resumen, /32×16/);
    assert.doesNotMatch(r.resumen, /Descripción/);
    assert.match(r.motivo ?? "", /visión/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("imagen con Ollama FALSO con visión: describe con el modelo con capacidad «vision», keep_alive 0, y no usa el de solo texto", async () => {
  const dir = await carpeta(); const f = await ollamaFalso();
  try {
    const v = crearVision({ baseUrl: f.url, modeloPreferido: "texto-falso" });
    const r = await crearAnalizador({ vision: async () => v }).analizar(await guardar(dir, "roja.png", png(32, 16)));
    assert.equal(r.estado, "listo");
    assert.match(r.resumen, /figura roja sobre fondo azul/);
    assert.match(r.resumen, /llava-falso/);
    assert.equal(f.llamadas.chatNativo, 1);
    assert.equal(f.cuerposVision[0].model, "llava-falso:latest");
    assert.equal(f.cuerposVision[0].keep_alive, 0);
    assert.equal(f.cuerposVision[0].messages[0].images?.length, 1);
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("imagen: Ollama sin ningún modelo con visión → «no-disponible» con motivo y sin llamar a /api/chat", async () => {
  const dir = await carpeta(); const f = await ollamaFalso({ modelos: [{ name: "solo-texto:latest", vision: false }] });
  try {
    const r = await crearAnalizador({ vision: async () => crearVision({ baseUrl: f.url }) }).analizar(await guardar(dir, "a.png", png(8, 8)));
    assert.equal(r.estado, "no-disponible"); assert.match(r.motivo ?? "", /capacidad de visión/); assert.equal(f.llamadas.chatNativo, 0);
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("la visión rechaza hosts que no son locales (nada sale del equipo)", () => {
  assert.throws(() => crearVision({ baseUrl: "http://ejemplo.com:11434" }), /locales/);
});

test("vídeo REAL (ffprobe + ffmpeg): datos técnicos, escenas y fotogramas; sin visión → «no-disponible» con los datos; con visión → descripción", async () => {
  const dir = await carpeta(); const f = await ollamaFalso({ descripcion: "Un fondo rojo que pasa a azul." });
  try {
    const e = await guardar(dir, "dos.mp4", videoDosEscenas());
    const sin = await crearAnalizador({ vision: sinVision }).analizar(e);
    assert.equal(sin.estado, "no-disponible");
    assert.match(sin.resumen, /duración 2\.0\d s/); assert.match(sin.resumen, /160×120/); assert.match(sin.resumen, /10 fps/); assert.match(sin.resumen, /sin pista de audio/);
    assert.match(sin.resumen, /Cambios de escena detectados por ffmpeg a los 1(\.0+)? s/);
    assert.doesNotMatch(sin.resumen, /Descripción/);
    const con = await crearAnalizador({ vision: async () => crearVision({ baseUrl: f.url }) }).analizar(e);
    assert.equal(con.estado, "listo"); assert.match(con.resumen, /rojo que pasa a azul/);
    assert.ok((f.cuerposVision[0].messages[0].images?.length ?? 0) >= 2, "al menos primer fotograma + escena");
    assert.match(f.cuerposVision[0].messages[0].content, /segundos: 0, 1/);
    // con audio
    const ca = await crearAnalizador({ vision: sinVision }).analizar(await guardar(dir, "audio.mp4", videoDosEscenas(true)));
    assert.match(ca.resumen, /audio: (aac|mp3)/i);
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("audio REAL: ffprobe siempre; sin transcriptor → «no-disponible» con qué instalar; con transcriptor simulado → transcripción", async () => {
  const dir = await carpeta();
  try {
    const e = await guardar(dir, "seno.wav", audioSeno());
    const sin = await crearAnalizador({ vision: sinVision, herramientas: crearHerramientas({ env: {}, ejecutar: async (c, a, o) => (c === "whisper-cli" || c === "whisper" ? { code: null, stdout: Buffer.alloc(0), stderr: "", agotado: false } : ejecutarReal(c, a, o)) }) }).analizar(e);
    assert.equal(sin.estado, "no-disponible"); assert.match(sin.resumen, /duración 1\.5\d s/); assert.match(sin.motivo ?? "", /whisper/);
    let usado = "";
    const falsoWhisper: EjecutarCmd = async (c, a, o) => {
      if (c === "whisper-cli") { if (a[0] === "-h") return { code: 0, stdout: Buffer.from("usage: whisper-cli"), stderr: "", agotado: false }; usado = a.join(" "); return { code: 0, stdout: Buffer.from(" Hola mundo desde el audio.\n"), stderr: "", agotado: false }; }
      return c === "whisper" ? { code: null, stdout: Buffer.alloc(0), stderr: "", agotado: false } : ejecutarReal(c, a, o);
    };
    const con = await crearAnalizador({ vision: sinVision, herramientas: crearHerramientas({ env: { NEXUS_WHISPER_MODELO: "/m/ggml-base.bin" }, ejecutar: falsoWhisper }) }).analizar(e);
    assert.equal(con.estado, "listo"); assert.match(con.resumen, /Hola mundo desde el audio/); assert.match(usado, /-m \/m\/ggml-base\.bin/);
    // whisper-cli sin modelo configurado → no disponible con el motivo
    const sinModelo = await crearAnalizador({ vision: sinVision, herramientas: crearHerramientas({ env: {}, ejecutar: falsoWhisper }) }).analizar(e);
    assert.equal(sinModelo.estado, "no-disponible"); assert.match(sinModelo.motivo ?? "", /NEXUS_WHISPER_MODELO/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("PDF REAL con pdftotext; sin pdftotext → «no-disponible»; Word/Excel leídos del ZIP en memoria; .doc/.xls antiguos → «no-disponible»", async () => {
  const dir = await carpeta();
  try {
    const a = crearAnalizador({ vision: sinVision });
    const p = await a.analizar(await guardar(dir, "informe.pdf", pdf("Presupuesto del faro azul")));
    assert.equal(p.estado, "listo"); assert.match(p.resumen, /Presupuesto del faro azul/);
    const sinPdf = crearAnalizador({ vision: sinVision, herramientas: crearHerramientas({ ejecutar: async (c, ar, o) => (c === "pdftotext" ? { code: null, stdout: Buffer.alloc(0), stderr: "", agotado: false } : ejecutarReal(c, ar, o)) }) });
    const np = await sinPdf.analizar(await guardar(dir, "informe2.pdf", pdf("x")));
    assert.equal(np.estado, "no-disponible"); assert.match(np.motivo ?? "", /poppler/);
    const w = await a.analizar(await guardar(dir, "carta.docx", docx(["Hola &amp; adiós", "Segundo párrafo"])));
    assert.equal(w.estado, "listo"); assert.match(w.resumen, /Hola & adiós\nSegundo párrafo/);
    const x = await a.analizar(await guardar(dir, "datos.xlsx", xlsx("Ventas", [["Producto", "Cantidad"], ["Lámpara", "3"]])));
    assert.equal(x.estado, "listo"); assert.match(x.resumen, /Hoja «Ventas»/); assert.match(x.resumen, /Lámpara\t3/);
    const ole = new Uint8Array(64); ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const d = await a.analizar(await guardar(dir, "viejo.doc", ole));
    assert.equal(d.estado, "no-disponible"); assert.match(d.motivo ?? "", /\.docx/);
    // DOCX con parte comprimida mucho mayor que el límite de lectura: se rechaza sin agotar la memoria
    const grande = zip([{ nombre: "[Content_Types].xml", datos: T("<x/>") }, { nombre: "word/document.xml", datos: new Uint8Array(20 * 1024 * 1024), declarado: 5 }]);
    const g = await a.analizar(await guardar(dir, "grande.docx", grande));
    assert.equal(g.estado, "error");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("texto/código/JSON con límite; workflow de ComfyUI reutiliza el validador y detecta modelos y nodos faltantes", async () => {
  const dir = await carpeta();
  try {
    const a = crearAnalizador({ vision: sinVision });
    const t = await a.analizar(await guardar(dir, "largo.txt", T("línea\n".repeat(20000))));
    assert.equal(t.estado, "listo"); assert.ok(t.resumen.length < 13000); assert.match(t.resumen, /recortado/);
    const wf = { "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "modelo_que_falta.safetensors" } }, "2": { class_type: "LoraLoader", inputs: { lora_name: "lora_x.safetensors", model: ["1", 0], clip: ["1", 1] } }, "3": { class_type: "NodoRaro", inputs: {} } };
    const entrada = await guardar(dir, "flujo.json", T(JSON.stringify(wf)));
    assert.equal(entrada.formato.tipo, "workflow");
    const parcial = await a.analizar(entrada);
    assert.equal(parcial.estado, "no-disponible"); assert.match(parcial.resumen, /modelo_que_falta\.safetensors/); assert.match(parcial.resumen, /lora_x/);
    const esquema = { CheckpointLoaderSimple: { input: { required: { ckpt_name: [["otro.safetensors"]] } }, output: ["MODEL", "CLIP", "VAE"] }, LoraLoader: { input: { required: { lora_name: [["lora_x.safetensors"]], model: ["MODEL"], clip: ["CLIP"] } }, output: ["MODEL", "CLIP"] } };
    const completo = await crearAnalizador({ vision: sinVision, esquema: () => esquema as never, modelosInstalados: async () => new Set(["otro.safetensors"]) }).analizar(entrada);
    assert.equal(completo.estado, "listo");
    assert.match(completo.resumen, /NODOS FALTANTES.*NodoRaro/); assert.match(completo.resumen, /no constan en el inventario local: modelo_que_falta\.safetensors; lora_x\.safetensors/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("ZIP: lista entradas en memoria, avisa de ejecutables, lee solo textos pequeños y no escribe nada a disco", async () => {
  const dir = await carpeta();
  try {
    const z = zip([{ nombre: "leeme.txt", datos: T("Hola desde el zip") }, { nombre: "instalar.exe", datos: T("MZ no se ejecuta") }, { nombre: "grande.txt", datos: new Uint8Array(40000).fill(65) }, { nombre: "img/a.bin", datos: new Uint8Array([0, 1, 2]) }]);
    const entrada = await guardar(dir, "paquete.zip", z);
    const r = await crearAnalizador({ vision: sinVision }).analizar(entrada);
    assert.equal(r.estado, "listo");
    assert.match(r.resumen, /ZIP con 4 entrada\(s\)/); assert.match(r.resumen, /leeme\.txt \(17 B/); assert.match(r.resumen, /AVISO: contiene 1 archivo\(s\) ejecutable/); assert.match(r.resumen, /Hola desde el zip/);
    assert.doesNotMatch(r.resumen, /AAAAAAAAAA/);
    const { readdir } = await import("node:fs/promises");
    assert.deepEqual((await readdir(dir)).sort(), ["paquete.zip"], "no se extrajo nada junto al archivo");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("árbitro: con una generación activa el análisis ESPERA (no carga el modelo, no interrumpe) y al liberarse continúa; si la espera se agota, se pospone", async () => {
  const dir = await carpeta(); const f = await ollamaFalso();
  try {
    const arb = new Arbitro({ ahora: Date.now });
    const generacion = await arb.adquirir({ clase: "pesado", motor: "comfyui" });
    const mensajes: string[] = [];
    const a = crearAnalizador({ vision: async () => crearVision({ baseUrl: f.url }), pesado: crearPesadoConArbitro({ arbitro: () => arb, esperaMaxMs: 60_000 }) });
    const e = await guardar(dir, "a.png", png(8, 8));
    const prom = a.analizar(e, (_p, m) => { if (m) mensajes.push(m); });
    // Espera por condición (no por tiempo fijo): bajo carga el aviso puede tardar más de 300 ms.
    await esperarCondicion("aviso «En espera» del análisis", async () => mensajes.some((m) => /En espera.*GPU/.test(m)));
    assert.equal(f.llamadas.chatNativo, 0, "no se carga el modelo mientras hay una generación");
    assert.equal(generacion.liberada, false, "la generación sigue viva");
    generacion.liberar();
    const r = await prom;
    assert.equal(r.estado, "listo"); assert.equal(f.llamadas.chatNativo, 1);
    assert.equal(arb.estado().pesadosActivos, 0, "la concesión del análisis se liberó");
    // Espera agotada → pospuesto («no-disponible»), el árbitro queda limpio y no se llamó al modelo
    const g2 = await arb.adquirir({ clase: "pesado", motor: "comfyui" });
    const pospuesto = await crearAnalizador({ vision: async () => crearVision({ baseUrl: f.url }), pesado: crearPesadoConArbitro({ arbitro: () => arb, esperaMaxMs: 150 }) }).analizar(e);
    assert.equal(pospuesto.estado, "no-disponible"); assert.match(pospuesto.motivo ?? "", /pospuso/); assert.equal(f.llamadas.chatNativo, 1);
    g2.liberar();
    assert.equal(arb.estado().enCola, 0);
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});
