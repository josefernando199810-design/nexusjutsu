// Validación estructural de workflows contra un esquema con la forma de GET /object_info de ComfyUI (Fase 6.8).
// Qué hace: nodos desconocidos (dependencia faltante; NO se instala nada), entradas requeridas, enlaces rotos o con índice de
// salida fuera de rango, tipos incompatibles, combos fuera de lista, nodos de salida, dependencias (modelos, LoRA, nodos
// personalizados) y campos peligrosos (rutas absolutas o con "..", URLs externas). Los grafos visuales solo se validan
// estructuralmente y se marcan "requiere conversión a API" (la conversión no se hace aquí).
// Al integrarse: el esquema lo aporta quien llame (respuesta de /object_info del motor local o un JSON guardado);
// el inspector por lote de Codex puede usar validarWorkflow() tal cual. Sin dependencias.
// Sin verificar: contra un /object_info real completo (las pruebas usan un esquema pequeño de prueba y grafos reales sin esquema).
import { detectFormat, esObjeto, type Formato } from "./formato.ts";

export type EsquemaNodos = Record<string, NodoEsquema>;
export type NodoEsquema = {
  input?: { required?: Record<string, unknown[]>; optional?: Record<string, unknown[]> };
  output?: unknown[];
  output_node?: boolean;
  python_module?: string;
};

export type Incidencia = { nivel: "error" | "advertencia"; codigo: string; mensaje: string; nodo?: string; entrada?: string };
export type DependenciaModelo = { tipo: string; nombre: string; usadoPor: string[] };
export type Dependencias = {
  clases: string[];
  modelos: DependenciaModelo[]; // checkpoints, vae, clip, unet… (sin LoRA)
  loras: DependenciaModelo[];
  nodosFaltantes: string[]; // clases que el esquema no conoce: hay que instalarlas a mano, aquí no se instala nada
  nodosPersonalizados: string[]; // clases cuyo python_module empieza por custom_nodes, más las faltantes
};
export type Informe = {
  formato: Formato;
  valido: boolean;
  requiereConversion: boolean;
  tieneSalida: boolean | null; // null = no aplicable (visual)
  incidencias: Incidencia[];
  dependencias: Dependencias;
};

const TIPO_POR_CLAVE: Record<string, string> = {
  ckpt_name: "checkpoint", lora_name: "lora", unet_name: "unet", vae_name: "vae", clip_name: "clip", clip_name1: "clip", clip_name2: "clip",
  clip_name3: "clip", model_name: "modelo", control_net_name: "controlnet", style_model_name: "style", gligen_name: "gligen", upscale_model_name: "upscale",
};
const EXT_MODELO = /\.(safetensors|ckpt|pt|pth|gguf|bin|onnx)$/i;
const SOLO_FRONTAL = new Set(["Reroute", "Note", "MarkdownNote", "PrimitiveNode", "Group"]);
const SALIDA_POR_NOMBRE = /^(Save|Preview)/;

const RUTA_ABSOLUTA = /^(\/|[A-Za-z]:[\\/]|\\\\)/;
const RUTA_PADRE = /(^|[\\/])\.\.([\\/]|$)/;
const URL_EXTERNA = /\b(https?|ftp):\/\/\S+/i;

export function esEnlace(valor: unknown): valor is [string | number, number] {
  return Array.isArray(valor) && valor.length === 2 && (typeof valor[0] === "string" || typeof valor[0] === "number") && Number.isInteger(valor[1]) && (valor[1] as number) >= 0;
}

