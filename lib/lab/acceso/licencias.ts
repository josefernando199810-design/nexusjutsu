// Fase 15 — Configuración de licencias por país de ejecución (laboratorio, no integrado).
// Amplía el esquema existente (`Region` en lib/contracts.ts y `allowedInRegion` en lib/licensing.ts):
// el país lo indica el usuario a mano (nunca geolocalización), se distingue el entorno de ejecución
// (equipo local o servidor/worker, cuyo país cuenta por separado) y se registran autorizaciones
// especiales verificables. La revisión "manual" no desbloquea nada por sí sola: solo cambia quién
// revisa las licencias no catalogadas. Desactivar avisos no modifica los derechos de licencia.
// Integración: `settings.region` sigue siendo la fuente para lib/licensing.ts; este módulo deriva la
// región desde el país y añade las autorizaciones. Pendiente: interfaz en Configuración.

import type { Region } from "../../contracts.ts";

const EU = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]);

export type Entorno = "local" | "servidor";
export type ModoRevision = "automatica" | "manual";

export type ConfigLicencias = {
  paisEjecucion: string; // ISO 3166-1 alfa-2 que indica el usuario
  entorno: Entorno;
  modoRevision: ModoRevision;
};

export type Autorizacion = {
  recursoId: string;
  titular: string; // quién la concede (p. ej. el autor del modelo)
  beneficiario: string; // a quién
  alcance: string; // qué permite, en sus propias palabras
  paises: readonly string[]; // países donde aplica
  referencia: string; // documento verificable: URL, número de contrato o correo archivado
  concedidaEl: string; // ISO
  caducaEl?: string; // ISO
  registradaPor: string; // id de la cuenta de administración
};

export function normalizarPais(entrada: string): string {
  const pais = entrada.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(pais)) throw new Error("Indica el país con su código de dos letras (por ejemplo, US, MX o ES).");
  return pais;
}

/** Región de licencia del esquema existente a partir del país indicado a mano. */
export function regionDePais(pais: string): Region {
  const codigo = normalizarPais(pais);
  if (codigo === "US") return "US";
  if (codigo === "GB") return "UK";
  if (codigo === "KR") return "KR";
  if (EU.has(codigo)) return "EU";
  return "OTHER";
}

export function validarAutorizacion(a: Autorizacion): string | null {
  for (const campo of ["recursoId", "titular", "beneficiario", "alcance", "referencia", "registradaPor"] as const) {
    if (!a[campo]?.trim()) return `Falta el campo «${campo}» de la autorización.`;
  }
  if (a.paises.length === 0) return "Indica en qué países aplica la autorización.";
  if (Number.isNaN(Date.parse(a.concedidaEl))) return "La fecha de concesión no es válida.";
  if (a.caducaEl && Number.isNaN(Date.parse(a.caducaEl))) return "La fecha de caducidad no es válida.";
  return null;
}

export type Decision = { permitido: boolean; motivo: string; autorizacion?: Autorizacion };

/**
 * ¿Se puede ejecutar el recurso en el país configurado? `excluidas` son las regiones que excluye su
 * licencia oficial (null = licencia aún no revisada). El país es el del equipo que EJECUTA: para un
 * worker se llama con la configuración de ese worker.
 */
export function decidir(recursoId: string, excluidas: readonly Region[] | null, config: ConfigLicencias, autorizaciones: readonly Autorizacion[], ahora = new Date()): Decision {
  const pais = normalizarPais(config.paisEjecucion);
  const region = regionDePais(pais);
  const cubrePais = (a: Autorizacion): boolean => a.paises.some((p) => {
    try { return normalizarPais(p) === pais; } catch { return false; } // país mal escrito: se ignora, no lanza
  });
  const vigente = autorizaciones.find((a) => a.recursoId === recursoId && validarAutorizacion(a) === null && cubrePais(a)
    && Date.parse(a.concedidaEl) <= ahora.getTime() && (!a.caducaEl || Date.parse(a.caducaEl) > ahora.getTime()));
  if (excluidas === null) {
    if (vigente) return { permitido: true, motivo: `Permitido por la autorización especial registrada (${vigente.referencia}).`, autorizacion: vigente };
    return {
      permitido: false,
      motivo: config.modoRevision === "manual"
        ? "La licencia de este recurso está pendiente de revisión manual por la administración."
        : "La licencia de este recurso todavía no está revisada.",
    };
  }
  if (!excluidas.includes(region)) return { permitido: true, motivo: "Su licencia permite usarlo en el país de ejecución indicado." };
  if (vigente) return { permitido: true, motivo: `La licencia excluye este país, pero hay una autorización especial registrada (${vigente.referencia}).`, autorizacion: vigente };
  return { permitido: false, motivo: `Su licencia oficial no permite usarlo en ${pais}${config.entorno === "servidor" ? " (país del servidor que lo ejecuta)" : ""}.` };
}
