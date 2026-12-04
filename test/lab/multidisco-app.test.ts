// Pruebas de la aplicación con varios discos (pantalla «Modelos y LoRA» → Ubicaciones, escaneo, desconexión, cola y ComfyUI).
// REAL en disco (Linux, carpetas temporales): un «disco» es una carpeta que se renombra para simular que se desconecta o cambia de
// letra (la inyección `candidatas` indica dónde ha reaparecido). SIMULADO: Windows, SSD reales y ComfyUI (servidor falso por fetch).
// Sin verificar: unidades extraíbles reales, `vol`/PowerShell reales, ComfyUI real leyendo extra_model_paths.yaml.
import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rename, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clienteComfy, fijarClasificadorErrorDisco } from "../../lib/lab/app/ejecutores/comfy.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { guardarRaicesAdicionales, raicesEfectivas, tablaRecursos } from "../../lib/lab/app/paginas/modelos.ts";
import { ErrorUbicacionDesconectada } from "../../lib/lab/modelos/desconexion.ts";
import { MARCADOR } from "../../lib/lab/modelos/ubicaciones.ts";
import { escribirSafetensors, type TensorDef } from "./modelos-ayuda.ts";

const esPosix = process.platform !== "win32";
const t = (nombre: string, shape: number[] = [16, 640]): TensorDef => ({ nombre, dtype: "F16", shape });
const LORA: TensorDef[] = [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight"), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight", [640, 16])];
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const existe = (p: string) => access(p).then(() => true, () => false);

type Arranque = Awaited<ReturnType<typeof arrancar>>;
async function arrancar(datos: string, extra: Parameters<typeof crearServicios>[0] extends infer O ? Partial<O> : never = {}) {
  const s = await crearServicios({ datos, motor: { cacheMs: 0 }, vigilarUbicaciones: false, ...extra });
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  return { s, srv, base, cerrar: () => new Promise<void>((r) => srv.close(() => r())) };
}
type U = { cookie: string; csrf: string; id: string };
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<U> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  const x = (await s.sesiones.deToken(token))!;
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: x.csrf, id: (x as unknown as { usuario?: { id: string } }).usuario?.id ?? nombre };
}
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, datos: Record<string, string> = {}) => {
  const f = new URLSearchParams({ _csrf: u.csrf, ...datos });
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};
/** Texto del aviso (cookie flash) de una redirección. */
const flash = (r: Response): string => { const c = r.headers.get("set-cookie") ?? ""; const m = /nx_flash=([^;]*)/.exec(c); try { return m ? (JSON.parse(decodeURIComponent(m[1])) as { texto: string }).texto : ""; } catch { return ""; } };
async function esperarHash(base: string, u: U) {
  const fin = Date.now() + 8000;
  for (;;) {
    const e = (await (await get(base, u, "/api/modelos/estado")).json()) as { activo: boolean; pendientes: number };
    if (!e.activo && e.pendientes === 0) return;
    if (Date.now() > fin) throw new Error("el hash no terminó");
    await espera(30);
  }
}
async function hasta<T>(f: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T> {
  const fin = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > fin) throw new Error("tiempo agotado esperando"); await espera(20); }
}

/** Dos «discos»: interno (con una copia idéntica del LoRA) y SSD externo (otra copia + un LoRA propio). */
async function discos() {
  const datos = await mkdtemp(join(tmpdir(), "nx-md-datos-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-md-discos-")));
  const interno = join(base, "interno"), ssd = join(base, "ssd");
  await mkdir(join(interno, "loras"), { recursive: true }); await mkdir(join(ssd, "loras"), { recursive: true });
  await escribirSafetensors(join(interno, "loras", "estilo.safetensors"), LORA, { ss_base_model_version: "sdxl_base_v1-0" });
  await escribirSafetensors(join(ssd, "loras", "estilo-copia.safetensors"), LORA, { ss_base_model_version: "sdxl_base_v1-0" });
  await escribirSafetensors(join(ssd, "loras", "solo-ssd.safetensors"), [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_q.lora_down.weight"), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_q.lora_up.weight", [640, 16])], { ss_base_model_version: "sdxl_base_v1-0" });
  return { datos, base, interno, ssd };
}
const registro = async (a: Arranque, admin: U, o: { ruta: string; etiqueta: string; tipo: string; marcador?: boolean; soloLectura?: boolean }) =>
  post(a.base, admin, "/modelos/ubicaciones/anadir", { ruta: o.ruta, etiqueta: o.etiqueta, tipo: o.tipo, ...(o.marcador ? { marcador: "1" } : {}), ...(o.soloLectura ? { soloLectura: "1" } : {}) });

