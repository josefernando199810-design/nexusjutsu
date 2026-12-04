#!/usr/bin/env node
// Auditoría de modelos de Nexusjutsu (Bloque M): multidisco sin copiar, motor reanudable de pruebas, clasificación, NO_UTIL_NEXUSJUTSU y
// consolidación. Uso:  node --experimental-strip-types scripts/auditoria/modelos.mjs <subcomando> [opciones]   (ver --ayuda y
// docs/lab/auditoria/AUDITORIA_MODELOS.md). Ejecutar con `--experimental-strip-types` (Node 22) o Node ≥ 23.6 sin flag.
// Salida por defecto: D:\NexusjutsuData\auditoria en Windows; un directorio temporal en otros sistemas. Código de salida: 0 · 1 fallos · 2 argumentos.
import { ejecutarCli } from "../../lib/lab/auditoria-modelos/cli.ts";

const codigo = await ejecutarCli(process.argv.slice(2), { out: (t) => console.log(t), err: (t) => console.error(t) });
process.exit(codigo);
