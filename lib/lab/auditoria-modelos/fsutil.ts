// Utilidades de archivo del módulo: JSON atómico (temporal exclusivo + rename), JSONL de solo añadir y lectura tolerante.
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

export async function escribirJsonAtomico(ruta: string, datos: unknown): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true });
  const tmp = `${ruta}.${randomUUID().slice(0, 8)}.tmp`;
  try { await writeFile(tmp, `${JSON.stringify(datos, null, 2)}\n`, { flag: "wx" }); await rename(tmp, ruta); }
  catch (e) { await rm(tmp, { force: true }).catch(() => undefined); throw e; }
}
export async function leerJson<T>(ruta: string, porDefecto: T): Promise<T> {
  try { return JSON.parse(await readFile(ruta, "utf8")) as T; } catch { return porDefecto; }
}
export async function anadirJsonl(ruta: string, obj: unknown): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true });
  await appendFile(ruta, `${JSON.stringify(obj)}\n`);
}
/** Lee un JSONL descartando una última línea cortada (proceso muerto a mitad de escritura). */
export async function leerJsonl<T>(ruta: string): Promise<T[]> {
  let texto: string;
  try { texto = await readFile(ruta, "utf8"); } catch { return []; }
  const out: T[] = [];
  for (const l of texto.split("\n")) { if (!l.trim()) continue; try { out.push(JSON.parse(l) as T); } catch { /* línea cortada */ } }
  return out;
}
export const ahoraIso = (): string => new Date().toISOString();