test("REAL: pantalla de ubicaciones solo para administración; alta con marcador confirmado, solo lectura sin marcador; escaneo liga cada modelo a su ubicación (id + ruta relativa)", async () => {
  if (!esPosix) return;
  const d = await discos();
  const evalu = join(d.base, "evaluacion"); await mkdir(evalu);
  await escribirSafetensors(join(evalu, "prueba.safetensors"), LORA);
  const a = await arrancar(d.datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    const inv = await sesion(a.s, "invitado", "guest");
    // Invitado: 404 en TODA la superficie nueva (GET y POST).
    for (const r of ["/modelos/ubicaciones", "/modelos/ubicaciones/extra_model_paths.yaml", "/modelos/ubicaciones/forge-neo.txt"]) assert.equal((await get(a.base, inv, r)).status, 404, r);
    for (const r of ["/modelos/ubicaciones/anadir", "/modelos/ubicaciones/comprobar", "/modelos/ubicaciones/migrar", "/modelos/ubicaciones/comfy/escribir", "/modelos/ubicaciones/ubi-x/editar", "/modelos/ubicaciones/ubi-x/marcador", "/modelos/ubicaciones/ubi-x/reasociar", "/modelos/ubicaciones/ubi-x/quitar", "/modelos/rec-x/verificar"]) {
      assert.equal((await post(a.base, inv, r, { ruta: d.interno, etiqueta: "x", tipo: "interna", marcador: "1" })).status, 404, r);
    }
    assert.equal((await a.s.ubicaciones.listar()).length, 0, "un invitado no puede crear nada");
    assert.equal((await get(a.base, admin, "/modelos/ubicaciones")).status, 200);
    // Alta con validación de ruta (reglas de raices.ts): relativa, UNC, «C:foo», inexistente.
    for (const mala of ["relativa/x", "\\\\srv\\share", "C:foo", join(d.base, "no-existe")]) assert.match(flash(await registro(a, admin, { ruta: mala, etiqueta: "x", tipo: "interna" })), /./, mala);
    assert.equal((await a.s.ubicaciones.listar()).length, 0);
    // Alta: marcador solo con confirmación.
    const r1 = await registro(a, admin, { ruta: d.interno, etiqueta: "Interno", tipo: "interna" });
    assert.equal(r1.status, 303); assert.equal(await existe(join(d.interno, MARCADOR)), false, "sin confirmar no se escribe nada");
    const r2 = await registro(a, admin, { ruta: d.ssd, etiqueta: "SSD externo", tipo: "externa", marcador: true });
    assert.match(flash(r2), /marcador escrito/); assert.equal(await existe(join(d.ssd, MARCADOR)), true);
    const mk = JSON.parse(await readFile(join(d.ssd, MARCADOR), "utf8")) as Record<string, string>;
    assert.match(mk.uuid, /^[0-9a-f-]{36}$/); assert.equal(mk.etiqueta, "SSD externo"); assert.ok(mk.creado);
    await registro(a, admin, { ruta: evalu, etiqueta: "Evaluación", tipo: "evaluacion", soloLectura: true, marcador: true });
    assert.equal(await existe(join(evalu, MARCADOR)), false, "el marcador NO se escribe en solo lectura");
    assert.match(flash(await registro(a, admin, { ruta: d.ssd, etiqueta: "otra vez", tipo: "externa" })), /ya está registrada/);
    const ubics = await a.s.ubicaciones.listar();
    assert.deepEqual(ubics.map((u) => [u.etiqueta, u.prioridad, u.soloLectura, u.uuid !== null]), [["Interno", 10, false, false], ["SSD externo", 20, false, true], ["Evaluación", 30, true, false]]);
    // «Crear marcador» posterior: exige confirmación.
    const interno = ubics[0];
    assert.match(flash(await post(a.base, admin, `/modelos/ubicaciones/${interno.id}/marcador`)), /confirmación/);
    assert.equal(await existe(join(d.interno, MARCADOR)), false);
    assert.match(flash(await post(a.base, admin, `/modelos/ubicaciones/${interno.id}/marcador`, { confirmo: "1" })), /Marcador escrito/);
    // Las raíces efectivas incluyen las ubicaciones conectadas (y la clave antigua sigue siendo la primera).
    await a.s.guardarAjustes({ carpetaModelos: d.interno });
    assert.deepEqual(await raicesEfectivas(a.s), [d.interno, d.ssd, evalu]);
    // Escaneo: cada recurso queda ligado a su ubicación con ruta RELATIVA.
    assert.equal((await post(a.base, admin, "/modelos/escanear")).status, 303);
    await esperarHash(a.base, admin);
    const filas = await tablaRecursos(a.s).list();
    const por = (n: string) => filas.find((f) => f.nombreArchivo === n)!;
    assert.equal(filas.length, 4);
    assert.equal(por("estilo.safetensors").ubicacionId, interno.id); assert.equal(por("estilo.safetensors").rutaRelativa, join("loras", "estilo.safetensors"));
    assert.equal(por("estilo-copia.safetensors").ubicacionId, ubics[1].id); assert.equal(por("prueba.safetensors").ubicacionId, ubics[2].id);
    assert.equal(por("estilo.safetensors").sha256Calculado, por("estilo-copia.safetensors").sha256Calculado, "copia idéntica en otro disco");
    // La pantalla principal y la de ubicaciones.
    const h = await (await get(a.base, admin, "/modelos")).text();
    assert.match(h, /Ubicaciones de modelos \(multidisco\)/); assert.match(h, /Conectada/); assert.match(h, /Disponible/);
    const u = await (await get(a.base, admin, "/modelos/ubicaciones")).text();
    for (const x of [/Comprobar conexión ahora/, /SSD externo/, /Solo lectura/, /GiB/, /Biblioteca compartida con ComfyUI/, /Forge Neo/, /LoRA ↔ base compatible/, /Nada se propone para borrar/, /Sin base/, /Verificado en el código/, /Antes de descargar/]) assert.match(u, x);
    assert.doesNotMatch(u, /Evaluación<\/strong>[\s\S]{0,40}extra_model/, "evaluación no se expone a ComfyUI por defecto");
    // Editar: etiqueta, tipo, prioridad y solo lectura.
    assert.match(flash(await post(a.base, admin, `/modelos/ubicaciones/${ubics[1].id}/editar`, { etiqueta: "SSD 233,65 GiB", tipo: "externa", prioridad: "5", soloLectura: "" })), /actualizada/);
    assert.equal((await a.s.ubicaciones.obtener(ubics[1].id))?.prioridad, 5);
    assert.match(flash(await post(a.base, admin, `/modelos/ubicaciones/${ubics[1].id}/editar`, { etiqueta: "x", tipo: "inventado", prioridad: "5" })), /tipo/i);
    assert.match(flash(await post(a.base, admin, `/modelos/ubicaciones/${ubics[1].id}/editar`, { etiqueta: "x", tipo: "externa", prioridad: "99999" })), /prioridad/i);
    await post(a.base, admin, `/modelos/ubicaciones/${ubics[1].id}/editar`, { etiqueta: "SSD externo", tipo: "externa", prioridad: "20" });
  } finally { await a.cerrar(); }
});

