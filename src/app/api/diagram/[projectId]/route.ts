import { diagramRequest, type DiagramRouteContext } from "@/lib/server/diagram/http";

export const runtime = "nodejs";
export function GET(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "get", ctx); }
export function PATCH(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "rename", ctx); }
export function DELETE(req: Request, ctx: DiagramRouteContext) { return diagramRequest(req, "delete", ctx); }
