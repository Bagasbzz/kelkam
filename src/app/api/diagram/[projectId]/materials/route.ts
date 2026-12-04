import { diagramRequest, type DiagramRouteContext } from "@/lib/server/diagram/http";

export const runtime = "nodejs";
export function POST(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "materials-post", ctx); }
export function DELETE(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "materials-delete", ctx); }