test("REAL: desconexión del SSD → modelos «desconectado» (no faltantes ni borrados), continuidad con la copia interna idéntica, y al reconectar vuelven; cambio de letra → reasociación automática", async () => {
  if (!esPosix) return;
  const d = await discos();
  let ssdActual = d.ssd; // dónde «está» ahora el SSD (la inyección de candidatas lo dice, como las otras letras de Windows)
  const a = await arrancar(d.datos, { ubicaciones: { candidatas: async () => [ssdActual] } });
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await registro(a, admin, { ruta: d.interno, etiqueta: "Interno", tipo: "interna", marcador: true });
    await registro(a, admin, { ruta: d.ssd, etiqueta: "SSD externo", tipo: "externa", marcador: true });
    await post(a.base, admin, "/modelos/escanear"); await esperarHash(a.base, admin);
    const sm = a.s.modelosMultidisco;
    const filas = await tablaRecursos(a.s).list();
    const copia = filas.find((f) => f.nombreArchivo === "estilo-copia.safetensors")!, solo = filas.find((f) => f.nombreArchivo === "solo-ssd.safetensors")!, int = filas.find((f) => f.nombreArchivo === "estilo.safetensors")!;
    assert.ok(solo.sha256Calculado);
    // Todo conectado: pedir la copia del SSD entrega la interna (misma huella, mayor prioridad).
    const r0 = await sm.resolverModelo(copia.id);
    assert.ok(r0.ok && r0.registro.id === int.id && r0.esCopia && r0.rutaAbsoluta === join(d.interno, "loras", "estilo.safetensors"));
    // Se desconecta el SSD.
    const fuera = join(d.base, "ssd-desenchufado");
    await rename(d.ssd, fuera); ssdActual = join(d.base, "no-existe-aun");
    const c = await post(a.base, admin, "/modelos/ubicaciones/comprobar");
    assert.match(flash(c), /1 no conectadas/);
    const ub = (await a.s.ubicaciones.listar()).find((u) => u.etiqueta === "SSD externo")!;
    assert.equal(a.s.ubicaciones.ultimoEstado(ub.id)?.estado, "desconectada");
    const tras = await tablaRecursos(a.s).list();
    const sTras = tras.find((f) => f.id === solo.id)!;
    assert.equal(sTras.inventory, "faltante"); assert.equal(sTras.desconectado, true); assert.equal(sTras.usage, solo.usage, "el uso no cambia"); assert.match(sTras.inventarioMotivo, /disco «SSD externo» no está conectado/);
    assert.equal(tras.find((f) => f.id === int.id)!.inventory, "instalado", "lo interno sigue disponible");
    assert.equal(await existe(join(fuera, "loras", "solo-ssd.safetensors")), true, "nada se borró ni se movió");
    const h = await (await get(a.base, admin, "/modelos")).text();
    assert.match(h, /Desconectado/); assert.match(h, /Desconectada/); assert.match(h, /no está conectado/);
    const ficha = await (await get(a.base, admin, `/modelos/${solo.id}`)).text();
    assert.match(ficha, /Disponibilidad \(multidisco\)/); assert.match(ficha, /No hay copia utilizable: El disco «SSD externo» no está conectado/);
    // Continuidad: la copia del SSD se resuelve a la interna; el modelo exclusivo del SSD da el motivo.
    const r1 = await sm.resolverModelo(copia.id);
    assert.ok(r1.ok && r1.registro.id === int.id);
    const r2 = await sm.resolverModelo(solo.id);
    assert.ok(!r2.ok && r2.estado === "desconectado" && /disco «SSD externo» no está conectado/.test(r2.motivo));
    // Reescanear con el disco fuera NO marca faltantes ni borra: solo avisa.
    const e = await post(a.base, admin, "/modelos/escanear");
    assert.equal(e.status, 303); await esperarHash(a.base, admin);
    assert.match(flash(e), /Escaneo terminado/);
    const trasEscaneo = (await tablaRecursos(a.s).list()).find((f) => f.id === solo.id)!;
    assert.equal(trasEscaneo.desconectado, true); assert.equal(trasEscaneo.danado ?? null, null, "nunca dañado por desconexión");
    // El disco reaparece en OTRA «letra» (otra ruta): se reasocia por el marcador y se avisa; los modelos vuelven.
    const nueva = join(d.base, "ssd-letra-f");
    await rename(fuera, nueva); ssdActual = nueva;
    const c2 = await post(a.base, admin, "/modelos/ubicaciones/comprobar");
    assert.match(flash(c2), /SSD externo.*ssd-letra-f.*marcador/);
    const ub2 = (await a.s.ubicaciones.obtener(ub.id))!;
    assert.equal(ub2.ruta, nueva); assert.equal(ub2.reasociada?.de, d.ssd);
    const vueltos = (await tablaRecursos(a.s).list()).find((f) => f.id === solo.id)!;
    assert.equal(vueltos.inventory, "instalado"); assert.equal(vueltos.desconectado, false);
    const r3 = await sm.resolverModelo(solo.id);
    assert.ok(r3.ok && r3.rutaAbsoluta === join(nueva, "loras", "solo-ssd.safetensors"), "la ruta relativa se recompone con la nueva ubicación");
    const u = await (await get(a.base, admin, "/modelos/ubicaciones")).text();
    assert.match(u, /Reasociada/);
    // Quitar del registro: ningún archivo se borra; sus modelos quedan desconectados.
    assert.match(flash(await post(a.base, admin, `/modelos/ubicaciones/${ub.id}/quitar`)), /no se borró ningún archivo/);
    assert.equal(await existe(join(nueva, "loras", "solo-ssd.safetensors")), true); assert.equal(await existe(join(nueva, MARCADOR)), true);
    assert.equal((await tablaRecursos(a.s).list()).find((f) => f.id === solo.id)!.inventory, "faltante");
    // Verificación manual de un modelo dañado: truncado real → «Dañado» (y solo entonces).
    const rutaInt = join(d.interno, "loras", "estilo.safetensors");
    await truncate(rutaInt, (await stat(rutaInt)).size - 3);
    assert.match(flash(await post(a.base, admin, `/modelos/${int.id}/verificar`)), /Dañado/);
    assert.match(String((await tablaRecursos(a.s).get(int.id))?.danado), /truncado/i);
    assert.match(await (await get(a.base, admin, "/modelos")).text(), /Dañado/);
  } finally { await a.cerrar(); }
});

