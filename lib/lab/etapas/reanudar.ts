// Reanudación de trabajos por etapas (Fase 5.4).
// Qué hace: dado el plan común y el manifiesto, decide por etapa reusar / repetir / esperar / recoger salidas.
// Solo propaga la invalidación hacia las dependientes; nunca repite resultados válidos.
// Al integrarse: askEngine debe envolver el historial/cola de ComfyUI (lib/engine/) por promptId; readHash debe leer
// el hash de un archivo del trabajo (ver hashFile en manifiesto.ts).
// Sin verificar: contra un ComfyUI real (solo dobles simulados).
import type { Manifest, ManifestEntry } from "./manifiesto.ts";
import { MANIFEST_SCHEMA_VERSION, hashParams, idempotencyKey } from "./manifiesto.ts";

export type EngineState = "running" | "done" | "failed" | "unknown";
export type PlanStage = { stageId: string; dependsOn: string[]; params: unknown; /** true si la etapa no produce archivos (si no, `done` sin archivos no es válido). */ noFiles?: boolean };
export type StageAction = "reuse" | "repeat" | "wait" | "collect" | "blocked";
export type StageDecision = {
  stageId: string; action: StageAction; key: string; reason: string;
  /** Etapa raíz que provoca esta repetición cuando es por dependencia («depende de X, que cambió»), vía cualquier cadena transitiva. */
  origin?: string;
};
export type ResumePlan = { decisions: StageDecision[]; reuse: string[]; repeat: string[]; wait: string[]; collect: string[]; blocked: string[] };
export type ResumeOptions = {
  askEngine?: (promptId: string) => Promise<EngineState>;
  engineVersion?: string;
  schemaVersion?: number;
};

export async function planResume(
  plan: PlanStage[],
  manifest: Manifest | undefined,
  readHash: (relativePath: string) => Promise<string | undefined>,
  options: ResumeOptions = {},
): Promise<ResumePlan> {
  const seen = new Set<string>();
  const keys = new Map<string, string>();
  const decisions = new Map<string, StageDecision>();
  const jobId = manifest?.jobId ?? "";
  const schemaVersion = options.schemaVersion ?? MANIFEST_SCHEMA_VERSION;

  for (const stage of plan) {
    if (seen.has(stage.stageId)) throw new Error(`Etapa duplicada en el plan: ${stage.stageId}`);
    for (const dep of stage.dependsOn) {
      if (!seen.has(dep)) throw new Error(`La etapa ${stage.stageId} depende de ${dep}, que no precede en el plan.`);
    }
    seen.add(stage.stageId);
    const paramsHash = hashParams(stage.params);
    const depKeys = stage.dependsOn.map((dep) => keys.get(dep) as string);
    const key = idempotencyKey(jobId, stage.stageId, paramsHash, depKeys);
    keys.set(stage.stageId, key);
    const decide = (action: StageAction, reason: string, origin?: string) => decisions.set(stage.stageId, { stageId: stage.stageId, action, key, reason, ...(origin ? { origin } : {}) });

    const blocking = stage.dependsOn.find((dep) => decisions.get(dep)?.action !== "reuse");
    if (blocking) {
      const accion = decisions.get(blocking)?.action;
      if (accion === "wait" || accion === "collect" || accion === "blocked") decide("blocked", `Espera a la etapa ${blocking}, que aún no tiene salida.`);
      else {
        // Invalidación selectiva: solo las etapas que dependen (transitivamente) de una que se rehace; se registra la raíz y su motivo.
        const previa = decisions.get(blocking) as StageDecision;
        const origen = previa.origin ?? blocking;
        const motivoRaiz = (decisions.get(origen) as StageDecision).reason;
        decide("repeat", `Depende de «${blocking}», que cambió${origen !== blocking ? ` (origen: «${origen}»)` : ""}: ${motivoRaiz}`, origen);
      }
      continue;
    }

    const entry: ManifestEntry | undefined = manifest?.entries[stage.stageId];
    if (!entry) { decide("repeat", "Sin resultado previo."); continue; }
    if (entry.schemaVersion !== schemaVersion) { decide("repeat", "Versión de esquema distinta."); continue; }
    if (options.engineVersion !== undefined && entry.engineVersion !== options.engineVersion) { decide("repeat", "Versión de motor/modelo distinta."); continue; }
    if (entry.paramsHash !== paramsHash) { decide("repeat", "Los parámetros han cambiado."); continue; }
    const depsOk = entry.dependencies.length === stage.dependsOn.length
      && stage.dependsOn.every((dep, i) => entry.dependencies[i]?.stageId === dep && entry.dependencies[i]?.key === depKeys[i]);
    if (!depsOk) { decide("repeat", "Las dependencias han cambiado."); continue; }

    if (entry.status === "done") {
      let bad: string | undefined;
      if (entry.files.length === 0 && !stage.noFiles) { decide("repeat", "Marcada como terminada pero sin archivos."); continue; }
      for (const file of entry.files) {
        const hash = await readHash(file.path).catch(() => undefined);
        if (hash !== file.sha256) { bad = file.path; break; }
      }
      if (bad) decide("repeat", `Archivo ausente o dañado: ${bad}`);
      else decide("reuse", "Resultado válido.");
    } else if (entry.status === "running") {
      let state: EngineState = "unknown";
      if (options.askEngine && entry.promptId) {
        try { state = await options.askEngine(entry.promptId); } catch { state = "unknown"; }
      }
      if (state === "running") decide("wait", "El motor sigue ejecutándola; se espera sin duplicar.");
      else if (state === "done") decide("collect", "El motor la terminó; se recogen las salidas.");
      else if (state === "failed") decide("repeat", "El motor informa de un fallo.");
      else decide("repeat", "Estado del motor desconocido; se repite solo esta etapa.");
    } else {
      decide("repeat", entry.status === "failed" ? "La etapa falló antes." : "Etapa pendiente.");
    }
  }

  const list = plan.map((s) => decisions.get(s.stageId) as StageDecision);
  const pick = (a: StageAction) => list.filter((d) => d.action === a).map((d) => d.stageId);
  return { decisions: list, reuse: pick("reuse"), repeat: pick("repeat"), wait: pick("wait"), collect: pick("collect"), blocked: pick("blocked") };
}
