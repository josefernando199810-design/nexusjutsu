// Pruebas de mantenimiento/limpieza.ts sobre un ÁRBOL REAL en disco con todo lo protegido: solo cae lo permitido, nada fuera de las
// raíces, los enlaces no se siguen, una ubicación desconectada no se toca y la ejecución exige la huella de la vista previa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { ejecutarLimpieza, leerPartesProtegidas, planificarLimpieza, validarConfigLimpieza, type DepsLimpieza, type TrabajoDescartable } from "../../lib/lab/mantenimiento/limpieza.ts";

const AHORA = Date.parse("2026-12-04T12:00:00Z");
const HORA = 3_600_000;
async function archivo(ruta: string, bytes: number, antiguedadHoras: number) {
  await mkdir(join(ruta, ".."), { recursive: true });
  await writeFile(ruta, Buffer.alloc(bytes, 7));
  const t = new Date(AHORA - antiguedadHoras * HORA);
  await utimes(ruta, t, t);
}
async function listarTodo(raiz: string): Promise<string[]> {
  const salida: string[] = [];
  const rec = async (d: string) => { for (const e of await readdir(d, { withFileTypes: true })) { const r = join(d, e.name); salida.push(relative(raiz, r)); if (e.isDirectory()) await rec(r); } };
  await rec(raiz);
  return salida.sort();
}

