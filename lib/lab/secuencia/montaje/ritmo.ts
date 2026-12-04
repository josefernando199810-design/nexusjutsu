/*
 * Detección de pulsos (onsets) y de tempo en un audio, y alineación de los cortes del montaje a esos pulsos.
 *
 * ALGORITMO (todo medido sobre el audio real; nada se inventa):
 *  1. ffmpeg decodifica el tramo pedido a PCM mono s16le a 22 050 Hz (archivo temporal).
 *  2. Preénfasis (x[n] − 0,97·x[n−1]) para resaltar transitorios; ventanas de 1024 muestras con salto de 256 (≈ 11,6 ms).
 *  3. Energía logarítmica por ventana; «fuerza de inicio» = aumento positivo de la energía respecto a la ventana anterior
 *     (el silencio previo al segundo 0 cuenta como suelo, así que un golpe en t = 0 se detecta).
 *  4. Picos: máximo local en ±3 ventanas, por encima de un umbral adaptativo (media + 1·desviación en ±1,5 s) y de un suelo
 *     absoluto de 0,35 nepers; separación mínima 150 ms. El instante se afina buscando la primera muestra fuerte de la ventana.
 *  5. Tempo: autocorrelación de la fuerza de inicio en lags de 60 a 200 BPM, con interpolación parabólica. Si el doble de tempo
 *     es casi igual de periódico (≥ 80 % del pico) se prefiere el doble (el pulso «de corchea»). Confianza = pico/energía total.
 *     Solo se declara tempo si hay ≥ 4 pulsos y confianza ≥ 0,25; si no, `tempoBpm = null` («sin ritmo fiable»).
 *  6. Rejilla de pulsos: si hay tempo, fase por mediana circular de los inicios dentro del periodo y rejilla regular que se
 *     ajusta a los inicios reales; si no hay tempo, se usan solo los inicios detectados (si son suficientes).
 *
 * LÍMITES: música con poca percusión, rubato o tempos cambiantes dan poca confianza (se declara, no se fuerza); la precisión
 * temporal es de unos pocos ms en golpes secos y peor en ataques suaves; no distingue tiempos fuertes de débiles.
 */
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { localPath, type Exec } from "../../video/ffmpeg.ts";

export const SR = 22050;
const VENTANA = 1024;
const SALTO = 256;

export interface ResultadoRitmo {
  /** Duración del tramo analizado (s). */
  duracionAnalizadaS: number;
  /** Inicios detectados (s, relativos al inicio del tramo analizado). */
  pulsos: number[];
  tempoBpm: number | null;
  periodoS: number | null;
  /** 0–1. */
  confianza: number;
  /** Rejilla regular (s) si hay tempo fiable; si no, vacía. */
  rejilla: number[];
  metodo: string;
  avisos: string[];
}

export interface OpcionesRitmo {
  ffmpeg?: string;
  /** Carpeta temporal donde dejar el PCM (se borra al terminar). */
  workDir: string;
  inicioS?: number;
  /** Duración máxima a analizar (s). */
  maxS: number;
  senal?: AbortSignal;
}

const MET = "energía logarítmica con preénfasis + autocorrelación (22 050 Hz mono)";

