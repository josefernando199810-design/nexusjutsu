// Flujos de nodos de Motion Graphics (modelo puro). SIMULADO: no se ejecuta ningún nodo ni ffmpeg; solo planificación y datos.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TIPOS_NODO, PUBLICA_EN_REDES, PALABRAS_PROHIBIDAS_EN_TIPOS, puertosCompatibles, validarParametros, tipoNodo,
  crearFlujo, agregarNodo, agregarConexion, quitarNodo, quitarConexion, ordenTopologico, planificar, ErrorFlujo, LIMITES_FLUJO,
  guardarFlujo, cargarFlujo, duplicarFlujo, crearBiblioteca,
  generarMetadatos, normalizarMetadatos, palabrasClave, proponerFlujo,
  crearConfigCarpeta, validarConfigCarpeta, rutaPermitida, ESTADO_CARPETAS_VIGILADAS,
  type Flujo,
} from "../../lib/lab/motion/flujos/index.ts";

const base = (): Flujo => crearFlujo({ id: "f1", nombre: "Prueba", creadoEn: "2026-12-04T00:00:00Z" });
function cadena(): Flujo {
  let f = base();
  f = agregarNodo(f, { id: "g", tipo: "guion", parametros: { texto: "# Uno\nnarrador: Hola" } });
  f = agregarNodo(f, { id: "e", tipo: "escenas" });
  f = agregarNodo(f, { id: "a", tipo: "animacion-2d" });
  f = agregarConexion(f, { desde: "g", puertoSalida: "guion", hasta: "e", puertoEntrada: "guion" });
  f = agregarConexion(f, { desde: "e", puertoSalida: "escenas", hasta: "a", puertoEntrada: "escenas" });
  return f;
}

test("catálogo: 23 tipos de Motion Graphics + 15 de Secuencia (38), todos con puertos y parámetros válidos; los de motor ausente no son ejecutables", () => {
  // El recuento pasó de 23 a 38 al añadir la categoría «Secuencia» (lib/lab/motion/flujos/tipos-secuencia.ts): los 23 de Motion Graphics siguen exactos.
  assert.equal(TIPOS_NODO.filter((t) => !t.categoria).length, 23);
  assert.equal(TIPOS_NODO.filter((t) => t.categoria === "Secuencia").length, 15);
  assert.equal(TIPOS_NODO.length, 38);
  assert.equal(new Set(TIPOS_NODO.map((t) => t.id)).size, 38);
  for (const id of ["imagenes-ia", "voz", "animacion-3d", "clips", "investigacion"]) {
    const t = tipoNodo(id)!;
    assert.equal(t.ejecutable, false);
    assert.match(t.motivoNoEjecutable!, /motor local no disponible/);
  }
  for (const id of ["guion", "subtitulos", "animacion-2d", "produccion", "exportacion", "metadatos"]) assert.equal(tipoNodo(id)!.ejecutable, true);
});

test("ningún tipo de nodo publica o envía fuera", () => {
  assert.equal(PUBLICA_EN_REDES, false);
  for (const t of TIPOS_NODO) for (const palabra of PALABRAS_PROHIBIDAS_EN_TIPOS) {
    assert.ok(!t.id.includes(palabra), `${t.id} contiene «${palabra}»`);
    assert.ok(!new RegExp(`\\b${palabra}\\b`, "i").test(t.etiqueta), `${t.etiqueta}`);
  }
  assert.equal(tipoNodo("publicar"), undefined);
  assert.throws(() => agregarNodo(base(), { id: "p", tipo: "publicar" }), /desconocido/);
});

test("validación de parámetros", () => {
  const d = tipoNodo("escenas")!;
  assert.deepEqual(validarParametros(d, { duracionEscena: 4 }), []);
  assert.match(validarParametros(d, { duracionEscena: 999 })[0], /entre/);
  assert.match(validarParametros(d, { otro: 1 })[0], /desconocido/);
  assert.match(validarParametros(tipoNodo("guion")!, {})[0], /Falta/);
  assert.match(validarParametros(tipoNodo("exportacion")!, { calidad: "rara" })[0], /una de/);
  assert.match(validarParametros(d, null)[0], /objeto/);
});

