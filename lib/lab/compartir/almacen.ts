// Almacén en memoria para la biblioteca compartida (Fase 14, laboratorio, no integrado).
// Qué hace: doble SIMULADO con la misma forma que lib/store (list/get/insert/update/remove). Al integrarse se sustituye por
// lib/store de la versión de Codex (una colección JSON atómica por tabla). Sin verificar: concurrencia entre procesos.
export type Fila = { id: string; [clave: string]: unknown };
export type Almacen<T extends Fila> = {
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  insert(item: Omit<T, "id">): Promise<T>;
  update(id: string, patch: Partial<Omit<T, "id">>): Promise<T | null>;
  remove(id: string): Promise<boolean>;
};

export function crearAlmacenMemoria<T extends Fila>(prefijo = "m"): Almacen<T> {
  const filas: T[] = [];
  let contador = 0;
  return {
    async list() { return filas.map((f) => structuredClone(f)); },
    async get(id) { const f = filas.find((x) => x.id === id); return f ? structuredClone(f) : null; },
    async insert(item) { const fila = { ...structuredClone(item), id: `${prefijo}${++contador}` } as T; filas.push(fila); return structuredClone(fila); },
    async update(id, patch) {
      const i = filas.findIndex((x) => x.id === id);
      if (i === -1) return null;
      filas[i] = { ...filas[i], ...structuredClone(patch), id } as T;
      return structuredClone(filas[i]);
    },
    async remove(id) { const i = filas.findIndex((x) => x.id === id); if (i === -1) return false; filas.splice(i, 1); return true; },
  };
}
