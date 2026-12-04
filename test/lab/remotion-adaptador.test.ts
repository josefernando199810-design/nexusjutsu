// Adaptador Remotion: detección, props validadas, argumentos sin shell, progreso, cancelación y tiempo máximo.
// SIMULADO: el lanzador de Remotion en las pruebas de renderizarConRemotion. REAL: el lanzador (procesos node), ffmpeg y ffprobe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import {
  argumentosEncodeFinal, argumentosRender, candidatosNavegador, detectarRemotion, lanzadorReal, leerProgreso, renderizarConRemotion,
  validarProps, CLAVES, propsTarjetaDesdePublicidad, propsTituloDesdeCreativa, type EstadoRemotion, type Lanzador,
} from "../../lib/lab/motion/remotion/index.ts";
import { construirCreativa, construirPublicidad } from "../../lib/lab/motion/herramientas/index.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const BASE = { ancho: 270, alto: 480, fps: 24, duracionSec: 1.5, fondoDesde: "#0B0B2B", fondoHasta: "#3A0CA3", colorTexto: "#FFFFFF", colorAcento: "#00F5D4" };
const TITULO = { ...BASE, palabras: ["Hola", "Mundo"], bpm: 120, palabrasPorPulso: 2 };
const TARJETA = { ...BASE, marca: "Aurora", producto: "Café", eslogan: "", oferta: "-30%", precio: "9,90 €", precioAnterior: "", cta: "Pídelo" };

/* ---------- detección ---------- */
const fs = (presentes: string[], extra: { version?: string; compositor?: boolean } = {}) => ({
  dir: "/r", env: {}, plataforma: "linux",
  existe: async (p: string) => presentes.includes(p),
  leerTexto: async () => JSON.stringify({ version: extra.version ?? "4.0.548" }),
  listar: async () => (extra.compositor === false ? ["cli"] : ["cli", "compositor-linux-x64-gnu"]),
});
const PKG = "/r/node_modules/remotion/package.json";
const CLI = "/r/node_modules/@remotion/cli/remotion-cli.js";

test("detección: cada carencia da un motivo claro y no marca disponible", async () => {
  assert.match((await detectarRemotion(fs([]))).motivo ?? "", /no está instalado/);
  const sinCli = await detectarRemotion(fs([PKG]));
  assert.equal(sinCli.disponible, false); assert.match(sinCli.motivo ?? "", /@remotion\/cli/); assert.equal(sinCli.version, "4.0.548");
  assert.match((await detectarRemotion(fs([PKG, CLI], { compositor: false }))).motivo ?? "", /compositor/);
  const sinNav = await detectarRemotion(fs([PKG, CLI]));
  assert.equal(sinNav.disponible, false); assert.match(sinNav.motivo ?? "", /Chrome, Chromium ni Edge/);
});

test("detección: con todo presente queda disponible y usa el primer navegador existente", async () => {
  const r = await detectarRemotion(fs([PKG, CLI, "/usr/bin/chromium"]));
  assert.equal(r.disponible, true); assert.equal(r.navegador, "/usr/bin/chromium"); assert.equal(r.motivo, null); assert.equal(r.version, "4.0.548");
});

test("navegadores candidatos por plataforma (variable de entorno primero)", () => {
  assert.equal(candidatosNavegador("linux", { NEXUSJUTSU_REMOTION_BROWSER: "/x/chrome" })[0], "/x/chrome");
  assert.ok(candidatosNavegador("linux", {}).includes("/opt/pw-browsers/chromium"));
  const w = candidatosNavegador("win32", { ProgramFiles: "C:\\Program Files" });
  assert.ok(w.some((c) => /chrome\.exe$/.test(c)) && w.some((c) => /msedge\.exe$/.test(c)));
  assert.ok(candidatosNavegador("darwin", {}).some((c) => /Google Chrome/.test(c)));
});

