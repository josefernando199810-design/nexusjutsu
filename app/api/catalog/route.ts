import { listCatalog, respond } from "../../../lib/models/service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return respond(request, () => listCatalog());
}