async function construir() {
  const base = await mkdtemp(join(tmpdir(), "nx-limp-"));
  const datos = join(base, "datos"), ubA = join(base, "SSD-interno", "modelos"), ubB = join(base, "SSD-externo", "modelos"), fuera = join(base, "fuera");
  // ---- datos de Nexusjutsu
  await archivo(join(datos, "tablas", "usuarios.json"), 100, 500);
  await archivo(join(datos, "tablas", "trabajos.11111111-1111-1111-1111-111111111111.tmp"), 300, 48); // CAE
  await archivo(join(datos, "tablas", "reciente.22222222-2222-2222-2222-222222222222.tmp"), 300, 0.1); // reciente: se queda
  await archivo(join(datos, "workflows", "w1", "version.json"), 50, 500);
  await archivo(join(datos, "workflows", "w1", ".abc.tmp"), 40, 30); // CAE
  await archivo(join(datos, "cache", "miniaturas", "a.bin"), 1000, 72); await archivo(join(datos, "cache", "miniaturas", "b.bin"), 500, 72); // CAE (carpeta)
  await archivo(join(datos, "cache", "nueva.bin"), 200, 0.5); // reciente: se queda
  for (const p of [["adjuntos", "chat1", "foto.png"], ["subidas", "u1", "mi-archivo.png"], ["memoria-asistente", "memoria.json"], ["proyectos", "p1", "proyecto.json"], ["personajes", "heroe", "heroe.png"],
    ["carpetas-vigiladas", "reglas.json"], ["motion-biblioteca", "plantilla.json"], ["buscador.json"], ["descargas-modelos.json"], ["biblioteca", "aprobada.mp4"]]) await archivo(join(datos, ...p), 80, 900);
  await archivo(join(datos, "adjuntos", "chat1", "borrador.tmp"), 80, 900); // un .tmp FUERA de las carpetas permitidas: se queda
  await archivo(join(datos, "salidas", "u1", "t-fallido", "parcial.png"), 2000, 100); // CAE
  await archivo(join(datos, "salidas", "u1", "t-cancelado", "frames", "f1.png"), 1500, 100); // CAE
  await archivo(join(datos, "salidas", "u1", "t-ok", "final.mp4"), 3000, 100);
  await archivo(join(datos, "salidas", "u1", "t-aprobado", "final.mp4"), 3000, 100); // fallido pero con elemento en «Mis generaciones»
  await archivo(join(datos, "salidas", "u1", "t-reciente", "x.png"), 10, 0.2);
  await archivo(join(datos, "salidas", "u1", "t-ejecutando", "x.png"), 10, 100);
  await archivo(join(datos, "salidas", "u1", "sin-registro", "x.png"), 10, 100); // sin trabajo conocido: no se toca
  // ---- ubicación A (conectada)
  await archivo(join(ubA, "loras", "estilo.safetensors"), 5000, 900);
  await archivo(join(ubA, "checkpoints", "grande.safetensors"), 9000, 900);
  await archivo(join(ubA, "checkpoints", "grande.safetensors.part"), 4000, 72); // huérfano: CAE
  await archivo(join(ubA, "checkpoints", "viva.safetensors.part"), 6000, 72); // descarga pausada/reanudable: se queda
  await archivo(join(ubA, "checkpoints", "nuevo.safetensors.part"), 6000, 0.2); // descarga en curso (reciente): se queda
  await archivo(join(ubA, "loras", "sub", "temporal.tmp"), 70, 50); // CAE
  await archivo(join(ubA, ".nexusjutsu-ubicacion.json"), 150, 900);
  await archivo(join(ubA, "documento-personal.docx"), 900, 900);
  // ---- fuera de toda raíz + enlaces
  await archivo(join(fuera, "ajeno.part"), 123, 500); await archivo(join(fuera, "ajeno.tmp"), 123, 500); await archivo(join(fuera, "carpeta", "otro.part"), 77, 500);
  await symlink(fuera, join(ubA, "enlace-a-carpeta"));
  await symlink(join(ubA, "checkpoints", "grande.safetensors"), join(ubA, "checkpoints", "atajo.part")); // enlace .part → modelo real
  await symlink(fuera, join(datos, "cache", "enlace-cache"));
  // ---- ubicación B (desconectada) con residuos reales que NO deben tocarse
  await archivo(join(ubB, "x.safetensors.part"), 999, 500); await archivo(join(ubB, "y.tmp"), 999, 500);
  const trabajos: TrabajoDescartable[] = [
    { id: "t-fallido", ownerId: "u1", estado: "fallido", terminadoEn: new Date(AHORA - 100 * HORA).toISOString(), elementoId: null },
    { id: "t-cancelado", ownerId: "u1", estado: "cancelado", terminadoEn: new Date(AHORA - 100 * HORA).toISOString(), elementoId: null },
    { id: "t-ok", ownerId: "u1", estado: "completado", terminadoEn: new Date(AHORA - 100 * HORA).toISOString(), elementoId: "e1" },
    { id: "t-aprobado", ownerId: "u1", estado: "fallido", terminadoEn: new Date(AHORA - 100 * HORA).toISOString(), elementoId: "e2" },
    { id: "t-reciente", ownerId: "u1", estado: "fallido", terminadoEn: new Date(AHORA - 0.2 * HORA).toISOString(), elementoId: null },
    { id: "t-ejecutando", ownerId: "u1", estado: "ejecutando", terminadoEn: null, elementoId: null },
    { id: "../../evil", ownerId: "u1", estado: "fallido", terminadoEn: new Date(AHORA - 100 * HORA).toISOString(), elementoId: null },
    { id: "t-fantasma", ownerId: "..", estado: "fallido", terminadoEn: new Date(AHORA - 100 * HORA).toISOString(), elementoId: null },
  ];
  const deps: DepsLimpieza = {
    config: { activada: true, antiguedadMinHoras: 24 },
    raices: [
      { id: "datos", etiqueta: "Datos de Nexusjutsu", ruta: datos, tipo: "datos", conectada: true },
      { id: "ubA", etiqueta: "SSD interno", ruta: ubA, tipo: "ubicacion", conectada: true },
      { id: "ubB", etiqueta: "SSD externo", ruta: ubB, tipo: "ubicacion", conectada: false },
      { id: "ubC", etiqueta: "Carpeta en evaluación", ruta: join(base, "no-existe"), tipo: "ubicacion", conectada: null },
    ],
    partesProtegidas: () => [join(ubA, "checkpoints", "viva.safetensors.part")],
    trabajos: () => trabajos, ahora: () => AHORA,
  };
  return { base, datos, ubA, ubB, fuera, deps, trabajos, limpiar: () => rm(base, { recursive: true, force: true }) };
}

const ESPERADOS_DATOS = ["tablas/trabajos.11111111-1111-1111-1111-111111111111.tmp", "workflows/w1/.abc.tmp", "cache/miniaturas", "salidas/u1/t-fallido", "salidas/u1/t-cancelado"];
const ESPERADOS_UBA = ["checkpoints/grande.safetensors.part", "loras/sub/temporal.tmp"];

