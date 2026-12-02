import type { Server } from "node:net";

// Next is already listening when register() runs, so check the real bound addresses rather than request headers.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { configuredPassword, loopbackOnly, MIN_PASSWORD_LENGTH, PASSWORD_REQUIRED, PASSWORD_TOO_SHORT } = await import("./lib/http.ts");
    const password = configuredPassword();
    if (password && password.length < MIN_PASSWORD_LENGTH) {
      console.error(PASSWORD_TOO_SHORT);
      process.exit(1);
    }
    if (!password) {
      const { Server } = await import("node:net");
      // _getActiveHandles() is undocumented; if it ever finds no listening server, this fails closed.
      const handles = (process as unknown as { _getActiveHandles(): unknown[] })._getActiveHandles();
      const servers = handles.filter((handle): handle is Server => handle instanceof Server && handle.listening);
      if (!loopbackOnly(servers.map((server) => server.address()))) {
        console.error(PASSWORD_REQUIRED);
        process.exit(1);
      }
    }
  }
  // Fuera de la app de escritorio, con cuentas creadas y sin token ni contraseña: se avisa (ver docs/SEGURIDAD.md).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ exposureWarning, configuredPassword }, { hasUsers }] = await Promise.all([import("./lib/http.ts"), import("./lib/auth/users.ts")]);
    const warning = exposureWarning({ hasUsers: await hasUsers().catch(() => false), token: Boolean(process.env.NEXUSJUTSU_SESSION_TOKEN), password: Boolean(configuredPassword()) });
    if (warning) console.warn(warning);
  }
  // Motor gestionado (lo activa la app de escritorio): arranca ComfyUI en segundo plano, sin bloquear el arranque de Next.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXUSJUTSU_MANAGED_ENGINE === "1") {
    // Antes de atender ninguna petición (Next espera a register()): ningún cliente usa 8188 ni la nube por defecto.
    const engine = await import("./lib/engine/supervisor.ts");
    engine.lockManagedUrls();
    void engine.startManagedEngine().catch(() => undefined);
  }
}