test("REAL: migración de «Otras carpetas de modelos» a ubicaciones (sin perder la clave antigua) y enlace desde Configuración", async () => {
  if (!esPosix) return;
  const d = await discos();
  const a = await arrancar(d.datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await a.s.guardarAjustes({ carpetaModelos: d.interno });
    await guardarRaicesAdicionales(a.s, d.ssd);
    assert.deepEqual(await raicesEfectivas(a.s), [d.interno, d.ssd]);
    const cfg = await (await get(a.base, admin, "/configuracion")).text();
    assert.match(cfg, /href="\/modelos\/ubicaciones"/); assert.match(cfg, /carpetasModelosExtra/);
    assert.match(await (await get(a.base, admin, "/modelos/ubicaciones")).text(), /Carpetas heredadas de Configuración/);
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/migrar", { tipo: "externa" })), /Migradas 1/);
    assert.equal(await existe(join(d.ssd, MARCADOR)), false, "migrar no escribe marcadores");
    assert.deepEqual((await a.s.ubicaciones.listar()).map((u) => [u.ruta, u.tipo]), [[d.ssd, "externa"]]);
    assert.deepEqual(await raicesEfectivas(a.s), [d.interno, d.ssd], "mismas raíces efectivas tras migrar (la clave antigua sigue primera)");
    assert.doesNotMatch(await (await get(a.base, admin, "/modelos/ubicaciones")).text(), /Carpetas heredadas de Configuración/);
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/migrar", { tipo: "externa" })), /No hay carpetas heredadas/);
  } finally { await a.cerrar(); }
});

