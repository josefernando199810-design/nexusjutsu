// Fragmentado de documentos Markdown para la biblioteca de conocimiento del asistente.
// Qué hace: parte un .md por encabezados (la miga «H1 > H2 > H3» acompaña a cada fragmento), agrupa párrafos hasta ~MAX_FRAGMENTO caracteres,
// no corta bloques de código si caben, y fusiona secciones minúsculas con la siguiente. Cada fragmento lleva un `id` = hash SHA-256 (16 hex)
// de su fuente + miga + texto: si el texto no cambia, el id no cambia; así la actualización es INCREMENTAL (solo se reindexa lo cambiado).
// Funciones puras, sin E/S; el contenido es texto del repositorio (se entrega al modelo siempre envuelto como DATO no confiable).
import { createHash } from "node:crypto";

export const MAX_FRAGMENTO = 1100;
const MIN_SECCION = 90;
export type Fragmento = { id: string; fuente: string; titulo: string; texto: string };

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

function trocear(texto: string): string[] {
  if (texto.length <= MAX_FRAGMENTO) return [texto];
  const partes: string[] = [];
  let actual = "";
  const lineas = texto.split("\n");
  let enCodigo = false;
  const volcar = () => { if (actual.trim()) partes.push(actual.trim()); actual = ""; };
  for (const l of lineas) {
    if (/^\s*```/.test(l)) enCodigo = !enCodigo;
    const hayCorte = !enCodigo && l.trim() === "" && actual.length >= MAX_FRAGMENTO * 0.6;
    if (actual.length + l.length + 1 > MAX_FRAGMENTO && actual.trim() && !enCodigo) volcar();
    // una sola línea enorme (tablas largas, minificados): se parte a la fuerza
    if (l.length > MAX_FRAGMENTO) { volcar(); for (let i = 0; i < l.length; i += MAX_FRAGMENTO) partes.push(l.slice(i, i + MAX_FRAGMENTO)); continue; }
    if (enCodigo && actual.length + l.length + 1 > MAX_FRAGMENTO * 1.8) { volcar(); }
    actual += `${l}\n`;
    if (hayCorte) volcar();
  }
  volcar();
  return partes;
}

export function fragmentarMarkdown(texto: string, fuente: string): Fragmento[] {
  const pila: string[] = [];
  const secciones: { titulo: string; cuerpo: string[] }[] = [];
  let actual = { titulo: "", cuerpo: [] as string[] };
  let enCodigo = false;
  for (const l of texto.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(l)) enCodigo = !enCodigo;
    const m = !enCodigo ? /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l) : null;
    if (m) {
      secciones.push(actual);
      const nivel = m[1].length;
      pila.length = Math.min(pila.length, nivel - 1);
      pila[nivel - 1] = m[2].replace(/[`*_]/g, "").trim();
      actual = { titulo: pila.filter(Boolean).join(" > "), cuerpo: [l] };
    } else actual.cuerpo.push(l);
  }
  secciones.push(actual);
  const salida: Fragmento[] = [];
  const vistos = new Map<string, number>();
  let arrastre = null as { titulo: string; texto: string } | null;
  const emitir = (titulo: string, cuerpo: string) => {
    for (const parte of trocear(cuerpo)) {
      if (!parte.trim()) continue;
      const base = hash(`${fuente}\u0000${titulo}\u0000${parte}`);
      const n = (vistos.get(base) ?? 0) + 1;
      vistos.set(base, n);
      salida.push({ id: n === 1 ? base : `${base}.${n}`, fuente, titulo: titulo || fuente, texto: parte });
    }
  };
  for (const s of secciones) {
    const cuerpo = s.cuerpo.join("\n").trim();
    if (!cuerpo) continue;
    const unido: string = arrastre ? `${arrastre.texto}\n\n${cuerpo}` : cuerpo;
    const titulo: string = arrastre ? arrastre.titulo : s.titulo;
    // secciones casi vacías (solo un encabezado) se pegan a la siguiente para no crear fragmentos inútiles
    if (cuerpo.length < MIN_SECCION && s !== secciones[secciones.length - 1]) { arrastre = { titulo, texto: unido }; continue; }
    arrastre = null;
    emitir(titulo, unido);
  }
  if (arrastre) emitir(arrastre.titulo, arrastre.texto);
  return salida;
}
