import { fail } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { getHardware } from "../../../lib/system/hardware.ts";
import { getUsage } from "../../../lib/system/usage.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const [hardware, usage] = await Promise.all([getHardware(new URL(request.url).searchParams.has("refresh")), getUsage()]);
    if (access.principal.role === "admin") return Response.json({ hardware, usage });
    // Un invitado ve el uso de recursos, no las rutas de los discos, los avisos ni la dirección o el estado detallado del motor.
    return Response.json({
      hardware: { ...hardware, disks: [], warnings: [] },
      usage: { ...usage, disk: null, engine: { state: usage.engine.state, message: null, version: null, url: null } },
    });
  } catch (error) {
    return fail(error, "No se pudo leer el estado del equipo.");
  }
}
