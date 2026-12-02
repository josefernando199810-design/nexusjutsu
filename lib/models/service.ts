// Capa de servicio de las rutas /api/catalog y /api/downloads.
import type { CatalogItem, HardwareInfo, ModelEntry } from "../contracts.ts";
import { requireAccess } from "../auth/access.ts";
import { HttpError } from "../http.ts";
import { classify } from "./compat.ts";
import { getContext, type ModelsContext } from "./context.ts";
import { installInfo, installState, repair, uninstall, verify } from "./state.ts";

export type ModelAction = "download" | "pause" | "resume" | "cancel" | "verify" | "uninstall";

export function findModel(id: string, ctx: ModelsContext = getContext()): ModelEntry {
  const model = /^[a-z0-9][a-z0-9._-]*$/i.test(id) ? ctx.env.getCatalog().find((m) => m.id === id) : undefined;
  if (!model) throw new HttpError(404, "Ese modelo no existe en el catálogo.");
  return model;
}

export async function buildItem(model: ModelEntry, hardware: HardwareInfo | null, ctx: ModelsContext = getContext()): Promise<CatalogItem> {
  const region = await ctx.env.getRegion();
  const { compatibility, reason } = classify(model, hardware);
  const gated = model.gated === true;
  const needsToken = gated && !(await ctx.env.getHfToken());
  return { ...model, gated, compatibility, compatibilityReason: reason, install: await installInfo(model, ctx), allowedInRegion: !model.license.excludedRegions.includes(region), needsToken };
}

export async function listCatalog(ctx: ModelsContext = getContext()): Promise<CatalogItem[]> {
  const hardware = await ctx.env.getHardware();
  return Promise.all(ctx.env.getCatalog().map((m) => buildItem(m, hardware, ctx)));
}

export async function runAction(id: string, action: ModelAction, ctx: ModelsContext = getContext()): Promise<CatalogItem> {
  const model = findModel(id, ctx);
  const state = await installState(model, ctx);
  switch (action) {
    case "download": {
      if (state === "blocked-license") {
        const region = await ctx.env.getRegion();
        throw new HttpError(403, `Este modelo no se puede descargar en tu región (${region}): su licencia «${model.license.name}» no lo permite allí. Consulta el texto oficial en ${model.license.url}.`);
      }
      if (state === "installed" || state === "downloading" || state === "verifying") break;
      if (state === "damaged") await repair(model, ctx); else await ctx.manager.start(model);
      break;
    }
    case "resume":
      if (state === "blocked-license") throw new HttpError(403, `Este modelo no se puede descargar en tu región: su licencia «${model.license.name}» no lo permite allí.`);
      if (!(await ctx.manager.resume(id))) throw new HttpError(409, "Este modelo no tiene una descarga que reanudar.");
      break;
    case "pause":
      if (!(await ctx.manager.pause(id))) throw new HttpError(409, "Este modelo no se está descargando.");
      break;
    case "cancel":
      if (!(await ctx.manager.cancel(id))) throw new HttpError(409, "Este modelo no tiene una descarga que cancelar.");
      break;
    case "verify":
      if (state !== "installed" && state !== "damaged") throw new HttpError(409, state === "not-installed" ? "El modelo no está instalado, no hay nada que verificar." : "Espera a que termine la operación en curso para verificar el modelo.");
      verify(model, ctx);
      break;
    case "uninstall":
      await uninstall(model, ctx);
      break;
  }
  return buildItem(model, await ctx.env.getHardware(), ctx);
}

/** Envoltorio común de las rutas: acceso (con `admin` para las que modifican modelos), errores en español. */
export async function respond(request: Request, work: () => Promise<unknown>, { admin = false } = {}): Promise<Response> {
  const access = await requireAccess(request, { admin });
  if (access.response) return access.response;
  try {
    return Response.json(await work());
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "No se pudo completar la operación con el modelo. Inténtalo de nuevo." }, { status: 500 });
  }
}

export type IdParams = { params: Promise<{ id: string }> };
export const modelRoute = (action: ModelAction) => async (request: Request, { params }: IdParams) =>
  respond(request, async () => runAction((await params).id, action), { admin: true });