test("REAL: biblioteca compartida: vista previa, descarga y escritura de extra_model_paths.yaml con confirmación y copia .bak; Forge Neo por descarga", async () => {
  if (!esPosix) return;
  const d = await discos();
  const comfy = join(d.base, "ComfyUI"); await mkdir(comfy); await writeFile(join(comfy, "main.py"), "# comfy");
  const a = await arrancar(d.datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await registro(a, admin, { ruta: d.interno, etiqueta: "Interno", tipo: "interna" });
    await registro(a, admin, { ruta: d.ssd, etiqueta: "SSD externo", tipo: "externa" });
    await post(a.base, admin, "/modelos/escanear"); await esperarHash(a.base, admin);
    const y = await get(a.base, admin, "/modelos/ubicaciones/extra_model_paths.yaml");
    assert.equal(y.status, 200); assert.match(y.headers.get("content-disposition") ?? "", /extra_model_paths\.yaml/);
    const yaml = await y.text();
    assert.ok(yaml.includes(JSON.stringify(join(d.interno, "loras")).slice(1, -1)), "carpeta de LoRA del disco interno"); assert.match(yaml, /loras: /);
    const fg = await (await get(a.base, admin, "/modelos/ubicaciones/forge-neo.txt")).text();
    assert.match(fg, /--lora-dirs/); assert.match(fg, /COMMANDLINE_ARGS/);
    // Sin confirmar: nada se escribe.
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/comfy/escribir", { carpeta: comfy })), /confirmación/);
    assert.equal(await existe(join(comfy, "extra_model_paths.yaml")), false);
    // Confirmado: se crea. Con uno del usuario ya existente: se guarda .bak y se avisa.
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/comfy/escribir", { carpeta: comfy, confirmo: "1" })), /creado/);
    assert.equal(await readFile(join(comfy, "extra_model_paths.yaml"), "utf8"), yaml);
    await writeFile(join(comfy, "extra_model_paths.yaml"), "# configuración propia del usuario\n");
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/comfy/escribir", { carpeta: comfy, confirmo: "1" })), /actualizado.*\.bak/);
    assert.equal(await readFile(join(comfy, "extra_model_paths.yaml.bak"), "utf8"), "# configuración propia del usuario\n");
    assert.deepEqual((await readdir(comfy)).sort(), ["extra_model_paths.yaml", "extra_model_paths.yaml.bak", "main.py"]);
    // Carpeta que no es ComfyUI: se rechaza.
    assert.match(flash(await post(a.base, admin, "/modelos/ubicaciones/comfy/escribir", { carpeta: d.base, confirmo: "1" })), /main\.py/);
  } finally { await a.cerrar(); }
});

