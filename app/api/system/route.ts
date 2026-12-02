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
    return Response.json({ hardware, usage });
  } catch (error) {
    return fail(error, "No se pudo leer el estado del equipo.");
  }
}
