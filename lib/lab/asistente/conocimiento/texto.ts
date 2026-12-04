// Texto en español para la búsqueda léxica del asistente: normalización, tokenizado, raíces ligeras y BM25 (sin dependencias).
// Qué hace: quita tildes/mayúsculas, separa en palabras (conserva dígitos: «qwen3», «sdxl»), descarta palabras vacías y recorta sufijos
// frecuentes del español (plurales, «-mente», «-ciones»…) para que «imágenes» case con «imagen». BM25 estándar (k1=1,4; b=0,75).
// Es la búsqueda que funciona SIEMPRE y sin GPU; con embeddings (embeddings.ts) se combina por fusión de rangos. Sin E/S.
const VACIAS = new Set(("a al algo algun alguna algunas alguno algunos ante antes aqui asi aun cada como con contra cual cuando de del desde donde dos el ella ellas ello ellos en entre era eran es esa esas ese eso esos esta estan estar este esto estos fue fueron ha han hasta hay la las le les lo los mas me mi mis mucho muy nada ni no nos nosotros o os otra otras otro otros para pero poco por porque que quien se sea segun ser si sin sobre su sus tambien tan tanto te tiene tienen todo todos tu tus un una unas uno unos usted y ya yo").split(" "));

export const normalizar = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Raíz ligera: no es un lematizador completo, solo unifica las variantes más comunes (plural, -mente, -cion/-ciones, -ar/-er/-ir). */
export function raiz(p: string): string {
  if (p.length <= 3 || /\d/.test(p)) return p;
  let r = p;
  for (const [suf, nuevo] of [["amientos", ""], ["imientos", ""], ["amiento", ""], ["imiento", ""], ["aciones", "a"], ["uciones", "u"], ["iciones", "i"], ["acion", "a"], ["ucion", "u"], ["icion", "i"], ["mente", ""], ["idades", "idad"], ["ables", "abl"], ["ibles", "ibl"], ["ando", ""], ["iendo", ""], ["ados", "ad"], ["adas", "ad"], ["idos", "id"], ["idas", "id"], ["es", ""], ["s", ""]] as const) {
    if (r.length > suf.length + 2 && r.endsWith(suf)) { r = r.slice(0, -suf.length) + nuevo; break; }
  }
  if (r.length > 4 && /[aeo]$/.test(r)) r = r.slice(0, -1);
  return r;
}

export function tokenizar(texto: string): string[] {
  const out: string[] = [];
  for (const w of normalizar(texto).split(/[^a-z0-9ñ]+/)) {
    if (w.length < 2 || VACIAS.has(w)) continue;
    out.push(raiz(w));
  }
  return out;
}

export type DocBM25 = { id: string; tokens: string[] };
export type Puntuado = { id: string; puntuacion: number };

/** Índice BM25 en memoria. Barato de reconstruir (miles de fragmentos en milisegundos). */
export function crearBM25(docs: readonly DocBM25[], k1 = 1.4, b = 0.75) {
  const n = docs.length;
  const df = new Map<string, number>();
  const tf = docs.map((d) => { const m = new Map<string, number>(); for (const t of d.tokens) m.set(t, (m.get(t) ?? 0) + 1); for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1); return m; });
  const media = n ? docs.reduce((a, d) => a + d.tokens.length, 0) / n : 0;
  return {
    tamano: n,
    buscar(consulta: string[], limite = 10): Puntuado[] {
      const q = [...new Set(consulta)];
      const res: Puntuado[] = [];
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (const t of q) {
          const f = tf[i].get(t);
          if (!f) continue;
          const idf = Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
          s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (docs[i].tokens.length / (media || 1)))));
        }
        if (s > 0) res.push({ id: docs[i].id, puntuacion: s });
      }
      return res.sort((x, y) => y.puntuacion - x.puntuacion).slice(0, limite);
    },
  };
}