test("REAL cola: trabajo con un modelo de un disco desconectado → «pendiente-validacion» con el motivo; copia idéntica interna = continuidad; fallo de disco a mitad = «ubicación desconectada» sin marcar dañado", async () => {
  if (!esPosix) return;
  const d = await discos();
  const llamadas: unknown[] = [];
  let alEjecutar: (() => Promise<void>) | null = null;
  const fake: Ejecutor = {
    async disponible() { return null; },
    validar: (p) => p,
    async ejecutar(tr) { llamadas.push(tr.parametros); if (alEjecutar) await alEjecutar(); return []; },
  };
  let ssdActual = d.ssd;
  const a = await arrancar(d.datos, { ejecutores: () => ({ "crear-imagen": fake }), recursos: false, arbitro: false, ubicaciones: { candidatas: async () => [ssdActual] } });
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await registro(a, admin, { ruta: d.interno, etiqueta: "Interno", tipo: "interna" });
    await registro(a, admin, { ruta: d.ssd, etiqueta: "SSD externo", tipo: "externa", marcador: true });
    await post(a.base, admin, "/modelos/escanear"); await esperarHash(a.base, admin);
    const filas = await tablaRecursos(a.s).list();
    const copia = filas.find((f) => f.nombreArchivo === "estilo-copia.safetensors")!, solo = filas.find((f) => f.nombreArchivo === "solo-ssd.safetensors")!, int = filas.find((f) => f.nombreArchivo === "estilo.safetensors")!;
    const actor = { id: admin.id, rol: "admin" as const };
    const fuera = join(d.base, "ssd-fuera");
    await rename(d.ssd, fuera); ssdActual = join(d.base, "nada");
    // 1) Modelo exclusivo del SSD desconectado: pendiente-validacion con motivo claro; el ejecutor ni se llama.
    const t1 = await a.s.trabajos.encolar(actor, { tipo: "crear-imagen", titulo: "con SSD fuera", parametros: { modeloId: solo.id } });
    const p1 = await hasta(async () => { const x = await a.s.almacenes.trabajos.get(t1.id); return x && x.estado !== "en-cola" && x.estado !== "ejecutando" ? x : null; });
    assert.equal(p1.estado, "pendiente-validacion"); assert.match(p1.mensaje ?? "", /disco «SSD externo» no está conectado/); assert.equal(llamadas.length, 0);
    // 2) Continuidad: el modelo del SSD tiene copia IDÉNTICA interna → se ejecuta con la interna.
    const t2 = await a.s.trabajos.encolar(actor, { tipo: "crear-imagen", titulo: "copia interna", parametros: { modeloId: copia.id, prompt: "x" } });
    const p2 = await hasta(async () => { const x = await a.s.almacenes.trabajos.get(t2.id); return x && ["completado", "fallido", "pendiente-validacion"].includes(x.estado) ? x : null; });
    assert.equal(p2.estado, "completado"); assert.deepEqual(llamadas[0], { modeloId: int.id, prompt: "x" });
    // 3) El disco vuelve y el trabajo pendiente se reintenta con normalidad.
    await rename(fuera, d.ssd); ssdActual = d.ssd;
    await post(a.base, admin, "/modelos/ubicaciones/comprobar");
    await a.s.trabajos.reintentar(actor, t1.id);
    const p3 = await hasta(async () => { const x = await a.s.almacenes.trabajos.get(t1.id); return x && ["completado", "fallido", "pendiente-validacion"].includes(x.estado) ? x : null; });
    assert.equal(p3.estado, "completado"); assert.equal((llamadas[1] as { modeloId: string }).modeloId, solo.id);
    // 4) El disco se desconecta DURANTE la ejecución: el error de E/S se clasifica como ubicación desconectada, no como fallo/daño.
    alEjecutar = async () => { await rename(d.ssd, fuera); ssdActual = join(d.base, "nada"); throw new Error("OSError: [Errno 5] Input/output error: 'solo-ssd.safetensors'"); };
    const t4 = await a.s.trabajos.encolar(actor, { tipo: "crear-imagen", titulo: "se desconecta", parametros: { modeloId: solo.id } });
    const p4 = await hasta(async () => { const x = await a.s.almacenes.trabajos.get(t4.id); return x && ["completado", "fallido", "pendiente-validacion"].includes(x.estado) ? x : null; });
    assert.equal(p4.estado, "fallido"); assert.match(p4.mensaje ?? "", /^Ubicación desconectada: el disco «SSD externo» no está conectado.*El modelo no está dañado/);
    const rec = (await tablaRecursos(a.s).get(solo.id))!;
    assert.equal(rec.danado ?? null, null, "no se marca dañado"); assert.equal(rec.rechazado, null);
    assert.equal(rec.inventory, "faltante"); assert.equal(rec.desconectado, true, "queda registrado como desconectado, no como roto");
    assert.equal(await existe(join(fuera, "loras", "solo-ssd.safetensors")), true);
    // 5) Un error ajeno (OOM) sigue siendo un fallo normal, aunque haya un disco fuera.
    alEjecutar = async () => { throw new Error("CUDA out of memory"); };
    const t5 = await a.s.trabajos.encolar(actor, { tipo: "crear-imagen", titulo: "oom", parametros: { modeloId: int.id } });
    const p5 = await hasta(async () => { const x = await a.s.almacenes.trabajos.get(t5.id); return x && ["completado", "fallido", "pendiente-validacion"].includes(x.estado) ? x : null; });
    assert.equal(p5.estado, "fallido"); assert.match(p5.mensaje ?? "", /CUDA out of memory/);
  } finally { await a.cerrar(); }
});

