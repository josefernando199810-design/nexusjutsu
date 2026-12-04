// Pruebas SIMULADAS de lib/lab/genjutsu/personajes.ts (sin vídeo ni modelos).
import test from "node:test";
import assert from "node:assert/strict";
import { detectarIntercambios, normalizarIntervalos, ocluidoEn, presenteEn, validarAsignaciones, visibleEn } from "../../lib/lab/genjutsu/personajes.ts";
import type { PersonajeDestino, PersonajeOrigen } from "../../lib/lab/genjutsu/personajes.ts";

function bailarinas(): PersonajeOrigen[] {
  return ["a", "b", "c"].map((l, i) => ({
    id: `bailarina-${l}`, pistaId: `pista-0${i + 1}`,
    intervalosVisibles: [{ desde: 0, hasta: 100 }], intervalosOcluidos: [], archivoCajas: `seguimiento/cajas-${l}.json`, archivoMascaras: `mascaras/${l}.mp4`, anatomia: "humanoide" as const,
  }));
}
function gatos(): PersonajeDestino[] {
  return ["a", "b", "c"].map((l) => ({ id: `gato-${l}`, referencias: [`ref/gato-${l}.png`], anatomia: "cuadrupedo" as const, estilo: "fotorrealista" }));
}
const asig3 = [{ origenId: "bailarina-a", destinoId: "gato-a" }, { origenId: "bailarina-b", destinoId: "gato-b" }, { origenId: "bailarina-c", destinoId: "gato-c" }];

test("tres bailarinas -> tres gatos: asignación 1:1 válida, sin personajes añadidos ni eliminados", () => {
  const r = validarAsignaciones(bailarinas(), gatos(), asig3);
  assert.equal(r.ok, true, r.errores.join(" "));
  assert.deepEqual(r.errores, []);
});

test("rechaza gatos humanoides (bípedos) como destino", () => {
  const destinos = gatos().map((g) => ({ ...g, antropomorfo: true }));
  const r = validarAsignaciones(bailarinas(), destinos, asig3);
  assert.equal(r.ok, false);
  assert.match(r.errores.join(" "), /no se permiten animales humanoides/);
});

test("un cuarto gato sin origen es un personaje añadido: error salvo petición explícita", () => {
  const destinos = [...gatos(), { id: "gato-d", referencias: ["ref/d.png"], anatomia: "cuadrupedo" as const }];
  const r = validarAsignaciones(bailarinas(), destinos, asig3);
  assert.equal(r.ok, false);
  assert.match(r.errores.join(" "), /gato-d.*añadiría un personaje nuevo/);
  const ok = validarAsignaciones(bailarinas(), destinos, asig3, { permitirAnadir: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.avisos.length, 1);
});

test("una bailarina sin destino se eliminaría: error salvo petición explícita", () => {
  const r = validarAsignaciones(bailarinas(), gatos(), asig3.slice(0, 2));
  assert.equal(r.ok, false);
  assert.match(r.errores.join(" "), /bailarina-c.*eliminaría/);
  assert.equal(validarAsignaciones(bailarinas(), gatos().slice(0, 2), asig3.slice(0, 2), { permitirEliminar: true }).ok, true);
});

test("cada origen con un único destino y cada destino con un único origen", () => {
  const dosDestinos = [...asig3, { origenId: "bailarina-a", destinoId: "gato-b" }];
  assert.match(validarAsignaciones(bailarinas(), gatos(), dosDestinos).errores.join(" "), /bailarina-a tiene más de un destino/);
  const compartido = [asig3[0], { origenId: "bailarina-b", destinoId: "gato-a" }, asig3[2]];
  assert.match(validarAsignaciones(bailarinas(), gatos(), compartido).errores.join(" "), /gato-a está asignado a más de un origen/);
});

test("ids desconocidos, destino sin referencias e intervalos inválidos se rechazan", () => {
  const r = validarAsignaciones(bailarinas(), [{ id: "x", referencias: [], anatomia: "cuadrupedo" }], [{ origenId: "nadie", destinoId: "x" }]);
  assert.equal(r.ok, false);
  const txt = r.errores.join(" ");
  assert.match(txt, /origen que no existe: nadie/);
  assert.match(txt, /al menos una imagen de referencia/);
  assert.throws(() => normalizarIntervalos([{ desde: 5, hasta: 5 }]), RangeError);
});

test("intervalos: fusión y consultas de visible/ocluido/presente", () => {
  assert.deepEqual(normalizarIntervalos([{ desde: 10, hasta: 20 }, { desde: 0, hasta: 10 }, { desde: 30, hasta: 40 }]), [{ desde: 0, hasta: 20 }, { desde: 30, hasta: 40 }]);
  const o: PersonajeOrigen = { ...bailarinas()[0], intervalosVisibles: [{ desde: 0, hasta: 10 }], intervalosOcluidos: [{ desde: 10, hasta: 20 }] };
  assert.equal(visibleEn(o, 5), true);
  assert.equal(ocluidoEn(o, 15), true);
  assert.equal(visibleEn(o, 15), false);
  assert.equal(presenteEn(o, 12, 18), true);
  assert.equal(presenteEn(o, 20, 30), false);
});

test("detecta cambio de identidad de una pista entre fragmentos", () => {
  const r = detectarIntercambios([
    { fragmentoId: "frag-001", asignacion: { "pista-01": "gato-a", "pista-02": "gato-b", "pista-03": "gato-c" } },
    { fragmentoId: "frag-002", asignacion: { "pista-01": "gato-a", "pista-02": "gato-b", "pista-03": "gato-c" } },
  ]);
  assert.deepEqual(r, []);
  const malo = detectarIntercambios([
    { fragmentoId: "frag-001", asignacion: { "pista-01": "gato-a", "pista-02": "gato-b" } },
    { fragmentoId: "frag-002", asignacion: { "pista-01": "gato-a", "pista-02": "gato-c" } },
  ]);
  assert.equal(malo.length, 1);
  assert.equal(malo[0].tipo, "cambio");
  assert.equal(malo[0].pistaId, "pista-02");
});

test("detecta intercambio de identidades entre dos pistas (una sola vez por pareja)", () => {
  const r = detectarIntercambios([
    { fragmentoId: "frag-001", asignacion: { "pista-01": "gato-a", "pista-02": "gato-b", "pista-03": "gato-c" } },
    { fragmentoId: "frag-002", asignacion: { "pista-01": "gato-b", "pista-02": "gato-a", "pista-03": "gato-c" } },
  ]);
  assert.equal(r.length, 1);
  assert.equal(r[0].tipo, "intercambio");
  assert.equal(r[0].conPistaId, "pista-02");
  assert.match(r[0].mensaje, /posible intercambio de identidad/);
});
