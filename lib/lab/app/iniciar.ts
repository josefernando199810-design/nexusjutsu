// Arranque de la aplicación de laboratorio (separada de la app original de Nexusjutsu; no toca sus archivos ni datos).
// Uso: node --experimental-strip-types lib/lab/app/iniciar.ts [--datos <carpeta>] [--puerto 4600]
// Datos por defecto: ./.nexus-lab-datos (fuera de los datos reales de Nexusjutsu). Solo escucha en 127.0.0.1.
import { resolve } from "node:path";
import { crearEjecutores } from "./ejecutores/index.ts";
import { crearAplicacion } from "./servidor.ts";
import { crearServicios } from "./servicios.ts";

function argumento(nombre: string, porDefecto: string): string {
  const i = process.argv.indexOf(`--${nombre}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : porDefecto;
}

const datos = resolve(argumento("datos", ".nexus-lab-datos"));
const puerto = Number(argumento("puerto", "4600"));
const s = await crearServicios({ datos, ejecutores: crearEjecutores });
const informe = await s.arrancar();
const app = crearAplicacion(s);
const server = await app.escuchar(puerto);
console.log(`Nexusjutsu (laboratorio) en http://127.0.0.1:${puerto} · datos: ${datos}`);
console.log(`Recuperación al arrancar: ${JSON.stringify(informe)}`);
const cerrar = async () => { server.close(); await (s.detener ? s.detener() : s.trabajos.detener()); process.exit(0); };
process.on("SIGINT", cerrar);
process.on("SIGTERM", cerrar);
