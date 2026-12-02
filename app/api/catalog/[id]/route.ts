import { modelRoute } from "../../../../lib/models/service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Desinstalar: borra los archivos del modelo que no usa otro modelo instalado.
export const DELETE = modelRoute("uninstall");
