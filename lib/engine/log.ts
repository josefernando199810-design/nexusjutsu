import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

export const MAX_LOG_BYTES = 5 * 1024 * 1024;

// Registro con rotación simple: al pasar de 5 MB, engine.log pasa a engine.log.1 (se descarta el anterior).
export function createLogger(file: string, maxBytes = MAX_LOG_BYTES) {
  function write(line: string) {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      if (existsSync(file) && statSync(file).size >= maxBytes) {
        rmSync(`${file}.1`, { force: true });
        renameSync(file, `${file}.1`);
      }
      appendFileSync(file, line.endsWith("\n") ? line : `${line}\n`);
    } catch {
      // un fallo de registro nunca debe tumbar el servidor
    }
  }
  return {
    file,
    info: (message: string) => write(`${new Date().toISOString()} ${message}`),
    raw: (text: string) => write(text),
  };
}
export type Logger = ReturnType<typeof createLogger>;

// Últimas líneas del registro (para el modo desarrollador).
export function tailLog(file: string, lines = 200): string[] {
  try {
    const all = readFileSync(file, "utf8").split(/\r?\n/);
    if (all[all.length - 1] === "") all.pop();
    return all.slice(-lines);
  } catch {
    return [];
  }
}