const PROFUNDIDAD_MAXIMA = 8;
// Recorre cadenas anidadas (arrays/objetos) con límite de profundidad y de cantidad.
function revisarValor(valor: unknown, nodo: string, entrada: string, incidencias: Incidencia[], profundidad = 0, restantes = { n: 5000 }) {
  if (restantes.n-- <= 0) return;
  if (typeof valor === "string") revisarTexto(valor, nodo, entrada, incidencias);
  else if (profundidad >= PROFUNDIDAD_MAXIMA) return;
  else if (Array.isArray(valor)) for (const v of valor) revisarValor(v, nodo, entrada, incidencias, profundidad + 1, restantes);
  else if (esObjeto(valor)) for (const v of Object.values(valor)) revisarValor(v, nodo, entrada, incidencias, profundidad + 1, restantes);
}

function revisarTexto(texto: string, nodo: string, entrada: string, incidencias: Incidencia[]) {
  if (RUTA_ABSOLUTA.test(texto) && texto.split("\n").length === 1) {
    incidencias.push({ nivel: "error", codigo: "ruta_absoluta", mensaje: `La entrada "${entrada}" del nodo ${nodo} contiene una ruta absoluta.`, nodo, entrada });
  } else if (RUTA_PADRE.test(texto)) {
    incidencias.push({ nivel: "error", codigo: "ruta_padre", mensaje: `La entrada "${entrada}" del nodo ${nodo} contiene una ruta con "..".`, nodo, entrada });
  }
  if (URL_EXTERNA.test(texto)) {
    incidencias.push({ nivel: "advertencia", codigo: "url_externa", mensaje: `La entrada "${entrada}" del nodo ${nodo} contiene una URL externa.`, nodo, entrada });
  }
}

type Acumulador = Map<string, DependenciaModelo>;
function anotarModelo(acc: Acumulador, tipo: string, nombre: string, nodo: string) {
  const clave = `${tipo}\u0000${nombre}`;
  const actual = acc.get(clave);
  if (actual) {
    if (!actual.usadoPor.includes(nodo)) actual.usadoPor.push(nodo);
  } else acc.set(clave, { tipo, nombre, usadoPor: [nodo] });
}
function repartir(acc: Acumulador): Pick<Dependencias, "modelos" | "loras"> {
  const todos = [...acc.values()].sort((a, b) => (a.tipo + a.nombre < b.tipo + b.nombre ? -1 : 1));
  return { modelos: todos.filter((d) => d.tipo !== "lora"), loras: todos.filter((d) => d.tipo === "lora") };
}
function tipoModelo(clave: string, valor: string): string | null {
  if (Object.hasOwn(TIPO_POR_CLAVE, clave)) return TIPO_POR_CLAVE[clave];
  if (/(_name\d*|_file)$/.test(clave) && EXT_MODELO.test(valor)) return "modelo";
  return null;
}

function opcionesCombo(spec: unknown[] | undefined): string[] | null {
  if (!spec) return null;
  if (Array.isArray(spec[0])) return spec[0] as string[];
  if (spec[0] === "COMBO" && esObjeto(spec[1]) && Array.isArray(spec[1].options)) return spec[1].options as string[];
  return null;
}
function tipoDeEntrada(spec: unknown[] | undefined): string | null {
  if (!spec) return null;
  if (opcionesCombo(spec)) return "COMBO";
  return typeof spec[0] === "string" ? spec[0] : null;
}
function tipoDeSalida(salida: unknown): string | null {
  if (Array.isArray(salida)) return "COMBO";
  return typeof salida === "string" ? salida : null;
}
function compatibles(salida: string, entrada: string): boolean {
  if (salida === "*" || entrada === "*" || salida === "COMBO" || entrada === "COMBO") return true;
  return entrada.split(",").map((t) => t.trim()).includes(salida);
}

function dependenciasVacias(): Dependencias {
  return { clases: [], modelos: [], loras: [], nodosFaltantes: [], nodosPersonalizados: [] };
}

