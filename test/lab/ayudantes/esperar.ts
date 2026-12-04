// Ayudante de pruebas: espera por CONDICIÓN (no por tiempo fijo). Evita carreras bajo carga: p. ej. la cola marca el trabajo
// «completado» y solo después crea el elemento de «Mis generaciones» (alCompletar → elementoId), así que leer el trabajo justo al
// verlo completado puede encontrar `elementoId` aún vacío. El límite es solo una red de seguridad y su mensaje dice qué faltaba.
export async function esperarCondicion<T>(descripcion: string, leer: () => Promise<T | null | undefined | false>, ms = 120_000, intervaloMs = 25): Promise<T> {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await leer();
    if (v) return v;
    if (Date.now() > fin) throw new Error(`Tiempo agotado esperando: ${descripcion}`);
    await new Promise((r) => setTimeout(r, intervaloMs));
  }
}
