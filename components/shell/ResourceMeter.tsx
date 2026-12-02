"use client";

// Indicador compacto de recursos con datos reales de GET /api/system (cada 3 s). Nunca muestra valores inventados.

import Link from "next/link";
import type { HardwareInfo, ResourceUsage } from "../../lib/contracts.ts";
import { useRemote } from "../ui/api.ts";
import { ENGINE_LABEL, ENGINE_TONE, formatGB, percent } from "../ui/labels.ts";

export type SystemInfo = { hardware: HardwareInfo; usage: ResourceUsage };

function Meter({ label, value, text }: { label: string; value: number | null; text: string }) {
  // En pantallas bajas se muestra solo el porcentaje (v-pct) para que quepa en una fila.
  const v = value ?? 0;
  const tone = v >= 90 ? "danger" : v >= 75 ? "warn" : "brand";
  return (
    <div className="meter">
      <div className="meter-row"><span>{label}</span><strong><span className="v-full">{text}</span><span className="v-pct">{Math.round(v)} %</span></strong></div>
      <div className={`meter-track meter-${tone}`} aria-hidden="true"><div style={{ transform: `scaleX(${v / 100})` }} /></div>
    </div>
  );
}

export function ResourceMeter({ collapsed }: { collapsed: boolean }) {
  const { data, error } = useRemote<SystemInfo>("/api/system", 3000);

  if (error || !data) {
    return (
      <Link href="/configuracion?seccion=recursos" className="resources resources-empty" title={error ?? "Leyendo recursos…"}>
        <span className="engine-dot tone-muted" aria-hidden="true" />
        <span className="resources-note">{error ? "Recursos no disponibles" : "Leyendo recursos…"}</span>
      </Link>
    );
  }

  const { usage, hardware } = data;
  const gpu = usage.gpu;
  const hasNvidia = hardware.gpus.some((g) => g.vendor === "nvidia");
  const vramPct = gpu?.vramUsedMB != null && gpu.vramTotalMB ? percent(gpu.vramUsedMB, gpu.vramTotalMB) : null;
  const ramPct = percent(usage.ram.usedMB, usage.ram.totalMB);
  const engineTone = ENGINE_TONE[usage.engine.state];
  const summary = [
    gpu?.utilPct != null ? `GPU ${Math.round(gpu.utilPct)} %` : null,
    vramPct != null ? `VRAM ${formatGB(gpu?.vramUsedMB)} de ${formatGB(gpu?.vramTotalMB)}` : null,
    `RAM ${formatGB(usage.ram.usedMB)} de ${formatGB(usage.ram.totalMB)}`,
    ENGINE_LABEL[usage.engine.state],
  ].filter(Boolean).join(" · ");

  return (
    <Link href="/configuracion?seccion=recursos" className="resources" title={collapsed ? summary : undefined} aria-label={`Recursos del equipo: ${summary}`}>
      <div className="resources-engine">
        <span className={`engine-dot tone-${engineTone}`} aria-hidden="true" />
        <span className="resources-note">{ENGINE_LABEL[usage.engine.state]}</span>
        {gpu?.tempC != null && <span className="resources-temp">{Math.round(gpu.tempC)} °C</span>}
      </div>
      {gpu ? (
        <>
          {gpu.utilPct != null && <Meter label="GPU" value={gpu.utilPct} text={`${Math.round(gpu.utilPct)} %`} />}
          {vramPct != null && <Meter label="VRAM" value={vramPct} text={`${formatGB(gpu.vramUsedMB)} / ${formatGB(gpu.vramTotalMB)}`} />}
        </>
      ) : (
        <p className="resources-warn">{hasNvidia ? "Uso de GPU no disponible" : "Sin GPU NVIDIA detectada"}</p>
      )}
      <Meter label="RAM" value={ramPct} text={`${formatGB(usage.ram.usedMB)} / ${formatGB(usage.ram.totalMB)}`} />
    </Link>
  );
}