test("conexiones: tipos de puerto compatibles e incompatibles", () => {
  assert.ok(puertosCompatibles("guion", "texto"));
  assert.ok(!puertosCompatibles("texto", "guion"));
  const f = cadena();
  assert.equal(f.conexiones.length, 2);
  assert.throws(() => agregarConexion(f, { desde: "g", puertoSalida: "guion", hasta: "a", puertoEntrada: "escenas" }), /No se puede conectar/);
  assert.throws(() => agregarConexion(f, { desde: "g", puertoSalida: "nada", hasta: "e", puertoEntrada: "guion" }), /no tiene la salida/);
  assert.throws(() => agregarConexion(f, { desde: "g", puertoSalida: "guion", hasta: "zz", puertoEntrada: "guion" }), /no existe/);
  assert.throws(() => agregarConexion(f, { desde: "g", puertoSalida: "guion", hasta: "e", puertoEntrada: "guion" }), /ya está conectada/);
  assert.throws(() => agregarConexion(f, { desde: "g", puertoSalida: "guion", hasta: "g", puertoEntrada: "tema" }), /consigo mismo/);
});

test("ciclos: se rechazan al conectar y se detectan en un flujo forzado", () => {
  let f = base();
  f = agregarNodo(f, { id: "t1", tipo: "tema", parametros: { tema: "a" } });
  f = agregarNodo(f, { id: "t2", tipo: "tema", parametros: { tema: "b" } });
  f = agregarConexion(f, { desde: "t1", puertoSalida: "texto", hasta: "t2", puertoEntrada: "contexto" });
  assert.throws(() => agregarConexion(f, { desde: "t2", puertoSalida: "texto", hasta: "t1", puertoEntrada: "contexto" }), /ciclo/);
  const forzado: Flujo = { ...f, conexiones: [...f.conexiones, { desde: "t2", puertoSalida: "texto", hasta: "t1", puertoEntrada: "contexto" }] };
  assert.throws(() => ordenTopologico(forzado), /ciclo/);
  assert.throws(() => planificar(forzado), ErrorFlujo);
});

test("orden topológico: respeta dependencias y es estable", () => {
  const f = cadena();
  assert.deepEqual(ordenTopologico(f), ["g", "e", "a"]);
  const sinNodo = quitarNodo(f, "e");
  assert.equal(sinNodo.conexiones.length, 0);
  assert.deepEqual(ordenTopologico(sinNodo), ["g", "a"]);
  assert.throws(() => quitarNodo(f, "zz"), /No existe/);
  assert.equal(quitarConexion(f, f.conexiones[0]).conexiones.length, 1);
  assert.throws(() => quitarConexion(f, { desde: "a", puertoSalida: "x", hasta: "b", puertoEntrada: "y" }), /no existe/);
});

test("plan: listos, bloqueos honestos (motor ausente, entrada sin conectar, dependencia bloqueada, parámetro vacío)", () => {
  let f = cadena();
  let plan = planificar(f);
  assert.equal(plan.listos, 3);
  f = agregarNodo(f, { id: "im", tipo: "imagenes-ia" });
  f = agregarConexion(f, { desde: "e", puertoSalida: "escenas", hasta: "im", puertoEntrada: "escenas" });
  f = agregarNodo(f, { id: "cl", tipo: "clips" });
  f = agregarConexion(f, { desde: "e", puertoSalida: "escenas", hasta: "cl", puertoEntrada: "escenas" });
  f = agregarConexion(f, { desde: "im", puertoSalida: "imagenes", hasta: "cl", puertoEntrada: "imagenes" });
  f = agregarNodo(f, { id: "pr", tipo: "produccion" }); // sin clips conectados
  f = agregarNodo(f, { id: "gv", tipo: "guion" }); // sin texto
  f = agregarNodo(f, { id: "vz", tipo: "voz" });
  f = agregarConexion(f, { desde: "gv", puertoSalida: "guion", hasta: "vz", puertoEntrada: "guion" });
  plan = planificar(f);
  const por = (id: string) => plan.nodos.find((n) => n.id === id)!;
  assert.equal(por("im").estado, "bloqueado");
  assert.match(por("im").motivos[0], /motor local no disponible/);
  assert.equal(por("cl").estado, "bloqueado");
  assert.ok(por("cl").motivos.some((m) => /bloqueado/.test(m)));
  assert.ok(por("pr").motivos.some((m) => /Falta conectar la entrada «Clips»/.test(m)));
  assert.ok(por("gv").motivos.some((m) => /Falta «Texto del guion»/.test(m)));
  assert.ok(por("vz").motivos.length >= 2);
  assert.equal(por("g").estado, "listo");
  assert.ok(plan.avisos.some((a) => /no se simulan/.test(a)));
  assert.equal(plan.listos + plan.bloqueados, f.nodos.length);
});