/** Bloque I: comprueba un valor literal contra [TIPO, {min,max}] del /object_info (INT, FLOAT, STRING, BOOLEAN). Devuelve el problema o null. */
function problemaEscalar(spec: unknown[], valor: unknown): string | null {
  const tipo = typeof spec[0] === "string" ? spec[0] : null;
  const o = esObjeto(spec[1]) ? spec[1] : {};
  const min = typeof o.min === "number" ? o.min : null, max = typeof o.max === "number" ? o.max : null;
  if (tipo === "INT" || tipo === "FLOAT") {
    if (typeof valor !== "number" || !Number.isFinite(valor)) return `debe ser un número (${tipo})`;
    if (tipo === "INT" && !Number.isInteger(valor)) return "debe ser un entero";
    if (min !== null && valor < min) return `es menor que el mínimo ${min}`;
    if (max !== null && valor > max) return `es mayor que el máximo ${max}`;
  } else if (tipo === "STRING") {
    if (typeof valor !== "string") return "debe ser texto";
  } else if (tipo === "BOOLEAN") {
    if (typeof valor !== "boolean") return "debe ser verdadero o falso";
  }
  return null;
}

function validarApi(grafo: Record<string, Record<string, unknown>>, esquema: EsquemaNodos | undefined, valores = false): Informe {
  const incidencias: Incidencia[] = [];
  const modelos: Acumulador = new Map();
  const clases = new Set<string>();
  const faltantes = new Set<string>();
  const personalizados = new Set<string>();
  let tieneSalida = false;

  for (const [id, nodo] of Object.entries(grafo)) {
    const clase = nodo.class_type as string;
    const entradas = nodo.inputs as Record<string, unknown>;
    clases.add(clase);
    const definicion = esquema && Object.hasOwn(esquema, clase) ? esquema[clase] : undefined;
    if (esquema) {
      if (!definicion) {
        faltantes.add(clase);
        incidencias.push({ nivel: "error", codigo: "nodo_desconocido", mensaje: `Falta el nodo "${clase}" (nodo ${id}). Instálalo manualmente; no se instala nada automáticamente.`, nodo: id });
      } else if (definicion.python_module?.startsWith("custom_nodes")) personalizados.add(clase);
      if (definicion?.output_node) tieneSalida = true;
    } else if (SALIDA_POR_NOMBRE.test(clase)) tieneSalida = true;

    for (const [clave, valor] of Object.entries(entradas)) {
      if (typeof valor === "string") {
        const tipo = tipoModelo(clave, valor);
        if (tipo) anotarModelo(modelos, tipo, valor, id);
      }
      revisarValor(valor, id, clave, incidencias);
    }
    if (!definicion) {
      // Sin esquema (o clase desconocida) solo se comprueban los enlaces.
      for (const [clave, valor] of Object.entries(entradas)) comprobarEnlace(grafo, esquema, id, clave, valor, undefined, incidencias);
      continue;
    }
    const requeridas = definicion.input?.required ?? {};
    const opcionales = definicion.input?.optional ?? {};
    for (const clave of Object.keys(requeridas)) {
      if (entradas[clave] === undefined) incidencias.push({ nivel: "error", codigo: "entrada_requerida", mensaje: `Al nodo ${id} (${clase}) le falta la entrada requerida "${clave}".`, nodo: id, entrada: clave });
    }
    for (const [clave, valor] of Object.entries(entradas)) {
      const spec = (Object.hasOwn(requeridas, clave) ? requeridas[clave] : undefined) ?? (Object.hasOwn(opcionales, clave) ? opcionales[clave] : undefined);
      if (!spec) {
        incidencias.push({ nivel: "advertencia", codigo: "entrada_desconocida", mensaje: `El nodo ${id} (${clase}) tiene la entrada "${clave}", que el esquema no define.`, nodo: id, entrada: clave });
        continue;
      }
      if (esEnlace(valor)) {
        comprobarEnlace(grafo, esquema, id, clave, valor, tipoDeEntrada(spec), incidencias);
        continue;
      }
      const opciones = opcionesCombo(spec);
      // Un marcador de plantilla entero ({{video}}, {{ref1}}…) lo sustituye el laboratorio al ejecutar (app/ejecutores/plantillas.ts).
      if (typeof valor === "string" && /^\{\{[a-z0-9]{1,12}\}\}$/.test(valor)) continue;
      if (opciones && (typeof valor === "string" || typeof valor === "number") && !opciones.includes(valor as string)) {
        incidencias.push({ nivel: "error", codigo: "combo_invalido", mensaje: `El valor "${String(valor)}" de "${clave}" en el nodo ${id} (${clase}) no está entre las opciones disponibles.`, nodo: id, entrada: clave });
      } else if (valores && !opciones) {
        const problema = problemaEscalar(spec, valor);
        if (problema) incidencias.push({ nivel: "error", codigo: "valor_invalido", mensaje: `El valor ${JSON.stringify(valor)} de "${clave}" en el nodo ${id} (${clase}) ${problema}.`, nodo: id, entrada: clave });
      }
    }
  }
  if (!tieneSalida) incidencias.push({ nivel: "error", codigo: "sin_salida", mensaje: "El grafo no tiene ningún nodo de salida (por ejemplo SaveImage), así que no produciría nada." });

  const reparto = repartir(modelos);
  return {
    formato: "api",
    valido: !incidencias.some((i) => i.nivel === "error"),
    requiereConversion: false,
    tieneSalida,
    incidencias,
    dependencias: { clases: [...clases].sort(), ...reparto, nodosFaltantes: [...faltantes].sort(), nodosPersonalizados: [...new Set([...personalizados, ...faltantes])].sort() },
  };
}

