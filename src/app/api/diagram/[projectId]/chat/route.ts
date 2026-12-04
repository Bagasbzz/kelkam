import { diagramRequest, type DiagramRouteContext } from "@/lib/server/diagram/http";

export const runtime = "nodejs";
export const maxDuration = 120;
export function POST(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "chat", ctx); }