/* ---------- props ---------- */
test("props válidas pasan y los campos extra o ausentes se rechazan", () => {
  assert.deepEqual(validarProps("TituloTipografico", TITULO).problemas, []);
  assert.deepEqual(validarProps("TarjetaPublicitaria", TARJETA).problemas, []);
  assert.match(validarProps("TituloTipografico", { ...TITULO, rutaPeligrosa: "/etc/passwd" }).problemas.join(" "), /Campo no permitido: «rutaPeligrosa»/);
  const { palabras: _p, ...sinPalabras } = TITULO;
  assert.match(validarProps("TituloTipografico", sinPalabras).problemas.join(" "), /Falta el campo «palabras»/);
  assert.match(validarProps("Inventada", TITULO).problemas.join(" "), /no existe/);
  assert.match(validarProps("TituloTipografico", [1]).problemas.join(" "), /objeto/);
});

test("props: límites y formatos", () => {
  const mal = (o: Record<string, unknown>, re: RegExp) => assert.match(validarProps("TituloTipografico", { ...TITULO, ...o }).problemas.join(" "), re);
  mal({ ancho: 271 }, /par/);
  mal({ alto: 10 }, /entre 64 y 4096/);
  mal({ fps: 0 }, /fps|entero/);
  mal({ duracionSec: 1000 }, /duracionSec/);
  mal({ fondoDesde: "red" }, /#RRGGBB/);
  mal({ palabras: [] }, /entre 1 y 64/);
  mal({ palabras: ["ok", " "] }, /palabra 2/);
  mal({ palabras: Array.from({ length: 65 }, () => "x") }, /entre 1 y 64/);
  mal({ bpm: 5 }, /bpm/);
  assert.match(validarProps("TarjetaPublicitaria", { ...TARJETA, marca: "" }).problemas.join(" "), /marca/);
  assert.match(validarProps("TarjetaPublicitaria", { ...TARJETA, cta: "a\u0001b" }).problemas.join(" "), /control/);
});

test("el contrato de props coincide con remotion/src/tipos.ts", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "..", "remotion", "src", "tipos.ts"), "utf8");
  const claves = (nombre: string) => [...(new RegExp(`${nombre}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]);
  const base = claves("PROPS_BASE_CLAVES");
  assert.deepEqual([...CLAVES.TituloTipografico].sort(), [...base, ...["palabras", "bpm", "palabrasPorPulso"]].sort());
  assert.deepEqual([...CLAVES.TarjetaPublicitaria].sort(), [...base, ...["marca", "producto", "eslogan", "oferta", "precio", "precioAnterior", "cta"]].sort());
  const t = src.match(/PROPS_TITULO_CLAVES = \[\.\.\.PROPS_BASE_CLAVES, ([^\]]*)\]/)?.[1] ?? "";
  assert.deepEqual([...t.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(), ["bpm", "palabras", "palabrasPorPulso"]);
  const k = src.match(/PROPS_TARJETA_CLAVES = \[\.\.\.PROPS_BASE_CLAVES, ([^\]]*)\]/)?.[1] ?? "";
  assert.deepEqual([...k.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort(), ["cta", "eslogan", "marca", "oferta", "precio", "precioAnterior", "producto"]);
});

test("props desde los planes reales de Motion (mismo formato, fps, duración y paleta)", () => {
  const e = { frase: "Mueve el ritmo ahora", formato: "1:1" as const, fps: 12, duracionSec: 2, preset: "pulso" as const };
  const pc = construirCreativa(e, { preview: true });
  const p = propsTituloDesdeCreativa(e, pc);
  assert.equal(p.ancho, pc.size.width); assert.equal(p.alto, pc.size.height); assert.equal(p.fps, 12); assert.equal(p.duracionSec, 2);
  assert.deepEqual(p.palabras, ["Mueve", "el", "ritmo", "ahora"]); assert.equal(p.bpm, 120); assert.equal(p.fondoDesde, "#0B0B2B");
  assert.deepEqual(validarProps("TituloTipografico", p).problemas, []);
  assert.throws(() => propsTituloDesdeCreativa({ ...e, frase: "  " }, pc), /al menos una palabra/);
  const ep = { marca: "Aurora", producto: "Café", oferta: "-30%", precio: 9.9, precioAnterior: 14, cta: "Pídelo", fps: 12, duracionesSec: [1, 1, 1] as [number, number, number] };
  const pp = construirPublicidad(ep, "1:1", { preview: true });
  const t = propsTarjetaDesdePublicidad(ep, pp);
  assert.equal(t.precio, "9,90 €"); assert.equal(t.precioAnterior, "14 €"); assert.equal(t.duracionSec, 3); assert.equal(t.fondoDesde, "#6A040F");
  assert.deepEqual(validarProps("TarjetaPublicitaria", t).problemas, []);
});

/* ---------- argumentos ---------- */
test("argumentos de render: array fijo, rutas raras en un solo argumento, ProRes HQ, sin shell", () => {
  const raro = "/tmp/a b;$(touch x)`id`/salida.mov";
  const a = argumentosRender({ cli: "/r/cli.js", composicion: "TituloTipografico", salida: raro, propsJson: "/tmp/p q.json", navegador: "/usr/bin/chromium" });
  assert.deepEqual(a.slice(0, 5), ["/r/cli.js", "render", "src/index.ts", "TituloTipografico", raro]);
  assert.ok(a.includes("--props=/tmp/p q.json") && a.includes("--browser-executable=/usr/bin/chromium") && a.includes("--codec=prores") && a.includes("--prores-profile=hq"));
  assert.equal(a.filter((x) => x.includes("touch")).length, 1);
  assert.ok(a.every((x) => typeof x === "string"));
});

test("encode final: libx264 CRF 16, yuv420p, AAC y rutas con prefijo file:", () => {
  const a = argumentosEncodeFinal("/t/i.mov", "/t/o.mp4", 24, 1.5);
  assert.ok(a.includes("file:/t/i.mov") && a.includes("file:/t/o.mp4"));
  assert.equal(a[a.indexOf("-crf") + 1], "16"); assert.equal(a[a.indexOf("-pix_fmt") + 1], "yuv420p"); assert.equal(a[a.indexOf("-c:v") + 1], "libx264");
  assert.equal(a[a.indexOf("-t") + 1], "1.500");
});

test("progreso: lee «Rendered» y «Encoded» de la salida", () => {
  assert.equal(leerProgreso("nada"), null);
  assert.equal(leerProgreso("Rendered 18/36, time remaining: 1s"), 0.45);
  assert.ok(Math.abs((leerProgreso("Rendered 36/36\rEncoded 18/36") ?? 0) - 0.95) < 1e-9);
  assert.equal(leerProgreso("Encoded 36/36"), 1);
});

/* ---------- lanzador real (procesos node) ---------- */
test("lanzador real: sin shell (los metacaracteres llegan literales como argumento)", async () => {
  const peligro = "$(echo hackeado);`id`|&";
  let texto = "";
  const r = await lanzadorReal(process.execPath, ["-e", "process.stdout.write(process.argv[1])", peligro], { cwd: tmpdir(), tiempoMaxMs: 30_000, alTexto: (t) => { texto += t; } });
  assert.equal(r.code, 0); assert.equal(texto, peligro);
});

test("lanzador real: la señal cancela el proceso", async () => {
  const c = new AbortController();
  let listo = false;
  const p = lanzadorReal(process.execPath, ["-e", "console.log('listo'); setInterval(()=>{},1000)"], { cwd: tmpdir(), senal: c.signal, tiempoMaxMs: 60_000, alTexto: (t) => { if (t.includes("listo")) listo = true; } });
  await esperarCondicion("el proceso arrancó", async () => listo);
  c.abort();
  const r = await p;
  assert.equal(r.cancelado, true); assert.equal(r.tiempoAgotado, false);
});

test("lanzador real: una señal ya cancelada ni siquiera lanza el proceso", async () => {
  const c = new AbortController(); c.abort();
  const r = await lanzadorReal("/no/existe", [], { cwd: tmpdir(), senal: c.signal, tiempoMaxMs: 1000, alTexto: () => {} });
  assert.equal(r.cancelado, true);
});

test("lanzador real: el tiempo máximo detiene el proceso", async () => {
  const r = await lanzadorReal(process.execPath, ["-e", "setInterval(()=>{},1000)"], { cwd: tmpdir(), tiempoMaxMs: 300, alTexto: () => {} });
  assert.equal(r.tiempoAgotado, true); assert.equal(r.cancelado, false);
});

test("lanzador real: un ejecutable inexistente devuelve fallo sin lanzar excepción", async () => {
  const r = await lanzadorReal("/no/existe/nada", [], { cwd: tmpdir(), tiempoMaxMs: 5000, alTexto: () => {} });
  assert.equal(r.code, null); assert.match(r.salida, /ENOENT/);
});

/* ---------- renderizarConRemotion con lanzador simulado ---------- */
const ESTADO: EstadoRemotion = { disponible: true, version: "4.0.548", motivo: null, dir: tmpdir(), cli: "/r/cli.js", navegador: "/usr/bin/chromium" };

/** SIMULACIÓN de Remotion: escribe un intermedio ProRes real con ffmpeg a partir de las props del archivo JSON. */
const lanzadorSimulado = (progresos: string[] = []): Lanzador => async (_cmd, args, o) => {
  const props = JSON.parse(await readFile(args.find((a) => a.startsWith("--props="))!.slice(8), "utf8")) as typeof TITULO;
  const salida = args[4];
  for (const t of progresos) o.alTexto(t);
  const r = await nodeExec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=0x336699:s=${props.ancho}x${props.alto}:r=${props.fps}:d=${props.duracionSec}`, "-c:v", "prores_ks", "-profile:v", "3", salida]);
  return { code: r.code, salida: r.stderr, cancelado: false, tiempoAgotado: false };
};

