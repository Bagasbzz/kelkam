interface MessageLike { id: string; toolCalls?: { awaitFigures?: unknown; figuresDone?: unknown } | null }
interface FigureLike { id: string; status: "queued" | "running" | "done" | "failed" }

/** Kemajuan ilustrasi yang ditunggu DOCX di chat; null bila tidak ada yang ditunggu. */
export function awaitedFigures(messages: MessageLike[], figures: FigureLike[]): { finished: number; total: number } | null {
  const request = messages.findLast((message) => Array.isArray(message.toolCalls?.awaitFigures));
  if (!request || messages.some((message) => message.toolCalls?.figuresDone === request.id)) return null;
  const ids = request.toolCalls!.awaitFigures as unknown[];
  return { total: ids.length, finished: ids.filter((id) => figures.some((figure) => figure.id === id && (figure.status === "done" || figure.status === "failed"))).length };
}
