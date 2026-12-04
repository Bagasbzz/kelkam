import { diagramRequest } from "@/lib/server/diagram/http";

export const runtime = "nodejs";
export function GET(req: Request) { return diagramRequest(req, "list"); }
export function POST(req: Request) { return diagramRequest(req, "create"); }