test("guardar/cargar: ida y vuelta idéntica y límites", () => {
  const f = cadena();
  const texto = guardarFlujo(f);
  assert.deepEqual(cargarFlujo(texto), f);
  assert.equal(JSON.parse(texto).version, 1);
  assert.throws(() => cargarFlujo("x".repeat(LIMITES_FLUJO.bytes + 1)), /demasiado grande/);
  assert.throws(() => cargarFlujo("{no json"), /JSON/);
  assert.throws(() => cargarFlujo(42), /texto/);
});

test("cargar: JSON malicioso o inválido rechazado (__proto__, claves extra, tipos, ciclos, versiones)", () => {
  const f = cadena();
  const o = JSON.parse(guardarFlujo(f));
  const mod = (fn: (x: any) => void) => { const c = structuredClone(o); fn(c); return JSON.stringify(c); };
  assert.throws(() => cargarFlujo('{"formato":"nexusjutsu-flujo","version":1,"__proto__":{"admin":true},"flujo":{}}'), /no permitida/);
  assert.throws(() => cargarFlujo(guardarFlujo(f).replace('"parametros": {', '"parametros": {"__proto__": 1,')), /no permitida/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos[0].parametros = JSON.parse('{"constructor":"x"}'); })), /no permitida/);
  assert.equal(({} as Record<string, unknown>).admin, undefined, "no hay contaminación de Object.prototype");
  assert.throws(() => cargarFlujo(mod((c) => { c.version = 2; })), /Versión/);
  assert.throws(() => cargarFlujo(mod((c) => { c.formato = "otro"; })), /no es un flujo/);
  assert.throws(() => cargarFlujo(mod((c) => { c.extra = 1; })), /desconocido/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos[0].tipo = "publicar"; })), /desconocido/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos[0].parametros.texto = { a: 1 }; })), /no permitido/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos[0].id = "../x"; })), /no válido/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.conexiones[0].puertoEntrada = "escenas"; })), /No se puede conectar|no tiene/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.conexiones.push({ desde: "a", puertoSalida: "clips", hasta: "g", puertoEntrada: "tema" }); })), /No se puede conectar|ciclo/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos.push(c.flujo.nodos[0]); })), /Ya existe/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.herramienta = "otra"; })), /herramienta/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos[0].x = "1"; })), /Posición/);
  assert.throws(() => cargarFlujo(mod((c) => { c.flujo.nodos = new Array(LIMITES_FLUJO.nodos + 1).fill(0); })), /nodos/);
  assert.throws(() => cargarFlujo('{"formato":"nexusjutsu-flujo","version":1,"flujo":' + "[".repeat(50) + "]".repeat(50) + "}"), /anidado/);
});

test("duplicar: copia independiente, id y nombre nuevos, plantilla", () => {
  const f = cadena();
  const c = duplicarFlujo(f, { id: "f2", creadoEn: "2026-12-05T00:00:00Z" });
  assert.equal(c.id, "f2");
  assert.equal(c.nombre, "Prueba (copia)");
  assert.deepEqual(c.nodos, f.nodos);
  assert.notEqual(c.nodos[0], f.nodos[0]);
  assert.notEqual(c.nodos[0].parametros, f.nodos[0].parametros);
  c.nodos[0].parametros.texto = "cambiado";
  assert.notEqual(f.nodos[0].parametros.texto, "cambiado");
  const pl = duplicarFlujo(f, { id: "plantilla-1", nombre: "Mi plantilla", creadoEn: "x", comoPlantilla: true });
  assert.equal(pl.plantilla, true);
  const uso = duplicarFlujo(pl, { id: "f3", nombre: "Desde plantilla", creadoEn: "y" });
  assert.equal(uso.plantilla, false);
  assert.throws(() => duplicarFlujo(f, { id: "Mal Id", creadoEn: "x" }), /no válido/);
});

