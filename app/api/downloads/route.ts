import { getContext } from "../../../lib/models/context.ts";
import { respond } from "../../../lib/models/service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return respond(request, () => getContext().manager.list());
}