test("la vista previa lista SOLO lo permitido, con tamaños, y omite desconectadas e inaccesibles sin error", async () => {
  const t = await construir();
  try {
    const plan = await planificarLimpieza(t.deps);
    const rutas = plan.candidatos.map((c) => `${c.raizId}:${c.relativa}`).sort();
    assert.deepEqual(rutas, [...ESPERADOS_DATOS.map((r) => `datos:${r}`), ...ESPERADOS_UBA.map((r) => `ubA:${r}`)].sort());
    assert.equal(plan.totalBytes, 300 + 40 + 1500 + 2000 + 1500 + 4000 + 70);
    assert.equal(plan.candidatos.find((c) => c.relativa === "cache/miniaturas")!.bytes, 1500);
    assert.equal(plan.candidatos.find((c) => c.relativa === "cache/miniaturas")!.esDirectorio, true);
    assert.match(plan.huella, /^[0-9a-f]{64}$/);
    assert.deepEqual(plan.omitidas.map((o) => o.raizId).sort(), ["ubB", "ubC"]);
    assert.match(plan.omitidas.find((o) => o.raizId === "ubB")!.motivo, /desconectada/);
  } finally { await t.limpiar(); }
});

test("ejecutar con la huella de la vista previa borra solo lo previsto; todo lo protegido, los enlaces y lo ajeno quedan intactos", async () => {
  const t = await construir();
  try {
    const antes = { datos: await listarTodo(t.datos), ubA: await listarTodo(t.ubA), ubB: await listarTodo(t.ubB), fuera: await listarTodo(t.fuera) };
    const plan = await planificarLimpieza(t.deps);
    const res = await ejecutarLimpieza(t.deps, plan.huella);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.borrados, 7); assert.equal(res.bytesLiberados, plan.totalBytes); assert.deepEqual(res.omitidos, []);
    const despues = { datos: await listarTodo(t.datos), ubA: await listarTodo(t.ubA), ubB: await listarTodo(t.ubB), fuera: await listarTodo(t.fuera) };
    const desaparecidos = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
    // lo único que desaparece: lo previsto (y los hijos de las carpetas previstas)
    const raizDe = (r: string) => ESPERADOS_DATOS.some((e) => r === e || r.startsWith(`${e}/`)) || ESPERADOS_UBA.includes(r);
    assert.ok(desaparecidos(antes.datos, despues.datos).every(raizDe), `desaparecido de más en datos: ${desaparecidos(antes.datos, despues.datos).filter((x) => !raizDe(x))}`);
    assert.ok(desaparecidos(antes.ubA, despues.ubA).every(raizDe));
    assert.deepEqual(despues.ubB, antes.ubB, "la ubicación desconectada no se toca");
    assert.deepEqual(despues.fuera, antes.fuera, "nada fuera de las raíces");
    // protegidos explícitos
    for (const p of ["tablas/usuarios.json", "workflows/w1/version.json", "adjuntos/chat1/foto.png", "adjuntos/chat1/borrador.tmp", "subidas/u1/mi-archivo.png", "memoria-asistente/memoria.json", "proyectos/p1/proyecto.json", "personajes/heroe/heroe.png",
      "carpetas-vigiladas/reglas.json", "motion-biblioteca/plantilla.json", "biblioteca/aprobada.mp4", "salidas/u1/t-ok/final.mp4", "salidas/u1/t-aprobado/final.mp4", "salidas/u1/t-reciente/x.png", "salidas/u1/t-ejecutando/x.png", "salidas/u1/sin-registro/x.png",
      "cache/nueva.bin", "tablas/reciente.22222222-2222-2222-2222-222222222222.tmp", "descargas-modelos.json", "buscador.json"]) assert.ok(despues.datos.includes(p), `se borró algo protegido de datos: ${p}`);
    for (const p of ["loras/estilo.safetensors", "checkpoints/grande.safetensors", "checkpoints/viva.safetensors.part", "checkpoints/nuevo.safetensors.part", ".nexusjutsu-ubicacion.json", "documento-personal.docx"]) assert.ok(despues.ubA.includes(p), `se borró algo protegido de la ubicación: ${p}`);
    // enlaces: siguen siendo enlaces y sus destinos intactos
    assert.ok((await lstat(join(t.ubA, "enlace-a-carpeta"))).isSymbolicLink());
    assert.ok((await lstat(join(t.ubA, "checkpoints", "atajo.part"))).isSymbolicLink());
    assert.ok((await lstat(join(t.datos, "cache", "enlace-cache"))).isSymbolicLink());
    assert.ok(despues.fuera.includes("ajeno.part") && despues.fuera.includes("carpeta/otro.part"));
    // una segunda pasada ya no encuentra nada
    assert.equal((await planificarLimpieza(t.deps)).candidatos.length, 0);
  } finally { await t.limpiar(); }
});

