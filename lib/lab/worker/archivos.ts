// Archivos de entrada para Nexus Worker (Fase 17).
// Qué hace: planTransfer() calcula el envío mínimo (solo las entradas que la etapa necesita, solo a workers autorizados
// para ese usuario/trabajo, con sha256) y createWorkerTempStore() es el almacenamiento temporal del lado worker:
// verifica sha256 al recibir, valida rutas contra su raíz y limpia al terminar o al caducar.
// Privacidad: NO se promete privacidad absoluta en proveedores externos (servidores de terceros pueden leer disco/memoria
// de lo que ejecutan). Enviar solo a equipos propios o servidores que el usuario autorice explícitamente.
// Al integrarse: las entradas salen del manifiesto de intermedios (lib/lab/etapas/manifiesto.ts) del principal.
// Sin verificar: borrado seguro real (borrar no garantiza irrecuperabilidad), límites de disco, Windows.
import { createHash } from "node:crypto";
import { isAlive, type StageState, type WorkerView } from "./asignacion.ts";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

export type FileRef = { id: string; sha256: string; bytes: number };
/** Destino: la vista del worker (misma fuente que el scheduler) + trabajos autorizados. */
export type TransferTarget = WorkerView & { authorizedJobs?: string[] | "*" };
export type TransferPlan =
  | { ok: true; files: FileRef[]; omitted: string[] }
  | { ok: false; message: string };

/**
 * Solo las entradas necesarias. Rechaza si la etapa no está asignada a ESE worker en ESE intento, si el worker está
 * revocado (vista o registro vía `isRevoked`) o con latido vencido, si no está autorizado o si falta una entrada.
 */
export function planTransfer(args: {
  ownerId: string;
  jobId: string;
  available: readonly FileRef[];
  neededIds: readonly string[];
  target: TransferTarget;
  stage: StageState | undefined;
  attempt: number;
  now?: number;
  heartbeatTimeoutMs?: number;
  isRevoked?: (workerId: string) => boolean;
}): TransferPlan {
  const { target, ownerId, jobId, stage } = args;
  if (!stage || stage.status !== "assigned" || stage.workerId !== target.id || stage.attempt !== args.attempt) {
    return { ok: false, message: "La etapa no está asignada a este worker en este intento." };
  }
  if (stage.job.ownerId !== ownerId || stage.job.jobId !== jobId) return { ok: false, message: "La etapa no corresponde a este usuario o trabajo." };
  if (args.isRevoked?.(target.id) || target.revoked) return { ok: false, message: "El worker está revocado." };
  if (!isAlive(target, args.now ?? Date.now(), args.heartbeatTimeoutMs)) return { ok: false, message: "El worker no tiene latido reciente." };
  if (!(target.authorizedOwners === "*" || target.authorizedOwners.includes(ownerId))) {
    return { ok: false, message: "El worker no está autorizado para recibir archivos de este usuario." };
  }
  const jobs = target.authorizedJobs ?? "*";
  if (!(jobs === "*" || jobs.includes(jobId))) return { ok: false, message: "El worker no está autorizado para este trabajo." };
  const byId = new Map(args.available.map((f) => [f.id, f]));
  const files: FileRef[] = [];
  for (const id of new Set(args.neededIds)) {
    const f = byId.get(id);
    if (!f) return { ok: false, message: `Falta la entrada requerida: ${id}.` };
    files.push({ id: f.id, sha256: f.sha256, bytes: f.bytes });
  }
  const needed = new Set(args.neededIds);
  return { ok: true, files, omitted: args.available.filter((f) => !needed.has(f.id)).map((f) => f.id) };
}

const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_JOBKEY = /^[A-Za-z0-9._:-]{1,300}$/;
// Nombres reservados de Windows (con o sin extensión); además se rechazan puntos finales (Windows los descarta).
const WIN_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export type WorkerTempStore = {
  put(jobKey: string, fileId: string, data: Uint8Array, expectedSha256: string): Promise<string>;
  read(jobKey: string, fileId: string): Promise<Uint8Array>;
  cleanup(jobKey: string): Promise<void>;
  /** Borra los trabajos cuya última escritura supera el TTL. Devuelve los nombres de directorio (sha256 de la clave) borrados. */
  sweepExpired(): Promise<string[]>;
};

export function createWorkerTempStore(opts: { root: string; ttlMs: number; now?: () => number }): WorkerTempStore {
  const root = resolve(opts.root);
  const now = opts.now ?? Date.now;
  const stamps = new Map<string, number>();
  const seg = (s: string, what: string) => {
    if (typeof s !== "string" || !SAFE_SEGMENT.test(s) || s === "." || s === ".." || s.endsWith(".") || WIN_RESERVED.test(s)) throw new Error(`${what} no válido.`);
    return s;
  };
  // Nombre de directorio = sha256(clave): inyectivo (a diferencia de reemplazar ":"), seguro en cualquier sistema de archivos.
  const dirName = (jobKey: string) => {
    if (typeof jobKey !== "string" || !SAFE_JOBKEY.test(jobKey)) throw new Error("Clave de trabajo no válida.");
    return sha(Buffer.from(jobKey, "utf8"));
  };
  const dirOf = (jobKey: string) => {
    const d = resolve(root, dirName(jobKey));
    if (!d.startsWith(root + sep)) throw new Error("Ruta fuera de la raíz permitida.");
    return d;
  };
  return {
    async put(jobKey, fileId, data, expectedSha256) {
      if (sha(data) !== expectedSha256) throw new Error("El hash sha256 del archivo recibido no coincide.");
      const dir = dirOf(jobKey);
      await mkdir(dir, { recursive: true });
      const name = seg(fileId, "Id de archivo");
      // En Windows/macOS los nombres que solo difieren en mayúsculas son el mismo archivo: se tratan como colisión.
      const clash = (await readdir(dir)).find((n) => n.toLowerCase() === name.toLowerCase() && n !== name);
      if (clash) throw new Error("Id de archivo no válido: colisiona con otro que solo difiere en mayúsculas.");
      const p = join(dir, name);
      await writeFile(p, data);
      stamps.set(dir, now());
      return p;
    },
    async read(jobKey, fileId) {
      return readFile(join(dirOf(jobKey), seg(fileId, "Id de archivo")));
    },
    async cleanup(jobKey) {
      const dir = dirOf(jobKey);
      stamps.delete(dir);
      await rm(dir, { recursive: true, force: true });
    },
    async sweepExpired() {
      const removed: string[] = [];
      let names: string[] = [];
      try { names = await readdir(root); } catch { return removed; }
      for (const n of names) {
        const dir = resolve(root, n);
        const t = stamps.get(dir) ?? (await stat(dir)).mtimeMs;
        if (now() - t > opts.ttlMs) {
          await rm(dir, { recursive: true, force: true });
          stamps.delete(dir);
          removed.push(n);
        }
      }
      return removed;
    },
  };
}
