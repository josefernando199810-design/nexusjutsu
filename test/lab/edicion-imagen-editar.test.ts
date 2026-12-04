import test from "node:test";
import assert from "node:assert/strict";
import { argsLienzoOutpaint, argsPegar, argsRecortarYEscalar, cajaDeMascara, calcularRecorte, estimarMemoriaEdicion, mascaraDePegado, pegarConMascara, planificarOutpaint, validarEdicion, type Rgb } from "../../lib/lab/edicion/imagen-editar.ts";
import { agregarVersion, crearHistorial, deshacer, puedeDeshacer, puedeRehacer, rehacer, rutaActual, sha256, verificarIntegridad, versionActual, type Historial } from "../../lib/lab/edicion/imagen-historial.ts";
import { newRaster, rasterRect } from "../../lib/lab/edicion/mascaras.ts";

test("caja de máscara y máscara vacía", () => {
  const m = rasterRect(100, 80, { x: 0.2, y: 0.25, w: 0.3, h: 0.5 });
  assert.deepEqual(cajaDeMascara(m), { x: 20, y: 20, w: 30, h: 40 });
  assert.equal(cajaDeMascara(newRaster(10, 10)), null);
});
test("recorte: margen, límites, múltiplos del modelo", () => {
  const p = calcularRecorte(1000, 800, { x: 400, y: 300, w: 100, h: 80 }, "sdxl");
  assert.ok(!("error" in p));
  if ("error" in p) return;
  assert.ok(p.recorte.x < 400 && p.recorte.y < 300 && p.recorte.x + p.recorte.w > 500);
  assert.equal(p.destino.w % 64, 0); assert.equal(p.destino.h % 64, 0);
  assert.deepEqual(p.cajaEnRecorte, { x: 400 - p.recorte.x, y: 300 - p.recorte.y, w: 100, h: 80 });
  assert.ok(p.avisos.some((a) => /4 veces/.test(a)) || p.escalaX <= 4);
  const borde = calcularRecorte(200, 200, { x: 0, y: 0, w: 50, h: 50 }, "sd15");
  assert.ok(!("error" in borde) && borde.recorte.x === 0 && borde.recorte.y === 0 && borde.destino.w % 8 === 0);
  assert.match((calcularRecorte(100, 100, { x: 90, y: 90, w: 50, h: 50 }, "sd15") as { error: string }).error, /fuera/);
});
test("pegado puro: fuera de la máscara idéntico, dentro mezcla, original intacto", () => {
  const W = 8, H = 8, original: Rgb = { width: W, height: H, data: new Uint8Array(W * H * 3).fill(100) };
  const copia = original.data.slice();
  const recorte = { x: 2, y: 2, w: 4, h: 4 };
  const editado: Rgb = { width: 4, height: 4, data: new Uint8Array(4 * 4 * 3).fill(200) };
  const mask = newRaster(4, 4); mask.data[5] = 255; mask.data[6] = 128;
  const out = pegarConMascara(original, editado, mask, recorte);
  assert.deepEqual(original.data, copia);
  assert.equal(out.data[((2 + 1) * W + 2 + 1) * 3], 200);
  assert.equal(out.data[((2 + 1) * W + 2 + 2) * 3], 150);
  assert.equal(out.data[0], 100);
  assert.equal(out.data[((2) * W + 2) * 3], 100);
  assert.throws(() => pegarConMascara(original, editado, mask, { x: 6, y: 6, w: 4, h: 4 }), /tamaño|fuera/);
});
test("máscara de pegado suaviza pero conserva el recorte", () => {
  const m = rasterRect(40, 40, { x: 0.4, y: 0.4, w: 0.2, h: 0.2 });
  const s = mascaraDePegado(m, { x: 8, y: 8, w: 24, h: 24 }, 3);
  assert.equal(s.width, 24);
  assert.ok(s.data.some((v) => v > 0 && v < 255));
  assert.equal(s.data[0], 0);
});
test("argumentos ffmpeg bien formados", () => {
  const p = calcularRecorte(256, 192, { x: 100, y: 80, w: 40, h: 30 }, "sd15");
  if ("error" in p) throw new Error(p.error);
  assert.match(argsRecortarYEscalar("a.png", "b.png", p).join(" "), /crop=\d+:\d+:\d+:\d+,scale=/);
  assert.match(argsPegar("o.png", "e.png", "m.png", "s.png", p).join(" "), /alphamerge/);
  const o = planificarOutpaint(100, 100, { izquierda: 0, arriba: 0, derecha: 50, abajo: 0 }, "sd15");
  if ("error" in o) throw new Error(o.error);
  assert.throws(() => argsLienzoOutpaint("a", "b", o, "rojo; rm -rf"), /Color/);
});
test("outpainting: lienzo múltiplo, máscara del borde y protegido el centro", () => {
  const o = planificarOutpaint(100, 100, { izquierda: 0, arriba: 0, derecha: 51, abajo: 0 }, "sdxl", 8);
  if ("error" in o) throw new Error(o.error);
  assert.equal(o.lienzo.w % 64, 0); assert.equal(o.lienzo.h % 64, 0);
  assert.ok(o.lienzo.w >= 151 && o.lienzo.h >= 100);
  const { mascara: m, lienzo: l } = o;
  assert.equal(m.data[50 * l.w + 120], 255);
  assert.equal(m.data[50 * l.w + 10], 0);
  assert.equal(m.data[50 * l.w + 95], 255);
  assert.equal(m.data[50 * l.w + 50], 0);
  assert.ok(o.avisos.some((a) => /múltiplo/.test(a)));
  assert.match((planificarOutpaint(100, 100, { izquierda: 0, arriba: 0, derecha: 0, abajo: 0 }, "sd15") as { error: string }).error, /al menos un borde/);
  assert.match((planificarOutpaint(1000, 1000, { izquierda: 600, arriba: 0, derecha: 0, abajo: 0 }, "sd15") as { error: string }).error, /supera el máximo/);
  assert.match((planificarOutpaint(100, 100, { izquierda: -1, arriba: 0, derecha: 0, abajo: 0 }, "sd15") as { error: string }).error, /entero/);
});
test("validaciones de edición en español", () => {
  const m = rasterRect(100, 100, { x: 0, y: 0, w: 1, h: 1 });
  assert.ok(validarEdicion({ imgW: 100, imgH: 100, mascara: newRaster(100, 100), arquitectura: "sdxl" }).errores.some((e) => /vacía/.test(e)));
  assert.ok(validarEdicion({ imgW: 120, imgH: 100, mascara: m, arquitectura: "sdxl" }).errores.some((e) => /tamaño/.test(e)));
  assert.ok(validarEdicion({ imgW: 100, imgH: 100, mascara: m, arquitectura: "sdxl" }).avisos.some((e) => /90 %/.test(e)));
  const p = calcularRecorte(1000, 1000, { x: 100, y: 100, w: 200, h: 200 }, "flux");
  if ("error" in p) throw new Error(p.error);
  const mem = estimarMemoriaEdicion("flux", p);
  assert.equal(mem.estimada, true); assert.match(mem.detalle, /ESTIMADO/);
});
test("historial: versiones, deshacer/rehacer, nunca borra ni sobrescribe", () => {
  const h0 = crearHistorial("img1", sha256("original"), "original.png", "2026-12-03T00:00:00Z");
  assert.equal(puedeDeshacer(h0), false);
  assert.match((deshacer(h0) as { error: string }).error, /original/);
  const add = (h: Historial, txt: string) => { const r = agregarVersion(h, { hash: sha256(txt), operacion: "inpaint", parametros: { txt }, creada: "t" }); if ("error" in r) throw new Error(r.error); return r; };
  const h1 = add(h0, "e1"), h2 = add(h1, "e2");
  assert.equal(rutaActual(h2).length, 3);
  assert.ok(h2.versiones.every((v) => v.archivo !== "original.png" || v.numero === 0));
  const d = deshacer(h2) as Historial;
  assert.equal(versionActual(d).hash, sha256("e1")); assert.equal(puedeRehacer(d), true);
  assert.equal(versionActual(rehacer(d) as Historial).hash, sha256("e2"));
  const rama = add(d, "e3");
  assert.equal(rama.versiones.length, 4); // e2 se conserva aunque «rehacer» se invalide
  assert.equal(puedeRehacer(rama), false);
  assert.deepEqual(rutaActual(rama).map((v) => v.numero), [0, 1, 3]);
  assert.match((rehacer(rama) as { error: string }).error, /nada que rehacer/);
  assert.equal(h0.versiones.length, 1); // inmutable
  assert.ok("error" in (agregarVersion(h0, { hash: "zz", operacion: "inpaint", parametros: 1, creada: "t" }) as object));
});
test("integridad: detecta archivo alterado o ausente", () => {
  const h = agregarVersion(crearHistorial("i", sha256("o"), "o.png", "t"), { hash: sha256("e"), operacion: "filtro", parametros: 1, creada: "t" }) as Historial;
  const ok = new Map(h.versiones.map((v) => [v.archivo, v.hash]));
  assert.deepEqual(verificarIntegridad(h, (a) => ok.get(a)), []);
  ok.set("o.png", sha256("cambiado")); ok.delete(h.versiones[1].archivo);
  const e = verificarIntegridad(h, (a) => ok.get(a));
  assert.equal(e.length, 2); assert.match(e.join(" "), /ha cambiado/); assert.match(e.join(" "), /Falta/);
});