test("sin huella válida, con huella vieja, desactivada o con cambios tras la vista previa: no se borra nada", async () => {
  const t = await construir();
  try {
    const antes = [...(await listarTodo(t.datos)), ...(await listarTodo(t.ubA))];
    const plan = await planificarLimpieza(t.deps);
    assert.deepEqual(await ejecutarLimpieza(t.deps, "x"), { ok: false, motivo: "Falta la confirmación de la vista previa." });
    assert.equal((await ejecutarLimpieza(t.deps, "0".repeat(64))).ok, false);
    const desactivada = { ...t.deps, config: { activada: false, antiguedadMinHoras: 24 } };
    const rd = await ejecutarLimpieza(desactivada, plan.huella);
    assert.equal(rd.ok, false); if (!rd.ok) assert.match(rd.motivo, /desactivada/);
    assert.ok((await planificarLimpieza(desactivada)).candidatos.length > 0, "la vista previa sí funciona desactivada");
    // aparece un residuo nuevo tras la vista previa
    await archivo(join(t.ubA, "otro.tmp"), 10, 100);
    const rc = await ejecutarLimpieza(t.deps, plan.huella);
    assert.equal(rc.ok, false); if (!rc.ok) assert.match(rc.motivo, /cambió desde la vista previa/);
    assert.deepEqual([...(await listarTodo(t.datos)), ...(await listarTodo(t.ubA))].filter((x) => x !== "otro.tmp"), antes, "no se borró nada");
  } finally { await t.limpiar(); }
});

test("antigüedad mínima configurable (con suelo de 1 h) y registro de descargas ilegible protege todos los .part", async () => {
  const t = await construir();
  try {
    const p24 = await planificarLimpieza(t.deps);
    const p200 = await planificarLimpieza({ ...t.deps, config: { activada: true, antiguedadMinHoras: 200 } });
    assert.equal(p200.candidatos.length, 0, "nada tiene 200 h");
    const p1 = await planificarLimpieza({ ...t.deps, config: { activada: true, antiguedadMinHoras: 1 } });
    assert.equal(p1.candidatos.length, p24.candidatos.length, "con 1 h entra lo mismo: lo más nuevo sigue siendo reciente (< 1 h)");
    const suelo = await planificarLimpieza({ ...t.deps, config: { activada: true, antiguedadMinHoras: 0 } });
    assert.equal(suelo.antiguedadMinHoras, 1, "0 h se sube a 1 h");
    assert.ok(!suelo.candidatos.some((c) => c.relativa.includes("reciente") || c.relativa === "cache/nueva.bin"));
    const todas = await planificarLimpieza({ ...t.deps, partesProtegidas: () => ["*"] });
    assert.ok(!todas.candidatos.some((c) => c.tipo === "parcial-huerfano")); assert.ok(todas.avisos.some((a) => /ningún \.part/.test(a)));
    assert.ok(todas.candidatos.some((c) => c.tipo === "temporal"), "los .tmp siguen entrando");
  } finally { await t.limpiar(); }
});