function almacenMemoria() {
  let t: string | null = null; let escrituras = 0;
  return { leer: async () => t, escribir: async (x: string) => { t = x; escrituras++; }, get texto() { return t; }, get escrituras() { return escrituras; } };
}
test("biblioteca por usuario: agregar, listar, quitar, duplicados, validación y escrituras en serie", async () => {
  const a = almacenMemoria();
  const b = crearBiblioteca(a);
  assert.deepEqual((await b.leer()).marcas, []);
  await Promise.all([
    b.agregar("marcas", { id: "aurora", nombre: "Aurora", datos: { color: "#ff0000", logo: "sub-1" } }),
    b.agregar("estilos", { id: "neon", nombre: "Neón", datos: { plantilla: "neon-loop" } }),
    b.agregar("referencias", { id: "ref1", nombre: "Ref", datos: { url: "texto" } }),
    b.agregar("proyectos", { id: "p1", nombre: "P", datos: {} }),
  ]);
  const d = await b.leer();
  assert.equal(d.marcas.length + d.estilos.length + d.referencias.length + d.proyectos.length, 4, "ninguna escritura concurrente se pierde");
  await assert.rejects(b.agregar("marcas", { id: "aurora", nombre: "x", datos: {} }), /Ya existe/);
  await assert.rejects(b.agregar("marcas", { id: "Mal Id", nombre: "x", datos: {} }), /no es válido/);
  await assert.rejects(b.agregar("marcas", { id: "k", nombre: "x", datos: { o: { a: 1 } as never } }), /no válido/);
  await assert.rejects(b.agregar("otra" as never, { id: "k", nombre: "x", datos: {} }), /desconocida/);
  assert.equal(await b.quitar("marcas", "aurora"), true);
  assert.equal(await b.quitar("marcas", "aurora"), false);
  const dañada = crearBiblioteca({ leer: async () => '{"version":1,"__proto__":{},"marcas":[],"proyectos":[],"estilos":[],"referencias":[]}', escribir: async () => {} });
  await assert.rejects(dañada.leer(), /no permitida/);
  await assert.rejects(crearBiblioteca({ leer: async () => "{", escribir: async () => {} }).leer(), /dañada/);
});

