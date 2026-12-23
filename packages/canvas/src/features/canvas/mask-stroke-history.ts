export type CanvasMaskDrawMode = "paint" | "erase";
export type CanvasMaskPoint = { x: number; y: number };
export type CanvasMaskStroke = { mode: CanvasMaskDrawMode; size: number; points: CanvasMaskPoint[]; shape?: "rectangle" | "polygon" };
export type CanvasMaskStrokeHistory<Entry = CanvasMaskStroke> = { undo: Entry[]; redo: Entry[] };

export function commitCanvasMaskStroke<Entry>(history: CanvasMaskStrokeHistory<Entry>, stroke: CanvasMaskStroke): CanvasMaskStrokeHistory<Entry | CanvasMaskStroke> {
    return stroke.points.length ? { undo: [...history.undo, stroke], redo: [] } : history;
}

export function undoCanvasMaskStroke<Entry>(history: CanvasMaskStrokeHistory<Entry>): CanvasMaskStrokeHistory<Entry> {
    const stroke = history.undo.at(-1);
    return stroke ? { undo: history.undo.slice(0, -1), redo: [...history.redo, stroke] } : history;
}

export function redoCanvasMaskStroke<Entry>(history: CanvasMaskStrokeHistory<Entry>): CanvasMaskStrokeHistory<Entry> {
    const stroke = history.redo.at(-1);
    return stroke ? { undo: [...history.undo, stroke], redo: history.redo.slice(0, -1) } : history;
}

export function resetCanvasMaskStrokeHistory<Entry = CanvasMaskStroke>(): CanvasMaskStrokeHistory<Entry> {
    return { undo: [], redo: [] };
}