/** Núcleo puro: PCM mono (−1…1) → pulsos, tempo y rejilla. */
export function analizarRitmoPcm(x: Float32Array | number[], sr = SR): ResultadoRitmo {
  const n = x.length;
  const avisos: string[] = [];
  const dur = n / sr;
  const nv = Math.max(0, Math.floor((n - VENTANA) / SALTO) + 1);
  if (nv < 8) return { duracionAnalizadaS: dur, pulsos: [], tempoBpm: null, periodoS: null, confianza: 0, rejilla: [], metodo: MET, avisos: ["Audio demasiado corto para detectar ritmo."] };
  const y = new Float32Array(n);
  y[0] = x[0];
  for (let i = 1; i < n; i++) y[i] = x[i] - 0.97 * x[i - 1];
  const e = new Float64Array(nv);
  for (let v = 0; v < nv; v++) {
    let s = 0;
    const o = v * SALTO;
    for (let i = 0; i < VENTANA; i++) s += y[o + i] * y[o + i];
    e[v] = Math.log(1e-8 + s / VENTANA);
  }
  const suelo = Math.log(1e-8);
  const fuerza = new Float64Array(nv);
  for (let v = 0; v < nv; v++) fuerza[v] = Math.max(0, e[v] - (v === 0 ? suelo : e[v - 1]));
  // el nivel de silencio digital (energía ≈ suelo) no genera pulsos: se limita el salto desde el suelo a un máximo razonable
  for (let v = 0; v < nv; v++) fuerza[v] = Math.min(fuerza[v], 12);
  const hz = sr / SALTO;
  const radio = Math.round(1.5 * hz);
  const pulsos: number[] = [];
  let ultimo = -1e9;
  for (let v = 0; v < nv; v++) {
    const f = fuerza[v];
    if (f < 0.35) continue;
    let max = true;
    for (let k = Math.max(0, v - 3); k <= Math.min(nv - 1, v + 3); k++) if (fuerza[k] > f || (fuerza[k] === f && k < v)) { max = false; break; }
    if (!max) continue;
    let s = 0; let s2 = 0; let c = 0;
    for (let k = Math.max(0, v - radio); k <= Math.min(nv - 1, v + radio); k++) { s += fuerza[k]; s2 += fuerza[k] * fuerza[k]; c++; }
    const media = s / c;
    const desv = Math.sqrt(Math.max(0, s2 / c - media * media));
    if (f < media + desv) continue;
    // afinado: primera muestra fuerte entre las muestras nuevas de la ventana v
    const ini = v === 0 ? 0 : v * SALTO + VENTANA - SALTO;
    const fin = Math.min(n, v * SALTO + VENTANA);
    let pico = 0;
    for (let i = ini; i < fin; i++) pico = Math.max(pico, Math.abs(y[i]));
    let pos = ini;
    for (let i = ini; i < fin; i++) if (Math.abs(y[i]) >= 0.3 * pico) { pos = i; break; }
    const t = pos / sr;
    if (t - ultimo < 0.15) continue;
    pulsos.push(Math.round(t * 1000) / 1000);
    ultimo = t;
  }
  // tempo por autocorrelación de la fuerza de inicio
  const lagMin = Math.floor((60 / 200) * hz);
  const lagMax = Math.ceil((60 / 60) * hz);
  let r0 = 0;
  for (let v = 0; v < nv; v++) r0 += fuerza[v] * fuerza[v];
  const acf = (lag: number) => { let s = 0; for (let v = lag; v < nv; v++) s += fuerza[v] * fuerza[v - lag]; return s * (nv / Math.max(1, nv - lag)); };
  let tempoBpm: number | null = null;
  let periodoS: number | null = null;
  let confianza = 0;
  if (pulsos.length >= 4 && r0 > 0 && nv > lagMax * 2) {
    const R: number[] = [];
    for (let l = lagMin; l <= lagMax; l++) R[l] = acf(l);
    let mejor = lagMin;
    for (let l = lagMin; l <= lagMax; l++) if (R[l] > R[mejor]) mejor = l;
    const medio = Math.round(mejor / 2);
    if (medio >= lagMin) {
      let m2 = medio;
      for (let l = Math.max(lagMin, medio - 2); l <= medio + 2; l++) if (R[l] > R[m2]) m2 = l;
      if (R[m2] >= 0.8 * R[mejor]) mejor = m2;
    }
    let lag = mejor;
    if (mejor > lagMin && mejor < lagMax) {
      const a = R[mejor - 1]; const b = R[mejor]; const c = R[mejor + 1];
      const den = a - 2 * b + c;
      if (den !== 0) lag = mejor + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
    }
    confianza = Math.max(0, Math.min(1, R[mejor] / r0));
    if (confianza >= 0.25) { periodoS = lag / hz; tempoBpm = Math.round((60 / periodoS) * 10) / 10; }
    else avisos.push(`Ritmo poco fiable (confianza ${confianza.toFixed(2)} < 0,25): no se declara tempo.`);
  } else if (pulsos.length < 4) avisos.push("Menos de 4 pulsos detectados: no se declara tempo.");
  let rejilla: number[] = [];
  if (periodoS) {
    // refinamiento: ajuste lineal t = fase + k·periodo con los inicios que encajan (±25 % del periodo)
    const base = pulsos[0];
    const ks: number[] = []; const ts: number[] = [];
    for (const t of pulsos) { const k = Math.round((t - base) / periodoS); if (Math.abs(t - base - k * periodoS) <= 0.25 * periodoS) { ks.push(k); ts.push(t); } }
    let per = periodoS; let fase = base;
    if (ks.length >= 4) {
      const mk = ks.reduce((a, b) => a + b, 0) / ks.length; const mt = ts.reduce((a, b) => a + b, 0) / ts.length;
      let sxx = 0; let sxy = 0;
      for (let i = 0; i < ks.length; i++) { sxx += (ks[i] - mk) ** 2; sxy += (ks[i] - mk) * (ts[i] - mt); }
      if (sxx > 0) { per = sxy / sxx; fase = mt - per * mk; }
    }
    if (per > 0.2 && per < 1.2) {
      periodoS = per; tempoBpm = Math.round((60 / per) * 10) / 10;
      const k0 = Math.ceil((0 - fase) / per - 1e-6);
      for (let t = fase + k0 * per; t <= dur + 1e-9; t += per) if (t >= -1e-6) rejilla.push(Math.round(Math.max(0, t) * 1000) / 1000);
    } else { rejilla = []; tempoBpm = null; periodoS = null; avisos.push("El periodo refinado quedó fuera de 60–200 BPM; no se declara tempo."); }
  }
  return { duracionAnalizadaS: dur, pulsos, tempoBpm, periodoS, confianza: Math.round(confianza * 1000) / 1000, rejilla, metodo: MET, avisos };
}