test("SIMULADO ComfyUI: el gancho de comfy.ts reclasifica un ENOENT/EIO del texto de ComfyUI como «ubicación desconectada» solo si la unidad ya no está; otros errores no cambian", async () => {
  if (!esPosix) return;
  const d = await discos();
  const a = await arrancar(d.datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await registro(a, admin, { ruta: d.ssd, etiqueta: "SSD externo", tipo: "externa", marcador: true });
    const grafo = { "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "x.safetensors" } } };
    const ejecutar = async (mensaje: string) => {
      const f = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith("/prompt")) return new Response(JSON.stringify({ prompt_id: "p1" }), { status: 200 });
        if (u.includes("/history/p1")) return new Response(JSON.stringify({ p1: { status: { status_str: "error", messages: [["execution_error", { node_id: "1", node_type: "CheckpointLoaderSimple", exception_message: mensaje }]] }, outputs: {} } }), { status: 200 });
        return new Response("{}", { status: 404 });
      }) as typeof fetch;
      return clienteComfy("http://127.0.0.1:8188", f, { ws: false, sondeoMs: 5 }).ejecutar(grafo, { senal: new AbortController().signal, progreso: () => {} });
    };
    // Con el SSD conectado, un ENOENT que cita su ruta es un archivo realmente ausente: fallo normal.
    await assert.rejects(ejecutar(`[Errno 2] No such file or directory: '${join(d.ssd, "loras", "x.safetensors")}'`), (e: Error) => !(e instanceof ErrorUbicacionDesconectada) && /Error de ejecución en nodo 1/.test(e.message));
    // Con el SSD fuera: ENOENT citando su ruta y EIO → ubicación desconectada.
    const fuera = join(d.base, "ssd-fuera"); await rename(d.ssd, fuera);
    await assert.rejects(ejecutar(`[Errno 2] No such file or directory: '${join(d.ssd, "loras", "x.safetensors")}'`), (e: Error) => e instanceof ErrorUbicacionDesconectada && e.etiqueta === "SSD externo" && /no está dañado/.test(e.message));
    await assert.rejects(ejecutar("OSError: [Errno 5] Input/output error"), (e: Error) => e instanceof ErrorUbicacionDesconectada && e.codigo === "EIO");
    // Un ENOENT de OTRA ruta (no del SSD) o un error ajeno no se reclasifican.
    await assert.rejects(ejecutar("[Errno 2] No such file or directory: '/otra/cosa.safetensors'"), (e: Error) => !(e instanceof ErrorUbicacionDesconectada));
    await assert.rejects(ejecutar("CUDA out of memory"), (e: Error) => !(e instanceof ErrorUbicacionDesconectada) && /CUDA/.test(e.message));
    // Gancho explícito: sin clasificador, el error pasa tal cual (y la clase base no cambia el contrato).
    fijarClasificadorErrorDisco(null);
    await assert.rejects(ejecutar("OSError: [Errno 5] Input/output error"), (e: Error) => !(e instanceof ErrorUbicacionDesconectada));
  } finally { fijarClasificadorErrorDisco(null); await a.cerrar(); }
});
