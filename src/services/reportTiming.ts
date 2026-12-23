export function reportMark(taskId: string, event: string, at = Date.now()) {
  if (!Number.isFinite(at)) return;
  performance.mark(`report:${taskId}:${event}`, { detail: { timestamp: at } });
  console.info('[report-timing]', taskId, event, new Date(at).toISOString());
}