/** Decodifica el tramo con ffmpeg real y lo analiza. Lanza Error si ffmpeg falla (nunca devuelve ritmo inventado). */
export async function detectarRitmo(exec: Exec, archivo: string, o: OpcionesRitmo): Promise<ResultadoRitmo> {
  if (o.senal?.aborted) throw new Error("cancelado");
  const raw = join(o.workDir, "ritmo.pcm");
  const args = ["-hide_banner", "-loglevel", "error", "-y", ...(o.inicioS ? ["-ss", String(o.inicioS)] : []), "-i", localPath(archivo), "-vn", "-t", String(o.maxS), "-ac", "1", "-ar", String(SR), "-f", "s16le", "-acodec", "pcm_s16le", localPath(raw)];
  const r = await exec(o.ffmpeg ?? "ffmpeg", args);
  if (o.senal?.aborted) throw new Error("cancelado");
  if (r.code !== 0) throw new Error(`ffmpeg no pudo decodificar el audio para detectar el ritmo: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  try {
    const buf = await readFile(raw);
    const m = Math.floor(buf.length / 2);
    const pcm = new Float32Array(m);
    for (let i = 0; i < m; i++) pcm[i] = buf.readInt16LE(i * 2) / 32768;
    return analizarRitmoPcm(pcm);
  } finally { await rm(raw, { force: true }); }
}

export interface AjusteCortes {
  /** Duraciones en fotogramas tras el ajuste (suman lo mismo que las originales). */
  fotogramas: number[];
  /** Cortes (fotograma absoluto) de cada frontera, ajustados o no. */
  cortes: { objetivoS: number; finalS: number; alineado: boolean; pulsoS: number | null }[];
  usado: "rejilla" | "pulsos" | "ninguno";
  avisos: string[];
}

/**
 * Alinea cada frontera entre escenas al pulso más cercano (rejilla si hay tempo fiable; si no, inicios detectados). Reglas:
 * una frontera solo se mueve a un pulso si queda a ≤ 50 % de la escena adyacente más corta; cada escena conserva ≥ `minFotogramas`;
 * el total no cambia (la última escena absorbe la diferencia). Función pura: se prueba sin ffmpeg.
 */
export function ajustarCortesAlRitmo(fotogramas: number[], fps: number, ritmo: ResultadoRitmo, minFotogramas: number): AjusteCortes {
  const n = fotogramas.length;
  const total = fotogramas.reduce((a, b) => a + b, 0);
  const objetivos: number[] = [];
  let acum = 0;
  for (let i = 0; i < n - 1; i++) { acum += fotogramas[i]; objetivos.push(acum); }
  const avisos: string[] = [];
  const rejilla = ritmo.tempoBpm && ritmo.rejilla.length >= 2 ? ritmo.rejilla : null;
  const candidatos = rejilla ?? (ritmo.pulsos.length >= Math.max(2, n - 1) ? ritmo.pulsos : null);
  if (n < 2) return { fotogramas: [...fotogramas], cortes: [], usado: "ninguno", avisos: ["Con una sola escena no hay cortes que alinear."] };
  if (!candidatos) {
    avisos.push(ritmo.avisos.length ? ritmo.avisos.join(" ") : "No hay pulsos suficientes para alinear los cortes.");
    return { fotogramas: [...fotogramas], cortes: objetivos.map((f) => ({ objetivoS: f / fps, finalS: f / fps, alineado: false, pulsoS: null })), usado: "ninguno", avisos };
  }
  const pf = [...new Set(candidatos.map((t) => Math.round(t * fps)))].filter((f) => f > 0).sort((a, b) => a - b);
  const cortes: AjusteCortes["cortes"] = [];
  const finales: number[] = [];
  let previo = 0;
  for (let i = 0; i < objetivos.length; i++) {
    const obj = objetivos[i];
    const restantes = objetivos.length - 1 - i;
    const min = previo + minFotogramas;
    const max = total - (restantes + 1) * minFotogramas;
    const vecina = Math.min(fotogramas[i], fotogramas[i + 1]);
    let mejor: number | null = null;
    for (const f of pf) {
      if (f < min || f > max) continue;
      if (mejor === null || Math.abs(f - obj) < Math.abs(mejor - obj)) mejor = f;
    }
    let fin = obj; let alineado = false; let pulso: number | null = null;
    if (mejor !== null && Math.abs(mejor - obj) <= 0.5 * vecina) { fin = mejor; alineado = true; pulso = mejor / fps; }
    if (fin < min) fin = min;
    if (fin > max) fin = max;
    finales.push(fin);
    cortes.push({ objetivoS: obj / fps, finalS: fin / fps, alineado, pulsoS: pulso });
    previo = fin;
  }
  const out: number[] = [];
  let p = 0;
  for (const f of finales) { out.push(f - p); p = f; }
  out.push(total - p);
  const sinAlinar = cortes.filter((c) => !c.alineado).length;
  if (sinAlinar) avisos.push(`${sinAlinar} corte(s) quedaron donde estaban: el pulso más cercano estaba demasiado lejos o no cabía.`);
  return { fotogramas: out, cortes, usado: rejilla ? "rejilla" : "pulsos", avisos };
}
