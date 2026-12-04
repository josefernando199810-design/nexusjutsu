// Pruebas del sistema de pruebas locales del PC. Salidas de nvidia-smi / PowerShell de EJEMPLO (inyectadas): simulado.
// La prueba de la fase «entorno» y del CLI usa este contenedor Linux real (sin GPU): GPU = bloqueado, nunca fallo ni correcto.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  analizarModulosRam, analizarNodeTest, analizarNvidia, analizarVersionFfmpeg, carpetaSalidaPorDefecto, codigoSalida, compararInformes, construirInforme,
  elegirPerfil, informeMarkdown, ocultarRutas, parsearArgumentos, proponerCalibracion, recortarEvidencia, validarSalida, veredicto, FASES, esInformePC,
} from "../../lib/lab/pruebas-pc/nucleo.ts";
import type { Comprobacion } from "../../lib/lab/pruebas-pc/nucleo.ts";
import { ejecutarFases, faseBenchmark, faseComando, faseEntorno, faseGpu, faseMotores, NODOS_COMFY_PRUEBA } from "../../lib/lab/pruebas-pc/fases.ts";
import type { ContextoPC, EjecutarCmd, FetchPC, ResultadoCmd } from "../../lib/lab/pruebas-pc/fases.ts";

const REPO = resolve(import.meta.dirname, "..", "..");
const SMI_CSV = "NVIDIA GeForce RTX 5070 Ti, 16303, 1200, 15103, 41, 3, 572.83, 12.0\n";
const SMI_PLANO = "| NVIDIA-SMI 572.83   Driver Version: 572.83   CUDA Version: 12.8 |\n";
const ok = (stdout: string): ResultadoCmd => ({ codigo: 0, stdout, stderr: "", noEncontrado: false, agotado: false });
const noHay: ResultadoCmd = { codigo: null, stdout: "", stderr: "ENOENT", noEncontrado: true, agotado: false };
const c = (id: string, estado: Comprobacion["estado"], fase: Comprobacion["fase"] = "entorno"): Comprobacion => ({ id, fase, titulo: id, estado, motivo: "m", evidencia: "" });

function ctx(o: { ejecutar?: EjecutarCmd; fetch?: FetchPC; ramGb?: number; plataforma?: string; fases?: string[]; release?: string } = {}): ContextoPC {
  const ram = (o.ramGb ?? 32) * 1024 * 1048576 * 0.97;
  const args = parsearArgumentos(o.fases ? ["--fases", o.fases.join(",")] : []);
  return {
    args, ejecutar: o.ejecutar ?? (async () => noHay), fetch: o.fetch ?? (async () => { throw new Error("fetch failed"); }),
    os: { release: o.release ?? "10.0.26100", arch: "x64", totalmem: () => ram, freemem: () => ram / 2, cpus: () => [{ model: "cpu" }] },
    plataforma: o.plataforma ?? "win32", versionNode: "v22.23.5", repo: REPO, salida: "/x", home: "C:\\Users\\persona", perfil: null, muestraInicial: null,
    escribir: async (n) => n, espacioLibreMb: async () => 100_000, esperar: async () => {},
  };
}
const smiOk: EjecutarCmd = async (cmd, args) => {
  if (cmd === "nvidia-smi") return ok(args.length ? SMI_CSV : SMI_PLANO);
  if (cmd === "ffmpeg") return ok("ffmpeg version 7.1-full_build Copyright\n");
  if (cmd === "ffprobe") return ok("ffprobe version 7.1-full_build Copyright\n");
  if (cmd === "powershell") return ok('[{"Capacity":17179869184,"Speed":6000},{"Capacity":17179869184,"Speed":6000}]');
  return noHay;
};

