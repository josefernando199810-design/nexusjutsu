// Gestiona el servidor standalone de Next (se ejecuta con el Node de Electron) en 127.0.0.1.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, type WriteStream } from "node:fs";
import { get } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { CABECERA_SESION, entornoServidor } from "./seguridad";

export type OpcionesServidor = {
  carpetaServidor: string;
  carpetaDatos: string;
  carpetaRecursos: string;
  motorGestionado: boolean;
  /** Token aleatorio de este arranque: el servidor rechaza toda petición que no lo traiga (cookie o cabecera). */
  tokenSesion: string;
  /** App empaquetada: el entorno del servidor se construye con lista blanca (ver seguridad.ts). */
  empaquetada: boolean;
};

export class ServidorNext {
  puerto = 0;
  private hijo: ChildProcess | null = null;
  private registro: WriteStream | null = null;
  private cola = "";
  private cerrando = false;
  /** Se llama si el servidor termina cuando nadie lo ha pedido. */
  onCaida: ((codigo: number | null) => void) | null = null;

  constructor(private opciones: OpcionesServidor) {}

  get origen() {
    return `http://127.0.0.1:${this.puerto}`;
  }

  /** Últimas líneas de salida del servidor, para mostrarlas si falla. */
  get ultimaSalida() {
    return this.cola.trim();
  }

  async iniciar(esperaMs = 90_000) {
    const { carpetaServidor, carpetaDatos, carpetaRecursos, motorGestionado, tokenSesion, empaquetada } = this.opciones;
    const script = join(carpetaServidor, "server.js");
    if (!existsSync(script)) throw new Error(`No se encuentra el servidor interno (${script}).`);
    this.cerrando = false;
    this.cola = "";
    this.puerto = await puertoLibre();
    const carpetaLogs = join(carpetaDatos, "logs");
    mkdirSync(carpetaLogs, { recursive: true });
    this.registro?.end();
    this.registro = createWriteStream(join(carpetaLogs, "app-servidor.log"), { flags: "a" });
    const hijo = spawn(process.execPath, [script], {
      cwd: carpetaServidor, // los flujos se leen con process.cwd()/workflows
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      // ELECTRON_RUN_AS_NODE exige el fusible runAsNode activo (ver electron-builder.yml y docs/SEGURIDAD.md).
      env: entornoServidor(
        process.env,
        {
          ELECTRON_RUN_AS_NODE: "1",
          HOSTNAME: "127.0.0.1",
          PORT: String(this.puerto),
          NODE_ENV: "production",
          NEXUSJUTSU_DATA_DIR: carpetaDatos,
          NEXUSJUTSU_RESOURCES_DIR: carpetaRecursos,
          NEXUSJUTSU_MANAGED_ENGINE: motorGestionado ? "1" : "0",
          NEXUSJUTSU_SESSION_TOKEN: tokenSesion,
          NEXT_TELEMETRY_DISABLED: "1",
        },
        empaquetada,
      ),
    });
    this.hijo = hijo;
    const recoger = (trozo: Buffer) => {
      this.registro?.write(trozo);
      this.cola = (this.cola + trozo.toString("utf8")).slice(-4000);
    };
    hijo.stdout?.on("data", recoger);
    hijo.stderr?.on("data", recoger);
    let terminado: number | null | undefined;
    hijo.on("error", (e) => {
      this.cola += `\n${e.message}`;
      terminado = null;
    });
    hijo.on("exit", (codigo) => {
      terminado = codigo;
      if (this.hijo === hijo) this.hijo = null;
      if (!this.cerrando) this.onCaida?.(codigo);
    });

    const limite = Date.now() + esperaMs;
    while (Date.now() < limite) {
      if (terminado !== undefined) throw new Error(`El servidor interno se detuvo al arrancar (código ${terminado ?? "desconocido"}).`);
      if ((await estado(`${this.origen}/`, 4000, tokenSesion)) === 200) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    this.detener();
    throw new Error("El servidor interno no respondió a tiempo.");
  }

  /** Mata el árbol completo (en Windows también ComfyUI, que cuelga del servidor). */
  detener() {
    this.cerrando = true;
    const hijo = this.hijo;
    this.hijo = null;
    if (hijo?.pid && hijo.exitCode === null) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(hijo.pid), "/T", "/F"], { windowsHide: true, timeout: 15_000 });
      } else {
        hijo.kill("SIGKILL");
      }
    }
    this.registro?.end();
    this.registro = null;
  }
}

/** Código HTTP de un GET local; con `token` envía la cabecera de sesión (sin él, el servidor debe rechazarlo). */
export function estado(url: string, tiempoMs = 4000, token?: string): Promise<number | null> {
  return new Promise((resolver) => {
    const peticion = get(url, { timeout: tiempoMs, headers: token ? { [CABECERA_SESION]: token } : {} }, (respuesta) => {
      respuesta.resume();
      resolver(respuesta.statusCode ?? null);
    });
    peticion.on("timeout", () => {
      peticion.destroy();
      resolver(null);
    });
    peticion.on("error", () => resolver(null));
  });
}

function puertoLibre(): Promise<number> {
  return new Promise((resolver, rechazar) => {
    const servidor = createServer();
    servidor.once("error", rechazar);
    servidor.listen(0, "127.0.0.1", () => {
      const direccion = servidor.address();
      const puerto = typeof direccion === "object" && direccion ? direccion.port : 0;
      servidor.close(() => (puerto ? resolver(puerto) : rechazar(new Error("No se pudo reservar un puerto local."))));
    });
  });
}
