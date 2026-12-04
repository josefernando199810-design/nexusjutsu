// Fase 13 (herramientas). Pruebas PURAS de contratos, presets, maquetación y argumentos ffmpeg (sin render).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ANIMS_TEXTO, HERRAMIENTAS_MOTION, PALETAS, PLANTILLAS_HISTORIA, PLANTILLAS_PUBLICIDAD, PRESETS_CREATIVA, ZONAS_SEGURAS,
  ajustarTexto, anchoTexto, archivosDeTexto, colorLegible, comprobarTextoDentro, construirArgsEscena, construirArgsTransicion, construirCreativa,
  construirHistoria, construirPublicidad, construirVariantesPublicidad, contraste, crearAleatorio, estimarDuracionVoz, formatearPrecio,
  intervaloPalabra, validarEntradaCreativa, validarEntradaHistoria, validarEntradaPublicidad, validarLogotipo, validarProyectoCapas,
} from "../../lib/lab/motion/herramientas/index.ts";
import type { EntradaCreativa, EntradaHistoria, EntradaPublicidad } from "../../lib/lab/motion/herramientas/index.ts";
import { FORMAT_RESOLUTIONS } from "../../lib/lab/motion/escenas.ts";

const historia = (): EntradaHistoria => ({
  titulo: "El zorro y la luna", plantilla: "cuento",
  personajes: [{ id: "zorro", nombre: "Zorro", color: "#FFAA33", voz: "kokoro-es-1" }, { id: "luna", nombre: "Luna" }],
  escenas: [
    { titulo: "Una noche clara", lineas: [{ personaje: "narrador", texto: "Había una vez un zorro curioso." }, { personaje: "zorro", texto: "¿Quién eres tú, brillante luna?" }, { personaje: "luna", texto: "Soy tu amiga de cada noche." }] },
    { lineas: [{ personaje: "narrador", texto: "Y así se hicieron amigos." }] },
  ],
});
const anuncio = (): EntradaPublicidad => ({
  marca: "Cafés Aurora", producto: "Café de especialidad tostado artesanal", eslogan: "Despierta tus mañanas", oferta: "-30% solo esta semana",
  precio: 12.9, precioAnterior: 18.5, cta: "Compra ahora", tarjetaFinal: { subtitulo: "cafesaurora.example" },
});

test("paletas: contraste de texto sobre ambos extremos del fondo cumple WCAG AA (4.5)", () => {
  for (const p of Object.values(PALETAS)) {
    assert.ok(contraste(p.texto, p.fondoDesde) >= 4.5, `${p.id} desde ${contraste(p.texto, p.fondoDesde)}`);
    assert.ok(contraste(p.texto, p.fondoHasta) >= 4.5, `${p.id} hasta ${contraste(p.texto, p.fondoHasta)}`);
  }
  assert.equal(colorLegible("#000000"), "#FFFFFF");
  assert.equal(colorLegible("#FFFF00"), "#000000");
});

test("texto: anchos crecen con el tamaño, el ajuste cabe y el desborde se detecta", () => {
  assert.ok(anchoTexto("WWWW", 40) > anchoTexto("iiii", 40) * 2);
  assert.ok(anchoTexto("Hola", 80) > anchoTexto("Hola", 40));
  assert.ok(anchoTexto("Hola", 40, "otra") > anchoTexto("Hola", 40, "dejavu"));
  const a = ajustarTexto("Café de especialidad tostado artesanal", 400, { tamanoMax: 80, tamanoMin: 20, maxLineas: 3 });
  assert.equal(a.desborda, false);
  assert.ok(a.ancho <= 400);
  assert.ok(a.lineas.length <= 3);
  const b = ajustarTexto("Supercalifragilisticoespialidoso", 100, { tamanoMax: 60, tamanoMin: 30 });
  assert.equal(b.desborda, true);
});