test("la raíz de un disco nunca se limpia y la configuración se valida", async () => {
  const t = await construir();
  try {
    const plan = await planificarLimpieza({ ...t.deps, raices: [{ id: "r", etiqueta: "Raíz", ruta: "/", tipo: "ubicacion", conectada: true }] });
    assert.equal(plan.candidatos.length, 0); assert.match(plan.omitidas[0].motivo, /raíz de un disco/);
  } finally { await t.limpiar(); }
  assert.deepEqual(validarConfigLimpieza({}).config, { activada: false, antiguedadMinHoras: 24 });
  assert.deepEqual(validarConfigLimpieza({ activada: "on", antiguedadMinHoras: "48" }).config, { activada: true, antiguedadMinHoras: 48 });
  const mal = validarConfigLimpieza({ antiguedadMinHoras: "0" }); assert.equal(mal.ok, false); assert.equal(mal.config.antiguedadMinHoras, 24);
  assert.equal(validarConfigLimpieza({ antiguedadMinHoras: 1.5 }).ok, false); assert.equal(validarConfigLimpieza({ antiguedadMinHoras: 99999 }).ok, false);
});

test("almacén de descargas unificado (formato real del núcleo) y antiguos: protege .part vivos, cerrojos .lock e ilegibles", async () => {
  const { crearNucleo } = await import("../../lib/descargas/nucleo.ts");
  const t = await construir();
  try {
    const db = join(t.datos, "db", "descargas.json");
    const nucleo = crearNucleo({ archivoEstado: db });
    const viva = join(t.ubA, "checkpoints", "reanudable.safetensors");
    await archivo(`${viva}.part`, 3000, 72); await archivo(join(t.ubA, "checkpoints", "etag.safetensors.part"), 3000, 72);
    await archivo(join(t.ubA, "checkpoints", "bloqueada.safetensors.part"), 3000, 72); await archivo(join(t.ubA, "checkpoints", "bloqueada.safetensors.lock"), 20, 72);
    await nucleo.seccion("laboratorio").guardar({ version: 1, registros: [{ id: "r1", rutaFinal: viva, estado: "pausada" }, { id: "r2", rutaFinal: join(t.ubA, "checkpoints", "grande.safetensors"), estado: "completada" }] });
    nucleo.fijarEtag(join(t.ubA, "checkpoints", "etag.safetensors"), "\"abc\"");
    await nucleo.seccion("modelos").guardar({ jobs: [{ modelId: "m", state: "done", downloadedBytes: 1, totalBytes: 1, error: null }] });
    await esperarArchivo(db);
    const prot = await leerPartesProtegidas([db, join(t.datos, "descargas-modelos.json-no-existe")]);
    assert.ok(prot.includes(`${viva}.part`) && !prot.includes("*"));
    const dep = { ...t.deps, partesProtegidas: () => leerPartesProtegidas([db]) };
    const rutas = (await planificarLimpieza(dep)).candidatos.map((c) => c.relativa);
    assert.ok(rutas.includes("checkpoints/grande.safetensors.part"), "el .part de un registro completado sigue siendo huérfano");
    for (const p of ["reanudable.safetensors.part", "etag.safetensors.part", "bloqueada.safetensors.part"]) assert.ok(!rutas.includes(`checkpoints/${p}`), `protegido: ${p}`);
    // un trabajo del administrador de modelos sin terminar (no se sabe su ruta): se protegen todos los .part
    await nucleo.seccion("modelos").guardar({ jobs: [{ modelId: "m", state: "downloading", downloadedBytes: 1, totalBytes: 9, error: null }] });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await leerPartesProtegidas([db]), ["*"]);
    // existe pero ilegible: todos
    await writeFile(db, "{no es json");
    assert.deepEqual(await leerPartesProtegidas([db]), ["*"]);
    assert.ok(!(await planificarLimpieza({ ...t.deps, partesProtegidas: () => leerPartesProtegidas([db]) })).candidatos.some((c) => c.tipo === "parcial-huerfano"));
    // formato antiguo (registros en la raíz)
    const viejo = join(t.datos, "descargas-modelos.json");
    await writeFile(viejo, JSON.stringify({ version: 1, registros: [{ rutaFinal: viva, estado: "fallida" }] }));
    assert.deepEqual(await leerPartesProtegidas([viejo]), [`${viva}.part`]);
  } finally { await t.limpiar(); }
});
async function esperarArchivo(ruta: string) {
  const { esperarCondicion } = await import("./ayudantes/esperar.ts");
  const { readFile } = await import("node:fs/promises");
  await esperarCondicion("almacén escrito", async () => (await readFile(ruta, "utf8").catch(() => "")).includes('"modelos"'), 10_000, 25);
}