function comprobarEnlace(grafo: Record<string, Record<string, unknown>>, esquema: EsquemaNodos | undefined, id: string, clave: string, valor: unknown, tipoEntrada: string | null | undefined, incidencias: Incidencia[]) {
  if (!esEnlace(valor)) return;
  const origenId = String(valor[0]);
  const origen = Object.hasOwn(grafo, origenId) ? grafo[origenId] : undefined;
  if (!origen) {
    incidencias.push({ nivel: "error", codigo: "enlace_roto", mensaje: `La entrada "${clave}" del nodo ${id} apunta al nodo inexistente ${origenId}.`, nodo: id, entrada: clave });
    return;
  }
  const claseOrigen = origen.class_type as string;
  const salidas = esquema && Object.hasOwn(esquema, claseOrigen) ? esquema[claseOrigen]?.output : undefined;
  if (!salidas) return;
  if (valor[1] >= salidas.length) {
    incidencias.push({ nivel: "error", codigo: "salida_fuera_de_rango", mensaje: `La entrada "${clave}" del nodo ${id} usa la salida ${valor[1]} del nodo ${origenId}, que solo tiene ${salidas.length}.`, nodo: id, entrada: clave });
    return;
  }
  const tipoSalida = tipoDeSalida(salidas[valor[1]]);
  if (tipoSalida && tipoEntrada && !compatibles(tipoSalida, tipoEntrada)) {
    incidencias.push({ nivel: "error", codigo: "tipo_incompatible", mensaje: `La entrada "${clave}" del nodo ${id} espera ${tipoEntrada}, pero el nodo ${origenId} entrega ${tipoSalida}.`, nodo: id, entrada: clave });
  }
}

