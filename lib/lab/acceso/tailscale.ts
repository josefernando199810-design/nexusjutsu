// Fase 15 — Estado del acceso privado por Tailscale Serve (laboratorio, no integrado).
// Interpreta la salida JSON de `tailscale status --json` y `tailscale serve status --json` (solo lectura;
// este módulo nunca cambia la configuración de Tailscale) y comprueba que Nexusjutsu se sirve por HTTPS
// privado en el puerto configurado y que Funnel (exposición pública) NO está activo.
// Formato de los JSON según la documentación y el código de Tailscale conocidos: VERIFICAR con la versión
// instalada en el PC (`tailscale version`). Integración: Configuración → «Mis dispositivos» (fase 2) y
// docs/ACCESO_REMOTO.md. Pendiente: código QR de la URL (requiere un generador verificado).

export type EstadoAcceso = {
  tailscale: "no-instalado" | "detenido" | "activo";
  url: string | null; // https://<equipo>.<tailnet>.ts.net
  sirveNexusjutsu: boolean;
  funnelActivo: boolean;
  avisos: string[];
};

type StatusJson = { BackendState?: string; Self?: { DNSName?: string; Online?: boolean } };
type ServeBloque = {
  TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string }>;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
};
// ipn.ServeConfig: además de la raíz, las sesiones en primer plano van en Foreground[<sesión>] y los
// servicios en Services[<nombre>] (estos últimos sin Funnel propio).
type ServeJson = ServeBloque & {
  Foreground?: Record<string, ServeBloque>;
  Services?: Record<string, ServeBloque>;
};

const CLAVES_CONOCIDAS = new Set(["TCP", "Web", "AllowFunnel", "Foreground", "Services", "ETag"]);
const CLAVES_BLOQUE = new Set(["TCP", "Web", "AllowFunnel"]);

function parse<T>(texto: string | null): T | null {
  if (!texto?.trim()) return null;
  try { return JSON.parse(texto) as T; } catch { return null; }
}

const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)\/?$/;

export function estadoTailscale(statusTexto: string | null, serveTexto: string | null, puertoNexus: number): EstadoAcceso {
  const status = parse<StatusJson>(statusTexto);
  if (!status) return { tailscale: "no-instalado", url: null, sirveNexusjutsu: false, funnelActivo: false, avisos: ["No se encontró Tailscale en este equipo."] };
  if (status.BackendState !== "Running") return { tailscale: "detenido", url: null, sirveNexusjutsu: false, funnelActivo: false, avisos: ["Tailscale está instalado pero no conectado."] };
  const host = status.Self?.DNSName?.replace(/\.$/, "") ?? null;
  const serve = parse<ServeJson>(serveTexto) ?? {};
  const avisos: string[] = [];
  const bloques: { bloque: ServeBloque; origen: "raiz" | "primer-plano" | "servicio" }[] = [{ bloque: serve, origen: "raiz" }];
  for (const b of Object.values(serve.Foreground ?? {})) if (b && typeof b === "object") bloques.push({ bloque: b, origen: "primer-plano" });
  for (const b of Object.values(serve.Services ?? {})) if (b && typeof b === "object") bloques.push({ bloque: b, origen: "servicio" });
  const desconocidas = [
    ...Object.keys(serve).filter((k) => !CLAVES_CONOCIDAS.has(k)),
    ...bloques.slice(1).flatMap(({ bloque }) => Object.keys(bloque).filter((k) => !CLAVES_BLOQUE.has(k))),
  ];
  if (desconocidas.length > 0) {
    avisos.push(`La configuración de Tailscale tiene campos que no se reconocen (${[...new Set(desconocidas)].join(", ")}); no se puede asegurar que Funnel esté desactivado. Revisa «tailscale serve status».`);
  }
  const funnelActivo = bloques.some(({ bloque }) => Object.values(bloque.AllowFunnel ?? {}).some(Boolean));
  if (funnelActivo) avisos.push("Funnel está activo: Nexusjutsu quedaría expuesto a Internet. Desactívalo con «tailscale funnel reset».");
  let sirve = false;
  let url: string | null = null;
  for (const { bloque, origen } of bloques) {
    for (const [clave, web] of Object.entries(bloque.Web ?? {})) {
      const proxy = web.Handlers?.["/"]?.Proxy ?? "";
      const coincide = LOCAL.exec(proxy);
      if (coincide && Number(coincide[2]) === puertoNexus) {
        const [nombre, puerto] = clave.split(":");
        if (bloque.TCP?.[puerto]?.HTTPS !== true) { avisos.push("Tailscale sirve Nexusjutsu sin HTTPS."); continue; }
        sirve = true;
        url = `https://${nombre}${puerto === "443" ? "" : `:${puerto}`}`;
        if (origen === "primer-plano") avisos.push("Nexusjutsu se sirve en primer plano: se corta al cerrar esa sesión. Usa «tailscale serve --bg».");
      } else if (proxy && !coincide) {
        avisos.push(`Tailscale reenvía a una dirección que no es local (${proxy}).`);
      }
    }
  }
  if (!sirve) avisos.push(`Nexusjutsu no se está sirviendo. Ejecuta: tailscale serve --bg ${puertoNexus}`);
  return { tailscale: "activo", url: url ?? (host && sirve ? `https://${host}` : null), sirveNexusjutsu: sirve, funnelActivo, avisos };
}