test("[simulado] nvidia-smi de ejemplo: modelo, VRAM, driver y CUDA", () => {
  const n = analizarNvidia(SMI_CSV, SMI_PLANO);
  assert.equal(n.gpus[0].name, "NVIDIA GeForce RTX 5070 Ti");
  assert.equal(n.gpus[0].vramTotalMB, 16303);
  assert.equal(n.gpus[0].driverVersion, "572.83");
  assert.equal(n.cudaVersion, "12.8");
  assert.deepEqual(analizarNvidia("", "basura").gpus, []);
  assert.equal(analizarNvidia(SMI_CSV, null).cudaVersion, null);
});

test("[simulado] PowerShell: módulos de RAM (lista, objeto único y basura)", () => {
  assert.deepEqual(analizarModulosRam('[{"Capacity":17179869184,"Speed":6000},{"Capacity":17179869184,"Speed":null}]'), [{ capacidadGb: 16, velocidadMhz: 6000 }, { capacidadGb: 16, velocidadMhz: null }]);
  assert.equal(analizarModulosRam('{"Capacity":34359738368,"Speed":5600}')?.[0].capacidadGb, 32);
  assert.equal(analizarModulosRam("no es json"), null);
  assert.equal(analizarModulosRam('[{"Capacity":"x"}]'), null);
  assert.equal(analizarModulosRam("[]"), null);
});

test("[simulado] ffmpeg y node --test: análisis de salidas", () => {
  assert.equal(analizarVersionFfmpeg("ffmpeg version 7.1-full_build Copyright (c)"), "7.1-full_build");
  assert.equal(analizarVersionFfmpeg("otra cosa"), null);
  assert.deepEqual(analizarNodeTest("ℹ tests 1007\nℹ pass 1005\nℹ fail 2\nℹ skipped 0\nℹ todo 0\n"), { pruebas: 1007, ok: 1005, fallos: 2, omitidas: 0 });
  assert.deepEqual(analizarNodeTest("# tests 3\n# pass 3\n# fail 0\n# skipped 1\n# todo 0"), { pruebas: 3, ok: 3, fallos: 0, omitidas: 1 });
  assert.equal(analizarNodeTest("sin resumen"), null);
});

test("el perfil se elige 32 o 64 GB con la tabla ESTIMADA de recursos y se marca así", () => {
  const p32 = elegirPerfil({ ramUtilizableMb: 31.1 * 1024, vramTotalMb: 16303 });
  assert.equal(p32.clase, "32"); assert.equal(p32.perfilOrientativo, "equilibrado"); assert.equal(p32.estimado, true);
  const p64 = elegirPerfil({ ramUtilizableMb: 63.2 * 1024, vramTotalMb: 16303 });
  assert.equal(p64.clase, "64"); assert.equal(p64.perfilOrientativo, "maxima-calidad-segura");
  const sinGpu = elegirPerfil({ ramUtilizableMb: 31.1 * 1024, vramTotalMb: null });
  assert.equal(sinGpu.clase, "32"); assert.equal(sinGpu.perfilOrientativo, null);
  assert.equal(elegirPerfil({ ramUtilizableMb: 16 * 1024, vramTotalMb: 16303 }).clase, "otro");
  assert.equal(elegirPerfil({ ramUtilizableMb: 0, vramTotalMb: null }).clase, "desconocido");
});

test("clasificación honesta: lo no ejecutado es omitido y el código de salida solo depende de los fallos", () => {
  const inf = construirInforme([c("a", "correcto")], { pedidas: ["entorno"], perfil: null, plataforma: "t" });
  assert.equal(inf.comprobaciones.length, 1 + FASES.length - 1);
  for (const x of inf.comprobaciones.filter((y) => y.fase !== "entorno")) assert.equal(x.estado, "omitido");
  assert.equal(inf.veredicto, "incompleto"); assert.equal(inf.codigoSalida, 0);
  assert.equal(veredicto([c("a", "correcto")]), "sin-fallos");
  assert.equal(codigoSalida([c("a", "correcto"), c("b", "pendiente"), c("c", "bloqueado"), c("d", "omitido")]), 0);
  assert.equal(codigoSalida([c("a", "correcto"), c("b", "fallo")]), 1);
  assert.equal(construirInforme([c("b", "fallo")], { pedidas: ["entorno"], perfil: null, plataforma: "t" }).veredicto, "con-fallos");
  assert.match(informeMarkdown(inf), /NO se ejecutaron/);
});

