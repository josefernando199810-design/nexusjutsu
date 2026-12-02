// Acceso remoto (fase 2) SIN dependencias de Electron ni imports relativos (se prueba con node --test).
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

export const PUERTO_REMOTO_POR_DEFECTO = 47860;

export type AccesoRemoto = { enabled: boolean; port: number };

/**
 * Lee remoteAccess de <carpetaDatos>/db/settings.json. Tolerante: archivo ausente, JSON dañado o valores no válidos
 * (puerto fuera de 1024-65535) dan el valor por defecto (desactivado). El servidor Next vuelve a validar al guardar.
 */
export function leerAccesoRemoto(carpetaDatos: string): AccesoRemoto {
  const porDefecto: AccesoRemoto = { enabled: false, port: PUERTO_REMOTO_POR_DEFECTO };
  try {
    const bruto = JSON.parse(readFileSync(join(carpetaDatos, "db", "settings.json"), "utf8")) as unknown;
    const remoto = bruto && typeof bruto === "object" ? (bruto as Record<string, unknown>).remoteAccess : undefined;
    if (!remoto || typeof remoto !== "object") return porDefecto;
    const { enabled, port } = remoto as Record<string, unknown>;
    const puertoValido = typeof port === "number" && Number.isInteger(port) && port >= 1024 && port <= 65535;
    return { enabled: enabled === true && puertoValido, port: puertoValido ? port : PUERTO_REMOTO_POR_DEFECTO };
  } catch {
    return porDefecto;
  }
}

/** Intenta escuchar en 127.0.0.1:puerto (0 = cualquiera libre) y devuelve si estaba libre y el puerto elegido. */
export function probarPuerto(puerto: number): Promise<{ libre: boolean; puerto: number }> {
  return new Promise((resolver) => {
    const servidor = createServer();
    servidor.once("error", () => resolver({ libre: false, puerto }));
    servidor.listen(puerto, "127.0.0.1", () => {
      const direccion = servidor.address();
      const elegido = typeof direccion === "object" && direccion ? direccion.port : 0;
      servidor.close(() => resolver({ libre: elegido > 0, puerto: elegido }));
    });
  });
}

/**
 * Elige el puerto del servidor. modo: "fijo" (acceso remoto activo y puerto libre), "ocupado" (activo pero el puerto
 * fijo está en uso: se usa uno aleatorio) o "local" (desactivado: aleatorio). Siempre se escucha en 127.0.0.1.
 */
export async function elegirPuerto(
  acceso: AccesoRemoto,
  probar: (puerto: number) => Promise<{ libre: boolean; puerto: number }> = probarPuerto,
): Promise<{ puerto: number; modo: "fijo" | "ocupado" | "local" }> {
  if (acceso.enabled) {
    const fijo = await probar(acceso.port);
    if (fijo.libre) return { puerto: acceso.port, modo: "fijo" };
  }
  const alterno = await probar(0);
  if (!alterno.libre) throw new Error("No se pudo reservar un puerto local.");
  return { puerto: alterno.puerto, modo: acceso.enabled ? "ocupado" : "local" };
}
