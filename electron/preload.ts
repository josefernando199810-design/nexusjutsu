// Preload con sandbox: solo expone una API mínima y fija; nada de ipcRenderer directo en la página.
import { contextBridge, ipcRenderer } from "electron";

export type ResultadoActualizacion = {
  estado: "actualizado" | "descargada" | "no-disponible" | "error";
  version?: string;
  mensaje: string;
};
export type ResultadoSimple = { ok: boolean; mensaje: string };
export type ResultadoCarpetaDatos = ResultadoSimple & { ruta?: string };
export type ResultadoElegirCarpeta = { ok: boolean; ruta?: string; mensaje?: string };

const api = {
  // Mismo contrato que components/ui/desktop.ts: { ok, ruta?, mensaje? } (cancelar = { ok: false }).
  chooseFolder: (titulo: string): Promise<ResultadoElegirCarpeta> => ipcRenderer.invoke("nx:choose-folder", String(titulo ?? "")),
  openPath: (ruta: string): Promise<ResultadoSimple> => ipcRenderer.invoke("nx:open-path", String(ruta ?? "")),
  appVersion: (): Promise<string> => ipcRenderer.invoke("nx:app-version"),
  checkForUpdates: (): Promise<ResultadoActualizacion> => ipcRenderer.invoke("nx:check-updates"),
  restartToUpdate: (): Promise<ResultadoSimple> => ipcRenderer.invoke("nx:restart-to-update"),
  setDataDir: (ruta: string): Promise<ResultadoCarpetaDatos> => ipcRenderer.invoke("nx:set-data-dir", String(ruta ?? "")),
};

export type NexusjutsuDesktopApi = typeof api;

contextBridge.exposeInMainWorld("nexusjutsuDesktop", api);