test("historias: contrato valida con mensajes en español", () => {
  assert.deepEqual(validarEntradaHistoria(historia()), []);
  const mala = { ...historia(), titulo: " ", formato: "4:3" as never, plantilla: "x" as never, personajes: [{ id: "a b", nombre: "" }, { id: "narrador", nombre: "N" }],
    escenas: [{ lineas: [{ personaje: "nadie", texto: "" }] }, { lineas: [] }] };
  const t = validarEntradaHistoria(mala).join(" | ");
  assert.match(t, /necesita un título/);
  assert.match(t, /Formato no admitido/);
  assert.match(t, /Plantilla desconocida/);
  assert.match(t, /identificador solo admite/);
  assert.match(t, /reservado/);
  assert.match(t, /falta el nombre/);
  assert.match(t, /«nadie» no existe/);
  assert.match(t, /al menos una línea/);
  const sinDur = historia();
  sinDur.escenas[0].lineas[0] = { personaje: "narrador", texto: "x", archivoVoz: "/v/a.wav" };
  assert.match(validarEntradaHistoria(sinDur).join(" "), /duracionSec/);
  assert.throws(() => construirHistoria({ ...historia(), titulo: "" }), /no es válida/);
});

test("historias: ritmo por duración estimada de diálogo, pistas de voz pendientes de TTS y transiciones", () => {
  assert.equal(estimarDuracionVoz("hola", 13), 1);
  assert.ok(estimarDuracionVoz("a".repeat(130), 13) > estimarDuracionVoz("a".repeat(65), 13));
  const r = construirHistoria(historia());
  assert.equal(r.proyecto.size.width, 540);
  assert.equal(r.pistasVoz.length, 4);
  assert.ok(r.pistasVoz.every((p) => p.estado === "pendiente-de-tts" && p.duracionOrigen === "estimada"));
  assert.equal(r.pistasVoz[1].voz, "kokoro-es-1");
  assert.equal(r.pistasVoz[0].voz, "pendiente-tts");
  assert.match(r.avisos[0], /pendientes de TTS/);
  // Las líneas son secuenciales y caben en la escena.
  const e0 = r.proyecto.escenas[0];
  const p0 = r.pistasVoz.filter((p) => p.escenaId === e0.id);
  for (let i = 1; i < p0.length; i++) assert.ok(p0[i].inicioSec >= p0[i - 1].inicioSec + p0[i - 1].duracionSec);
  assert.ok(p0[2].inicioSec + p0[2].duracionSec <= e0.duracionSec);
  assert.ok(r.duracionSec > 8);
  assert.equal(r.proyecto.transicion.tipo, "fundido");
  assert.equal(construirHistoria({ ...historia(), plantilla: "aventura" }).proyecto.transicion.tipo, "deslizar");
  assert.equal(construirHistoria({ ...historia(), transicion: "ninguna" }).proyecto.transicion.tipo, "ninguna");
  // Karaoke opcional: el ASS lleva \k solo si se pide.
  assert.match(construirHistoria({ ...historia(), subtitulos: "karaoke" }).proyecto.escenas[0].ass ?? "", /\\k\d+/);
  assert.doesNotMatch(r.proyecto.escenas[0].ass ?? "", /\\k\d+/);
  // Voz real aportada: manda su duración y queda "lista".
  const h = historia();
  h.escenas[1].lineas[0] = { personaje: "narrador", texto: "Fin.", archivoVoz: "/voces/fin.wav", duracionSec: 2.5 };
  const r2 = construirHistoria(h);
  const fin = r2.pistasVoz.at(-1)!;
  assert.deepEqual([fin.estado, fin.duracionSec, fin.duracionOrigen], ["lista", 2.5, "real"]);
  // Compatible con el motor (MotionProject).
  assert.equal(r.motion.scenes.length, 2);
  assert.equal(r.motion.area, "historias");
  assert.deepEqual(Object.keys(PLANTILLAS_HISTORIA).sort(), ["aventura", "cuento", "noche"]);
});