test("metadatos: deterministas, con límites por red y sin publicar", () => {
  const guion = "# La luciérnaga\nnarrador: Una luciérnaga ilumina el bosque oscuro cada noche.\nLuna: El bosque guarda silencio. La luciérnaga brilla.";
  const m1 = generarMetadatos({ guion, titulo: "La luciérnaga", canal: "Cuentos Luna", red: "tiktok" });
  const m2 = generarMetadatos({ guion, titulo: "La luciérnaga", canal: "Cuentos Luna", red: "tiktok" });
  assert.deepEqual(m1, m2);
  assert.equal(m1.titulos.length, 3);
  assert.ok(m1.hashtags.length <= 5 && m1.hashtags.every((h) => /^#[A-Za-z0-9]+$/.test(h)), m1.hashtags.join());
  assert.ok(m1.palabrasClave.includes("luciérnaga") || m1.palabrasClave.includes("bosque"));
  assert.ok(m1.titulos.every((t) => t.length <= 90));
  assert.ok(!palabrasClave("el la de que y").length);
  const largo = generarMetadatos({ guion: "palabra ".repeat(2000), titulo: "T".repeat(500), red: "youtube" });
  assert.ok(largo.titulos.every((t) => t.length <= 100) && largo.descripcion.length <= 5000);
  const n = normalizarMetadatos({ ...m1, hashtags: ["a b", "#ok", "#ok", ...Array(20).fill("x1")], titulos: ["  hola  "] });
  assert.ok(n.hashtags.length <= 5);
  assert.deepEqual(n.titulos, ["hola"]);
});

test("modo sencillo: las tres herramientas producen flujos válidos, deterministas y planificables", () => {
  const casos: [string, string][] = [
    ["historias", "Un cuento de noche sobre un zorro y la luna, vertical para TikTok, con música y voz narrada."],
    ["publicidad", "Anuncio elegante de café Aurora con oferta del 30%, formato horizontal para YouTube con título y hashtags."],
    ["creativa", "Animación minimal con la frase Mueve el ritmo, estilo neón en bucle, cuadrado."],
  ];
  for (const [h, d] of casos) {
    const a = proponerFlujo({ descripcion: d, herramienta: h as never, id: "prop", creadoEn: "t" });
    const b = proponerFlujo({ descripcion: d, herramienta: h as never, id: "prop", creadoEn: "t" });
    assert.deepEqual(a, b, "determinista");
    assert.deepEqual(cargarFlujo(guardarFlujo(a.flujo)), a.flujo, "el flujo propuesto pasa la validación estricta");
    assert.ok(a.flujo.nodos.some((n) => n.tipo === "animacion-2d") && a.flujo.nodos.some((n) => n.tipo === "exportacion"));
    assert.equal(a.plan.orden.length, a.flujo.nodos.length);
    assert.ok(a.avisos[0].includes("borrador"));
    assert.ok(!a.flujo.nodos.some((n) => /public|subir|enviar/.test(n.tipo)));
  }
  const hi = proponerFlujo({ descripcion: casos[0][1], herramienta: "historias", id: "p", creadoEn: "t" });
  assert.equal(hi.flujo.nodos.find((n) => n.tipo === "animacion-2d")!.parametros.formato, "9:16");
  assert.ok(hi.flujo.nodos.some((n) => n.tipo === "personajes"));
  assert.equal(hi.flujo.nodos.find((n) => n.tipo === "estilo")!.parametros.plantilla, "noche");
  const voz = hi.plan.nodos.find((n) => n.tipo === "voz")!;
  assert.equal(voz.estado, "bloqueado", "la voz se muestra bloqueada, no simulada");
  assert.ok(hi.avisos.some((x) => /TTS/.test(x)));
  const pu = proponerFlujo({ descripcion: casos[1][1], herramienta: "publicidad", id: "p", creadoEn: "t" });
  assert.equal(pu.flujo.nodos.find((n) => n.tipo === "animacion-2d")!.parametros.formato, "16:9");
  assert.ok(pu.flujo.nodos.some((n) => n.tipo === "metadatos"));
  const cr = proponerFlujo({ descripcion: casos[2][1], herramienta: "creativa", id: "p", creadoEn: "t" });
  assert.equal(cr.flujo.nodos.find((n) => n.tipo === "animacion-2d")!.parametros.formato, "1:1");
  const tres = proponerFlujo({ descripcion: "Intro en 3D con imágenes con IA", herramienta: "creativa", id: "p", creadoEn: "t" });
  assert.equal(tres.plan.nodos.find((n) => n.tipo === "animacion-3d")!.estado, "bloqueado");
  assert.equal(tres.plan.nodos.find((n) => n.tipo === "imagenes-ia")!.estado, "bloqueado");
  assert.throws(() => proponerFlujo({ descripcion: "  ", herramienta: "creativa", id: "p", creadoEn: "t" }), /Describe/);
  assert.throws(() => proponerFlujo({ descripcion: "x".repeat(2001), herramienta: "creativa", id: "p", creadoEn: "t" }), /demasiado larga/);
});

test("carpetas vigiladas: desactivadas por defecto, rutas dentro de raíces, permisos explícitos", () => {
  assert.equal(ESTADO_CARPETAS_VIGILADAS, "implementado-sin-validacion-real");
  const raices = ["/datos/entrada"];
  const c = crearConfigCarpeta("mi-carpeta", "/datos/entrada/guiones");
  assert.equal(c.activa, false);
  assert.deepEqual(c.permisos, { leer: false, escribirSalida: false });
  assert.equal(validarConfigCarpeta(c, raices).ok, true);
  const activa = { ...c, activa: true };
  assert.match(validarConfigCarpeta(activa, raices).errores.join(), /confirmación explícita/);
  assert.equal(validarConfigCarpeta({ ...activa, confirmadaPorUsuario: true, permisos: { leer: true, escribirSalida: false } }, raices).ok, true);
  for (const ruta of ["/etc", "/datos/entrada/../secreto", "relativa/x", "/datos/entrada2/x", "/datos/entrada\0/x", ""]) {
    assert.equal(rutaPermitida(ruta, raices), false, ruta);
    assert.equal(validarConfigCarpeta({ ...c, ruta }, raices).ok, false, ruta);
  }
  assert.equal(rutaPermitida("/datos/entrada", raices), true);
  assert.equal(validarConfigCarpeta(c, []).ok, false);
  assert.equal(validarConfigCarpeta({ ...c, permisos: { leer: true, escribirSalida: false, borrar: true } }, raices).ok, false);
  assert.equal(validarConfigCarpeta({ ...c, accion: "publicar" }, raices).ok, false);
  assert.equal(validarConfigCarpeta({ ...c, extensiones: [".exe"] }, raices).ok, false);
  assert.equal(validarConfigCarpeta({ ...c, extra: 1 }, raices).ok, false);
  assert.equal(validarConfigCarpeta(null, raices).ok, false);
});