function validarVisual(grafo: Record<string, unknown>, esquema: EsquemaNodos | undefined): Informe {
  const incidencias: Incidencia[] = [];
  const nodos = (grafo.nodes as unknown[]).filter(esObjeto);
  const ids = new Set<string>();
  const clases = new Set<string>();
  const faltantes = new Set<string>();
  const modelos: Acumulador = new Map();
  for (const nodo of nodos) {
    const id = String(nodo.id);
    if (ids.has(id)) incidencias.push({ nivel: "error", codigo: "nodo_duplicado", mensaje: `Hay dos nodos con el id ${id}.`, nodo: id });
    ids.add(id);
    const clase = typeof nodo.type === "string" ? nodo.type : "";
    if (!clase) incidencias.push({ nivel: "error", codigo: "nodo_sin_tipo", mensaje: `El nodo ${id} no tiene tipo.`, nodo: id });
    else if (!SOLO_FRONTAL.has(clase)) {
      clases.add(clase);
      if (esquema && !Object.hasOwn(esquema, clase)) {
        faltantes.add(clase);
        incidencias.push({ nivel: "error", codigo: "nodo_desconocido", mensaje: `Falta el nodo "${clase}" (nodo ${id}). Instálalo manualmente; no se instala nada automáticamente.`, nodo: id });
      }
    }
    if (Array.isArray(nodo.widgets_values)) {
      for (const valor of nodo.widgets_values) {
        if (typeof valor === "string" && EXT_MODELO.test(valor)) anotarModelo(modelos, clase === "LoraLoader" || clase === "LoraLoaderModelOnly" ? "lora" : "modelo", valor, id);
        revisarValor(valor, id, "widgets_values", incidencias);
      }
    }
  }
  const idsEnlace = new Set<string>();
  for (const enlace of grafo.links as unknown[]) {
    let linkId: unknown, origen: unknown, destino: unknown;
    if (Array.isArray(enlace)) [linkId, origen, , destino] = enlace;
    else if (esObjeto(enlace)) ({ id: linkId, origin_id: origen, target_id: destino } = enlace);
    else {
      incidencias.push({ nivel: "error", codigo: "enlace_invalido", mensaje: "Hay un enlace con formato no reconocido." });
      continue;
    }
    idsEnlace.add(String(linkId));
    if (!ids.has(String(origen)) || !ids.has(String(destino))) {
      incidencias.push({ nivel: "error", codigo: "enlace_roto", mensaje: `El enlace ${String(linkId)} conecta con un nodo inexistente (${String(origen)} → ${String(destino)}).` });
    }
  }
  for (const nodo of nodos) {
    if (!Array.isArray(nodo.inputs)) continue;
    for (const entrada of nodo.inputs) {
      if (esObjeto(entrada) && entrada.link != null && !idsEnlace.has(String(entrada.link))) {
        incidencias.push({ nivel: "error", codigo: "enlace_roto", mensaje: `El nodo ${String(nodo.id)} referencia el enlace inexistente ${String(entrada.link)}.`, nodo: String(nodo.id) });
      }
    }
  }
  incidencias.push({ nivel: "advertencia", codigo: "requiere_conversion", mensaje: "Es un workflow visual: requiere conversión a formato API antes de poder ejecutarse." });
  const reparto = repartir(modelos);
  return {
    formato: "visual",
    valido: !incidencias.some((i) => i.nivel === "error"),
    requiereConversion: true,
    tieneSalida: null,
    incidencias,
    dependencias: { clases: [...clases].sort(), ...reparto, nodosFaltantes: [...faltantes].sort(), nodosPersonalizados: [...faltantes].sort() },
  };
}

/** `opciones.valores`: además comprueba tipos y rangos (min/max) de los valores literales contra el /object_info (Bloque I; por defecto no). */
export function validarWorkflow(json: unknown, esquema?: EsquemaNodos, opciones: { valores?: boolean } = {}): Informe {
  const formato = detectFormat(json);
  if (formato === "api") return validarApi(json as Record<string, Record<string, unknown>>, esquema, opciones.valores === true);
  if (formato === "visual") return validarVisual(json as Record<string, unknown>, esquema);
  return {
    formato,
    valido: false,
    requiereConversion: false,
    tieneSalida: null,
    incidencias: [{ nivel: "error", codigo: "formato_desconocido", mensaje: "No parece un workflow de ComfyUI (ni formato visual ni formato API)." }],
    dependencias: dependenciasVacias(),
  };
}