test("argumentos: fases en orden canónico, errores claros y valores por defecto seguros", () => {
  assert.deepEqual(parsearArgumentos([]).fases, [...FASES]);
  assert.deepEqual(parsearArgumentos(["--fases", "gpu,entorno"]).fases, ["entorno", "gpu"]);
  assert.match(parsearArgumentos(["--fases", "xx"]).errores[0], /no válidas/);
  assert.match(parsearArgumentos(["--salida"]).errores[0], /Falta/);
  assert.match(parsearArgumentos(["--raro"]).errores[0], /desconocido/);
  const a = parsearArgumentos(["--ejecutar-benchmark", "--calibrar-reposo"]);
  assert.equal(a.ejecutarBenchmark, true); assert.equal(a.calibrarReposo, true);
  assert.equal(parsearArgumentos([]).ejecutarBenchmark, false);
});

test("rutas de salida: por defecto fuera del repo; se rechazan repo, «..», relativas y carpetas de modelos", () => {
  assert.match(carpetaSalidaPorDefecto({ plataforma: "win32", env: { LOCALAPPDATA: "C:\\Users\\p\\AppData\\Local" }, home: "C:\\Users\\p", fecha: "2026-12-04T10:00:00.000Z" }), /informes-pc\\2026-12-04T10-00-00-000Z$/);
  assert.match(carpetaSalidaPorDefecto({ plataforma: "linux", env: {}, home: "/home/p", fecha: "2026-12-04T10:00:00.000Z" }), /^\/home\/p\/\.local\/share\/nexusjutsu\/informes-pc\//);
  assert.equal(validarSalida("/tmp/informes", REPO), "/tmp/informes");
  assert.throws(() => validarSalida(join(REPO, "docs"), REPO), /dentro del repositorio/);
  assert.throws(() => validarSalida(REPO, REPO), /dentro del repositorio/);
  assert.throws(() => validarSalida("/tmp/a/../b", REPO), /\.\./);
  assert.throws(() => validarSalida("relativa/x", REPO), /absoluta/);
  assert.throws(() => validarSalida("/datos/ComfyUI/models/informes", REPO), /modelos/);
  assert.throws(() => validarSalida("/datos/LoRA/x", REPO), /modelos/);
});

test("evidencia: recorta y oculta rutas privadas del usuario", () => {
  assert.equal(ocultarRutas("C:\\Users\\Maria\\x y /home/maria/z", "C:\\Users\\Maria"), "~\\x y /home/<usuario>/z".replace("~\\x", "~\\x"));
  const largo = Array.from({ length: 100 }, (_, i) => `linea ${i}`).join("\n");
  const r = recortarEvidencia(largo, { maxLineas: 5 });
  assert.match(r, /95 líneas anteriores omitidas/); assert.match(r, /linea 99/); assert.doesNotMatch(r, /linea 10\b/);
  assert.ok(recortarEvidencia("x".repeat(10_000)).length < 2100);
});

test("fase entorno con Windows simulado: GPU, CUDA, ffmpeg, módulos de RAM y perfil 32 GB", async () => {
  const cx = ctx({ ejecutar: smiOk, ramGb: 32 });
  const r = await faseEntorno(cx);
  const por = Object.fromEntries(r.map((x) => [x.id, x]));
  assert.equal(por["entorno.so"].estado, "correcto");
  assert.equal(por["entorno.nvidia-smi"].estado, "correcto");
  assert.match(por["entorno.nvidia-smi"].motivo, /5070 Ti.*16303 MB.*572\.83.*CUDA 12\.8/);
  assert.equal(por["entorno.ram"].estado, "correcto"); assert.equal(por["entorno.ram"].estimado, true);
  assert.equal(por["entorno.ram-modulos"].medidas?.ramFisicaGb, 32);
  assert.equal(cx.perfil?.perfilOrientativo, "equilibrado");
  assert.equal(r.some((x) => x.estado === "fallo"), false);
  assert.equal((await faseEntorno(ctx({ ejecutar: smiOk, ramGb: 64 }))).find((x) => x.id === "entorno.ram")?.medidas?.clase, "64");
});

test("fase entorno: nvidia-smi que falla es fallo; ausente es bloqueado; ffmpeg ausente es fallo", async () => {
  const falla: EjecutarCmd = async (cmd) => (cmd === "nvidia-smi" ? { codigo: 9, stdout: "", stderr: "NVIDIA-SMI has failed", noEncontrado: false, agotado: false } : noHay);
  const r = await faseEntorno(ctx({ ejecutar: falla }));
  assert.equal(r.find((x) => x.id === "entorno.nvidia-smi")?.estado, "fallo");
  assert.equal(r.find((x) => x.id === "entorno.ffmpeg")?.estado, "fallo");
  const s = await faseEntorno(ctx({ plataforma: "win32", release: "10.0.19045" }));
  assert.equal(s.find((x) => x.id === "entorno.nvidia-smi")?.estado, "bloqueado");
  assert.equal(s.find((x) => x.id === "entorno.so")?.estado, "pendiente");
});

test("fase gpu: mide antes y después; sin GPU la VRAM es bloqueado; sin medición inicial es pendiente, no correcto", async () => {
  const cx = ctx({ ejecutar: smiOk });
  cx.muestraInicial = { ramTotalMb: 1000, ramLibreMb: 900, vramTotalMb: 16303, vramUsadaMb: 1000, tempC: 40 };
  const r = await faseGpu(cx);
  assert.equal(r.find((x) => x.id === "gpu.vram")?.estado, "correcto");
  assert.equal(r.find((x) => x.id === "gpu.vram")?.medidas?.vramUsadaDespuesMb, 1200);
  assert.equal(r.find((x) => x.id === "gpu.calibracion")?.estado, "omitido");
  const sinGpu = await faseGpu(Object.assign(ctx(), { muestraInicial: null }));
  assert.equal(sinGpu.find((x) => x.id === "gpu.vram")?.estado, "bloqueado");
  assert.equal(sinGpu.find((x) => x.id === "gpu.ram")?.estado, "pendiente");
});

test("calibración en reposo: con 5 muestras propone; con menos no cambia nada (calibrarReservas)", async () => {
  const cx = ctx({ ejecutar: smiOk });
  cx.args.calibrarReposo = true;
  cx.muestraInicial = { ramTotalMb: 1000, ramLibreMb: 900, vramTotalMb: 16303, vramUsadaMb: 1000, tempC: 40 };
  const r = (await faseGpu(cx)).find((x) => x.id === "gpu.calibracion")!;
  assert.equal(r.estado, "correcto"); assert.match(r.motivo, /NO aplicada/); assert.equal(r.estimado, true);
  assert.match(proponerCalibracion([{ ramUsadaMB: 1, vramUsadaMB: 1 }], { ramTotalMB: 32000, vramTotalMB: 16000 }).cambios[0], /al menos 5/);
});

test("motores: sin motores arrancados todo es «pendiente: motor no arrancado», nunca correcto", async () => {
  const r = await faseMotores(ctx());
  assert.ok(r.length >= 3 + NODOS_COMFY_PRUEBA.length);
  assert.ok(r.every((x) => x.estado === "pendiente"), JSON.stringify(r.map((x) => x.estado)));
  assert.ok(r.every((x) => /motor no arrancado/.test(x.motivo)));
  assert.ok(NODOS_COMFY_PRUEBA.includes("VAEDecodeTiled") && NODOS_COMFY_PRUEBA.includes("RIFE VFI") && NODOS_COMFY_PRUEBA.includes("SeedVR2VideoUpscaler"));
});

test("[simulado] motores con respuestas de ejemplo: nodo presente, nodo ausente y Ollama sin modelo", async () => {
  const urls: string[] = [];
  const f: FetchPC = async (url) => {
    urls.push(url);
    const R = (b: unknown, status = 200) => ({ status, text: async () => JSON.stringify(b) });
    if (url.endsWith("/system_stats")) return R({ system: { comfyui_version: "0.3.x", pytorch_version: "2.9" }, devices: [{ name: "cuda:0 RTX", vram_total: 17093000000 }] });
    if (url.includes("/object_info/VAEDecodeTiled")) return R({ VAEDecodeTiled: {} });
    if (url.includes("/object_info/")) return R({});
    if (url.endsWith("/health")) return R({ status: "ok" });
    if (url.endsWith("/api/tags")) return R({ models: [{ name: "otro:1b" }] });
    throw new Error("inesperado");
  };
  const r = await faseMotores(ctx({ fetch: f }));
  const por = Object.fromEntries(r.map((x) => [x.id, x.estado]));
  assert.equal(por["motores.comfyui"], "correcto");
  assert.equal(por["motores.comfyui.nodo.VAEDecodeTiled"], "correcto");
  assert.equal(por["motores.comfyui.nodo.RIFE-VFI"], "bloqueado");
  assert.equal(por["motores.lightx2v"], "correcto");
  assert.equal(por["motores.ollama"], "correcto");
  assert.equal(por["motores.ollama.modelo"], "pendiente");
  assert.ok(urls.every((u) => u.startsWith("http://127.0.0.1:")));
});

test("motores: una URL que no es 127.0.0.1 se rechaza sin hacer ninguna petición", async () => {
  let llamadas = 0;
  const cx = ctx({ fetch: async () => { llamadas++; throw new Error("no debía llamarse"); } });
  cx.args.comfyUrl = "http://192.168.1.50:8188"; cx.args.lightx2vUrl = "https://127.0.0.1:8000"; cx.args.ollamaUrl = "http://ejemplo.com:11434";
  const r = await faseMotores(cx);
  assert.equal(llamadas, 0);
  assert.equal(r.find((x) => x.id === "motores.comfyui")?.estado, "bloqueado");
  assert.equal(r.find((x) => x.id === "motores.lightx2v")?.estado, "bloqueado");
  assert.equal(r.find((x) => x.id === "motores.ollama")?.estado, "bloqueado");
});

test("benchmark: genera el plan; la ejecución real sin la bandera es omitido y con ella bloqueado (no hay ejecutor), nunca correcto", async () => {
  const escritos: string[] = [];
  const cx = ctx(); cx.escribir = async (n) => { escritos.push(n); return n; };
  const r = await faseBenchmark(cx);
  assert.equal(r[0].estado, "correcto"); assert.equal(r[0].estimado, true); assert.deepEqual(escritos, ["plan-benchmark.json"]);
  assert.equal(r[1].estado, "omitido");
  cx.args.ejecutarBenchmark = true;
  assert.equal((await faseBenchmark(cx))[1].estado, "bloqueado");
});

test("una fase que lanza excepción queda como fallo", async () => {
  const cx = ctx({ fases: ["motores"], ejecutar: async () => { throw new Error("boom"); } });
  cx.fetch = async () => { throw new Error("x"); };
  cx.args.fases = ["entorno"];
  const r = await ejecutarFases(cx);
  assert.equal(r[0].estado, "fallo"); assert.match(r[0].motivo, /boom/);
});

test("comparación 32 GB -> 64 GB: detecta cambio de RAM, de perfil y de estado", () => {
  const mk = (gb: number, estado: Comprobacion["estado"]) => construirInforme([{ ...c("gpu.ram", estado, "gpu"), medidas: { ramLibreMb: gb * 500 } }], { pedidas: ["gpu"], perfil: elegirPerfil({ ramUtilizableMb: gb * 1000, vramTotalMb: 16303 }), plataforma: "t" });
  const d = compararInformes(mk(32, "pendiente"), mk(64, "correcto"));
  assert.ok(d.cambiosHardware.some((x) => /RAM: 32 GB -> 64 GB/.test(x)));
  assert.ok(d.cambiosHardware.some((x) => /equilibrado -> maxima-calidad-segura/.test(x)));
  assert.deepEqual(d.cambiosEstado, [{ id: "gpu.ram", antes: "pendiente", despues: "correcto" }]);
  assert.equal(d.medidas[0].despues, 32000);
  assert.equal(esInformePC(mk(32, "correcto")), true); assert.equal(esInformePC({ version: 2 }), false);
});

test("CLI real en este contenedor: fase entorno + motores, informe JSON y Markdown, GPU bloqueada (no fallo)", async () => {
  const dir = await mkdtemp(join(os.tmpdir(), "nx-pc-"));
  try {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/pruebas-pc/ejecutar.mjs", "--fases", "entorno,motores", "--salida", dir], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const inf = JSON.parse(await readFile(join(dir, "informe.json"), "utf8"));
    assert.equal(esInformePC(inf), true);
    const por = Object.fromEntries(inf.comprobaciones.map((x: Comprobacion) => [x.id, x.estado]));
    assert.equal(por["entorno.nvidia-smi"], "bloqueado");
    assert.equal(por["entorno.node"], "correcto");
    assert.equal(por["unitarias.no-pedida"], "omitido");
    assert.equal(inf.comprobaciones.some((x: Comprobacion) => x.estado === "fallo" && x.id !== "entorno.ffmpeg" && x.id !== "entorno.ffprobe"), false);
    assert.notEqual(inf.veredicto, "sin-fallos");
    assert.match(await readFile(join(dir, "informe.md"), "utf8"), /Veredicto/);
    // segunda ejecución comparada con la primera
    const r2 = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/pruebas-pc/ejecutar.mjs", "--fases", "entorno", "--salida", join(dir, "dos"), "--comparar", join(dir, "informe.json")], { cwd: REPO, encoding: "utf8", timeout: 120_000 });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.match(await readFile(join(dir, "dos", "informe.md"), "utf8"), /Comparación con la ejecución anterior/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("CLI: salida dentro del repo o argumentos inválidos terminan con código 2 y no escriben nada", () => {
  const a = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/pruebas-pc/ejecutar.mjs", "--salida", join(REPO, "docs", "x-no")], { cwd: REPO, encoding: "utf8" });
  assert.equal(a.status, 2); assert.match(a.stderr, /repositorio/);
  const b = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/pruebas-pc/ejecutar.mjs", "--fases", "nada"], { cwd: REPO, encoding: "utf8" });
  assert.equal(b.status, 2);
});

test("fases de comandos: código 0 = correcto con cifras; código != 0, pruebas fallidas o tiempo agotado = fallo; sin el programa = bloqueado", async () => {
  const o = { fase: "lab" as const, id: "lab.x", titulo: "x", cmd: "node", args: ["--test"], timeoutMs: 1000 };
  const run = (r: Partial<ResultadoCmd>) => ctx({ ejecutar: async () => ({ ...ok(""), ...r }) });
  const bien = (await faseComando(run({ stdout: "ℹ tests 10\nℹ pass 10\nℹ fail 0\nℹ skipped 0\nℹ todo 0" }), o))[0];
  assert.equal(bien.estado, "correcto"); assert.equal(bien.medidas?.pruebas, 10);
  assert.equal((await faseComando(run({ codigo: 1, stdout: "ℹ tests 10\nℹ pass 9\nℹ fail 1" }), o))[0].estado, "fallo");
  assert.equal((await faseComando(run({ codigo: 0, stdout: "ℹ tests 10\nℹ pass 9\nℹ fail 1" }), o))[0].estado, "fallo");
  assert.equal((await faseComando(run({ codigo: null, agotado: true }), o))[0].estado, "fallo");
  assert.equal((await faseComando(run(noHay), o))[0].estado, "bloqueado");
});
