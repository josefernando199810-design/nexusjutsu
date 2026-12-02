// Puente opcional con la aplicación de escritorio (Electron). En el navegador no existe:
// compruébalo siempre con desktop() antes de usarlo.

export type DesktopResult = { ok: boolean; mensaje?: string };
export type DesktopBridge = {
  chooseFolder?: (titulo: string) => Promise<{ ok: boolean; ruta?: string; mensaje?: string }>;
  openPath?: (ruta: string) => Promise<DesktopResult>;
  appVersion?: () => string | Promise<string>;
  checkForUpdates?: () => Promise<{ estado: string; version?: string | null; mensaje?: string | null }>;
  restartToUpdate?: () => void | Promise<void>;
  setDataDir?: (ruta: string) => Promise<DesktopResult>;
};

declare global {
  interface Window {
    nexusjutsuDesktop?: DesktopBridge;
  }
}

export function desktop(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.nexusjutsuDesktop ?? null;
}
