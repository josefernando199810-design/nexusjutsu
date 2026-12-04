/**
 * Importador de modelos (Fase 6.1-6.3): error común.
 *
 * Integración: ninguna dependencia; puede sustituirse por el sistema de errores de Codex.
 * Sin verificar: uso desde la API/UI real (los mensajes están pensados para mostrarse tal cual).
 */

export type CodigoErrorImportador =
  | "cabecera_invalida"
  | "cabecera_truncada"
  | "cabecera_demasiado_grande"
  | "formato_no_soportado"
  | "ruta_invalida"
  | "fuera_de_raices"
  | "limite_superado"
  | "plan_invalido"
  | "verificacion_fallida"
  | "conflicto_destino";

export class ImportadorError extends Error {
  code: CodigoErrorImportador;
  constructor(code: CodigoErrorImportador, mensaje: string) {
    super(mensaje);
    this.name = "ImportadorError";
    this.code = code;
  }
}
