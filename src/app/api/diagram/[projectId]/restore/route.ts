import { diagramRequest, type DiagramRouteContext } from "@/lib/server/diagram/http";

export const runtime = "nodejs";
export function POST(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "restore", ctx); }
