// Comprobación EN VIVO opcional (desactivada por defecto). Solo peticiones GET anónimas, sin token ni datos del usuario, con una consulta
// genérica fija. Pensada para que Codex la ejecute en el PC y contraste la estructura REAL con los contratos/fixtures:
//   NX_BUSCADOR_VIVO=1 node --test --experimental-strip-types test/lab/buscador-vivo.test.ts
// Solo se imprime la estructura (rutas y tipos); no se guardan respuestas. Un fallo en «obligatorios» = el analizador hay que corregirlo.
import test from "node:test";
import assert from "node:assert/strict";
import { CIVITAI, HUGGING_FACE, REGISTRO_COMFY } from "../../lib/lab/buscador/analizadores.ts";
import { comprobarContrato, CONTRATO_CIVITAI, CONTRATO_HUGGING_FACE, CONTRATO_REGISTRO_COMFY, type Contrato } from "../../lib/lab/buscador/contratos.ts";
import type { Proveedor } from "../../lib/lab/buscador/tipos.ts";

const VIVO = process.env.NX_BUSCADOR_VIVO === "1";
const opciones = { skip: VIVO ? false : "desactivado: define NX_BUSCADOR_VIVO=1 para contrastar con los servicios reales (solo GET anónimos)" };

async function pedir(p: Proveedor): Promise<unknown> {
  const pet = p.construir("lora", {}, 3, null); // sin token: nunca se envían credenciales en este modo
  const headers = { accept: "application/json", "user-agent": "nexusjutsu-buscador-contratos" };
  const res = await fetch(pet.url, { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(20_000) });
  assert.equal(res.ok, true, `${p.id}: HTTP ${res.status} en ${pet.url}`);
  return (await res.json()) as unknown;
}

for (const [p, c] of [[HUGGING_FACE, CONTRATO_HUGGING_FACE], [CIVITAI, CONTRATO_CIVITAI], [REGISTRO_COMFY, CONTRATO_REGISTRO_COMFY]] as [Proveedor, Contrato][]) {
  test(`EN VIVO ${p.id}: la respuesta real cumple el contrato y el analizador extrae resultados`, opciones, async () => {
    const json = await pedir(p);
    const inf = comprobarContrato(json, c);
    console.log(`[${p.id}] esperados que faltan (revisar fixtures/documento):`, inf.esperadosFallidos.length ? inf.esperadosFallidos : "ninguno");
    assert.deepEqual(inf.obligatoriosFallidos, [], `${p.id}: faltan campos obligatorios: ${inf.obligatoriosFallidos.join(" | ")}`);
    const { resultados, avisos } = p.analizar(json, 3);
    assert.deepEqual(avisos, [], `${p.id}: el analizador no reconoció el formato`);
    assert.ok(resultados.length > 0, `${p.id}: sin resultados con la consulta «lora»`);
    for (const r of resultados) for (const a of r.archivos) if (a.sha256 !== null) assert.match(a.sha256, /^[0-9a-f]{64}$/, `${p.id}: sha256 mal formado`);
    console.log(`[${p.id}] ${resultados.length} resultados; archivos con sha256: ${resultados.flatMap((r) => r.archivos).filter((a) => a.sha256).length}; con tamaño: ${resultados.flatMap((r) => r.archivos).filter((a) => a.tamano !== null).length}; licencia conocida: ${resultados.filter((r) => r.licenciaTexto).length}`);
  });
}