test("publicidad: contrato, precio y logotipo (validación de ruta con stat simulado)", async () => {
  assert.deepEqual(validarEntradaPublicidad(anuncio()), []);
  const t = validarEntradaPublicidad({ ...anuncio(), marca: "", cta: "x".repeat(31), precio: 10, precioAnterior: 5, plantilla: "z" as never, duracionesSec: [1, 0.2, 1] }).join(" | ");
  assert.match(t, /Falta la marca/);
  assert.match(t, /llamada a la acción no puede superar/);
    assert.match(t, /precio anterior debe ser mayor/);
  assert.match(t, /Plantilla desconocida/);
  assert.match(t, /tres valores/);
  assert.equal(formatearPrecio(12.9), "12,90 €");
  assert.equal(formatearPrecio(20, "$"), "20 $");
  const raiz = await mkdtemp(join(tmpdir(), "nx-logo-"));
  try {
    const ok = join(raiz, "logo.png");
    const stat = async () => ({ isFile: () => true, size: 1000 });
    assert.equal(await validarLogotipo(ok, [raiz], { stat }), ok);
    await assert.rejects(validarLogotipo("logo.png", [raiz], { stat }), /absoluta/);
    await assert.rejects(validarLogotipo(join(raiz, "..", "otro", "logo.png"), [raiz], { stat }), /fuera de las carpetas/);
    await assert.rejects(validarLogotipo(join(raiz, "logo.svg"), [raiz], { stat }), /debe ser/);
    await assert.rejects(validarLogotipo(ok, [], { stat }), /No hay carpetas/);
    await assert.rejects(validarLogotipo(ok, [raiz], { stat: async () => ({ isFile: () => true, size: 99e6 }) }), /tamaño máximo/);
    await assert.rejects(validarLogotipo(ok, [raiz], { stat: async () => { throw new Error("x"); } }), /No se encontró/);
    await assert.rejects(validarLogotipo(ok, [raiz], { stat: async () => ({ isFile: () => false, size: 1 }) }), /no es un archivo/);
    await mkdir(join(raiz, "d"));
    await writeFile(join(raiz, "d", "l.png"), "x");
    assert.equal(await validarLogotipo(join(raiz, "d", "l.png"), [raiz]), join(raiz, "d", "l.png")); // stat real
  } finally { await rm(raiz, { recursive: true, force: true }); }
});

test("publicidad: tres variantes con resolución propia, zonas seguras y textos dentro", () => {
  const v = construirVariantesPublicidad({ ...anuncio(), logotipo: "/tmp/logo.png" });
  assert.deepEqual(Object.keys(v).sort(), ["16:9", "1:1", "9:16"]);
  for (const f of ["9:16", "1:1", "16:9"] as const) {
    assert.deepEqual(v[f].size, FORMAT_RESOLUTIONS[f].preview);
    assert.deepEqual(validarProyectoCapas(v[f]), []);
    assert.deepEqual(comprobarTextoDentro(v[f]), []);
    assert.equal(v[f].escenas.length, 3);
    const z = ZONAS_SEGURAS[f];
    assert.equal(v[f].zonaSegura.abajo, Math.round(v[f].size.height * z.abajo));
  }
  assert.ok(v["9:16"].zonaSegura.abajo / v["9:16"].size.height > v["16:9"].zonaSegura.abajo / v["16:9"].size.height);
  // Maquetación distinta por formato: el tamaño del producto no es el mismo.
  const tam = (f: "9:16" | "16:9") => (v[f].escenas[0].capas.find((c) => c.tipo === "texto" && c.lineas.join(" ").includes("Café de")) as { tamano: number }).tamano;
  assert.notEqual(tam("9:16"), tam("16:9"));
  // Con logotipo hay capa de imagen en gancho y tarjeta final; sin él no.
  assert.equal(v["1:1"].escenas.filter((e) => e.capas.some((c) => c.tipo === "imagen")).length, 2);
  const sin = construirPublicidad(anuncio(), "1:1");
  assert.ok(sin.escenas.every((e) => e.capas.every((c) => c.tipo !== "imagen")));
  // Resolución final.
  assert.deepEqual(construirPublicidad(anuncio(), "9:16", { preview: false }).size, { width: 1080, height: 1920 });
  // El texto que no cabe da error claro.
  assert.throws(() => construirPublicidad({ ...anuncio(), marca: "M".repeat(40) }, "9:16"), /no cabe/);
  assert.deepEqual(Object.keys(PLANTILLAS_PUBLICIDAD).sort(), ["elegante", "fresca", "impacto"]);
});

test("publicidad: el verificador de zona segura detecta texto fuera", () => {
  const p = construirPublicidad(anuncio(), "9:16");
  const roto = structuredClone(p);
  const txt = roto.escenas[0].capas.find((c) => c.tipo === "texto")!;
  if (txt.tipo === "texto") { txt.tamano = 200; txt.x = 10; }
  assert.match(comprobarTextoDentro(roto).join(" "), /zona segura horizontal/);
});

