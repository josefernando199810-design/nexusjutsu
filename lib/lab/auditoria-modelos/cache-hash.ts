// Caché de hashes por (ruta, tamaño, mtime): si cualquiera cambia, el hash anterior deja de valer. Persistente (JSON atómico).
// Reutiliza sha256Archivo y hashParcial de lib/lab/modelos/hash.ts. Cuenta los cálculos reales para poder demostrar «solo cuando hace falta».
import { hashParcial, sha256Archivo } from "../modelos/hash.ts";
import { escribirJsonAtomico, leerJson } from "./fsutil.ts";

type Fila = { tamano: number; mtimeMs: number; sha256?: string; parcial?: string };
export type EstadisticasHash = { sha256Calculados: number; sha256DeCache: number; parcialesCalculados: number; parcialesDeCache: number };

export class CacheHash {
  private filas: Record<string, Fila> = {};
  private sucia = false;
  readonly estadisticas: EstadisticasHash = { sha256Calculados: 0, sha256DeCache: 0, parcialesCalculados: 0, parcialesDeCache: 0 };
  private ruta: string | null;
  private bytesParcial: number;
  private onProgreso: ((ruta: string) => void) | undefined;
  constructor(ruta: string | null, bytesParcial = 4 * 1024 * 1024, onProgreso?: (ruta: string) => void) { this.ruta = ruta; this.bytesParcial = bytesParcial; this.onProgreso = onProgreso; }
  async cargar(): Promise<void> { if (this.ruta) this.filas = await leerJson<Record<string, Fila>>(this.ruta, {}); }
  async guardar(): Promise<void> { if (this.ruta && this.sucia) { await escribirJsonAtomico(this.ruta, this.filas); this.sucia = false; } }
  private vigente(ruta: string, tamano: number, mtimeMs: number): Fila {
    const f = this.filas[ruta];
    if (f && f.tamano === tamano && f.mtimeMs === mtimeMs) return f;
    const n: Fila = { tamano, mtimeMs };
    this.filas[ruta] = n; this.sucia = true;
    return n;
  }
  async parcial(ruta: string, tamano: number, mtimeMs: number): Promise<string> {
    const f = this.vigente(ruta, tamano, mtimeMs);
    if (f.parcial) { this.estadisticas.parcialesDeCache++; return f.parcial; }
    f.parcial = (await hashParcial(ruta, this.bytesParcial)).huella; this.sucia = true; this.estadisticas.parcialesCalculados++;
    return f.parcial;
  }
  async sha256(ruta: string, tamano: number, mtimeMs: number): Promise<string> {
    const f = this.vigente(ruta, tamano, mtimeMs);
    if (f.sha256) { this.estadisticas.sha256DeCache++; return f.sha256; }
    this.onProgreso?.(ruta);
    f.sha256 = await sha256Archivo(ruta); this.sucia = true; this.estadisticas.sha256Calculados++;
    await this.guardar(); // un SHA de varios GB no se pierde si el proceso muere
    return f.sha256;
  }
  conocido(ruta: string, tamano: number, mtimeMs: number): { sha256?: string; parcial?: string } {
    const f = this.filas[ruta];
    return f && f.tamano === tamano && f.mtimeMs === mtimeMs ? { sha256: f.sha256, parcial: f.parcial } : {};
  }
}
