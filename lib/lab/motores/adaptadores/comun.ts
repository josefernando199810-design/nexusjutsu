// Utilidades comunes de los adaptadores de motores (lib/lab/motores/adaptadores/).
// Qué hace: ejecutor «bloqueado» (nunca simula un éxito), nombres de archivo seguros y comprobación de rutas dentro de una raíz.
// Depende de: ../canalizacion.ts (EjecutorMotor, ErrorBloqueado). Sin verificar: Windows (rutas con unidad distinta).
import { resolve, sep } from "node:path";
import { ErrorBloqueado } from "../canalizacion.ts";
import type { EjecutorMotor } from "../canalizacion.ts";

/** Nombre de archivo simple derivado de un texto cualquiera (sin separadores, «..» ni caracteres raros). */
export function nombreSeguro(texto: string, defecto = "salida"): string {
  const limpio = texto.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[._]+/, "").slice(-80);
  return limpio || defecto;
}

/** Ruta absoluta de `ruta` si cae dentro de `raiz`; lanza Error en español si no. */
export function dentroDe(raiz: string, ruta: string): string {
  const base = resolve(raiz);
  const destino = resolve(base, ruta);
  if (destino !== base && !destino.startsWith(base + sep)) throw new Error("Una ruta queda fuera de la carpeta del trabajo; no se usa.");
  return destino;
}

/** Ejecutor de un motor que NO puede ejecutarse (no configurado, sin nodo…): la canalización queda «bloqueada» con el motivo. */
export function ejecutorBloqueado(motorId: string, motivo: string): EjecutorMotor {
  const texto = `${motorId}: ${motivo}`;
  return {
    async cargar() { throw new ErrorBloqueado(texto); },
    async ejecutar() { throw new ErrorBloqueado(texto); },
    async descargar() { /* nada cargado */ },
  };
}