test("creativa: contrato, ritmo por BPM, animaciones distintas y semilla reproducible", () => {
  const base: EntradaCreativa = { frase: "El ritmo manda en cada palabra", bpm: 120, duracionSec: 3, preset: "pulso" };
  assert.deepEqual(validarEntradaCreativa(base), []);
  const t = validarEntradaCreativa({ palabras: [], estilo: "cinetica", bpm: 500, duracionSec: 0, paleta: "x", formasN: 99, preset: "q" as never, palabrasPorPulso: 0 }).join(" | ");
  assert.match(t, /Preset desconocido/);
  assert.match(t, /palabras o una frase/);
  assert.match(t, /BPM/);
  assert.match(t, /duración/);
  assert.match(t, /Paleta desconocida/);
  assert.match(t, /formas/);
  assert.match(t, /pulsos por palabra/);
  assert.equal(intervaloPalabra(3, 6, 120, 1), 0.5);
  assert.equal(intervaloPalabra(3, 6, 120, 2), 1);
  assert.equal(intervaloPalabra(3, 6, undefined, 1), 0.5);
  const p = construirCreativa(base);
  const palabras = p.escenas[0].capas.filter((c) => c.tipo === "texto");
  assert.equal(palabras.length, 6); // 3 s a 0,5 s por palabra
  assert.ok(new Set(palabras.map((c) => (c.tipo === "texto" ? c.anim : ""))).size >= 5);
  assert.ok(palabras.every((c, i) => c.tipo === "texto" && Math.abs(c.inicio - i * 0.5) < 1e-9));
  assert.ok(ANIMS_TEXTO.length >= 7);
  const formas = p.escenas[0].capas.filter((c) => c.tipo === "forma");
  assert.equal(formas.length, PRESETS_CREATIVA.pulso.formasN);
  assert.deepEqual(construirCreativa(base), construirCreativa(base));
  assert.notDeepEqual(construirCreativa({ ...base, semilla: 7 }).escenas[0].capas[0], p.escenas[0].capas[0]);
  assert.equal(construirCreativa({ ...base, estilo: "formas" }).escenas[0].capas.every((c) => c.tipo === "forma"), true);
  assert.equal(construirCreativa({ ...base, estilo: "cinetica" }).escenas[0].capas.every((c) => c.tipo === "texto"), true);
  const a = crearAleatorio(5);
  const b = crearAleatorio(5);
  assert.equal(a(), b());
  assert.deepEqual(validarProyectoCapas(p), []);
  assert.deepEqual(comprobarTextoDentro(p), []);
});

test("argumentos ffmpeg: texto seguro (textfile + expansion=none), formas, transiciones y registro de herramientas", () => {
  const p = construirCreativa({ palabras: ["50%", "OFERTA"], duracionSec: 2, bpm: 60, estilo: "mixto", formasN: 3 });
  const e = p.escenas[0];
  const args = construirArgsEscena(e, { size: p.size, fps: p.fps, fontFile: "/usr/share/fonts/x.ttf", base: "/tmp/w/escena-01", output: "/tmp/w/o.mp4" });
  const fc = args[args.indexOf("-filter_complex") + 1];
  assert.match(fc, /expansion=none/);
  assert.match(fc, /textfile=/);
  assert.doesNotMatch(fc, /text='50%/);
  assert.match(fc, /overlay=x=/);
  assert.match(fc, /scale=w='/); // pulso
  assert.equal(archivosDeTexto(e, "/tmp/w/escena-01").map((a) => a.contenido).join(","), "50%,OFERTA");
  assert.throws(() => construirArgsEscena(e, { size: p.size, fps: p.fps, fontFile: null, base: "/b", output: "/o.mp4" }), /fuente/);
  const tr = construirArgsTransicion(["a.mp4", "b.mp4", "c.mp4"], [2, 3, 2], "fundido", 0.5, "o.mp4");
  const f = tr[tr.indexOf("-filter_complex") + 1];
  assert.match(f, /xfade=transition=fade:duration=0.5:offset=2\[v1\]/);
  assert.match(f, /offset=5\[v\]/);
  assert.match(f, /acrossfade=d=0.5/);
  assert.throws(() => construirArgsTransicion([], [], "fundido", 0.5, "o.mp4"), /No hay escenas/);
  assert.deepEqual(HERRAMIENTAS_MOTION.map((h) => h.capacidad), ["historias-animadas", "publicidad-animada", "animacion-creativa"]);
  const bad = structuredClone(p);
  bad.transicion = { tipo: "fundido", duracionSec: 5 };
  assert.match(validarProyectoCapas(bad).join(" "), /al menos el doble/);
});
