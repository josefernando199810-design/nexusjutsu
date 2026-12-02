import { fail } from "../../../lib/api.ts";
import { apiAccess } from "../../../lib/http.ts";
import { getHardware } from "../../../lib/system/hardware.ts";
import { getUsage } from "../../../lib/system/usage.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    const [hardware, usage] = await Promise.all([getHardware(new URL(request.url).searchParams.has("refresh")), getUsage()]);
    return Response.json({ hardware, usage });
  } catch (error) {
    return fail(error, "No se pudo leer el estado del equipo.");
  }
}
