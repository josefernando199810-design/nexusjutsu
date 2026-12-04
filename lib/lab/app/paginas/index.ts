// Registro de todas las pantallas. Cada módulo de paginas/ es de un solo dueño; aquí solo se enumeran.
import type { Rutas } from "../servidor.ts";
import { registrarAcceso } from "./acceso.ts";
import { registrarSubidas } from "./subidas.ts";
import { registrar as inicio } from "./inicio.ts";
import { registrar as sistema } from "./sistema.ts";
import { registrar as prompts } from "./prompts.ts";
import { registrarAsistenteApi } from "./asistente-api.ts";
import { registrar as imagen } from "./imagen.ts";
import { registrar as video } from "./video.ts";
import { registrar as genjutsu } from "./genjutsu.ts";
import { registrar as motion } from "./motion.ts";
import { registrar as biblioteca } from "./biblioteca.ts";
import { registrar as cola } from "./cola.ts";
import { registrar as modelos } from "./modelos.ts";
import { registrar as carpetasVigiladas } from "./carpetas-vigiladas.ts";
import { registrar as buscador } from "./buscador.ts";
import { registrar as secuencia } from "./secuencia.ts";

export function registrarPaginas(r: Rutas) {
  registrarAcceso(r);
  registrarSubidas(r);
  inicio(r);
  sistema(r);
  prompts(r);
  registrarAsistenteApi(r);
  imagen(r);
  video(r);
  genjutsu(r);
  motion(r);
  biblioteca(r);
  cola(r);
  modelos(r);
  carpetasVigiladas(r);
  buscador(r);
  secuencia(r);
}