test("render con lanzador simulado: valida props, escribe el JSON, encodea con ffmpeg real y verifica", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-"));
  try {
    const vistos: number[] = [];
    const r = await renderizarConRemotion({ composicion: "TituloTipografico", props: TITULO, workDir: dir, exec: nodeExec, estado: ESTADO, lanzar: lanzadorSimulado(["Rendered 18/36\n", "Encoded 36/36\n"]), alProgreso: (f) => vistos.push(f) });
    assert.deepEqual(r.problemas, []); assert.equal(r.info.width, 270); assert.equal(r.info.height, 480); assert.equal(r.info.hasAudio, true); assert.equal(r.motor, "remotion+ffmpeg");
    assert.deepEqual(vistos, [0.45, 1]);
    assert.deepEqual(JSON.parse(await readFile(join(dir, "props-remotion.json"), "utf8")), TITULO);
    assert.ok((await stat(r.output)).size > 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render: props inválidas, Remotion no disponible, fallo, tiempo agotado y cancelación", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-"));
  try {
    const base = { composicion: "TituloTipografico" as const, workDir: dir, exec: nodeExec, estado: ESTADO };
    await assert.rejects(renderizarConRemotion({ ...base, props: { ...TITULO, ancho: 3 }, lanzar: async () => { throw new Error("no debe lanzarse"); } }), /props de TituloTipografico no son válidas/);
    await assert.rejects(renderizarConRemotion({ ...base, props: TITULO, estado: { ...ESTADO, disponible: false, motivo: "falta X" } }), /Remotion no está disponible: falta X/);
    await assert.rejects(renderizarConRemotion({ ...base, props: TITULO, lanzar: async () => ({ code: 1, salida: "boom\nError: sin navegador", cancelado: false, tiempoAgotado: false }) }), /Remotion falló \(código 1\).*sin navegador/);
    await assert.rejects(renderizarConRemotion({ ...base, props: TITULO, lanzar: async () => ({ code: null, salida: "", cancelado: false, tiempoAgotado: true }) }), /tiempo máximo/);
    await assert.rejects(renderizarConRemotion({ ...base, props: TITULO, lanzar: async () => ({ code: null, salida: "", cancelado: true, tiempoAgotado: false }) }), /cancelado/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render: la señal de cancelación llega al lanzador y se respeta", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-"));
  try {
    const c = new AbortController();
    let recibida = false;
    const lanzar: Lanzador = (_cmd, _args, o) => new Promise((res) => { recibida = o.senal === c.signal; o.senal?.addEventListener("abort", () => res({ code: null, salida: "", cancelado: true, tiempoAgotado: false })); });
    const p = renderizarConRemotion({ composicion: "TituloTipografico", props: TITULO, workDir: dir, exec: nodeExec, estado: ESTADO, senal: c.signal, lanzar });
    await esperarCondicion("el lanzador recibió la señal", async () => recibida);
    c.abort();
    await assert.rejects(p, /cancelado/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
