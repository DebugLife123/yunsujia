import type { InteriorRoomLayoutResult } from "./interior-room-layout";
import type { RoomPoint } from "./room-location";
import type { RoomPerspective } from "./room-perspective";

// On small raster crops a return around a pipe shaft may be shorter
// than a wall sampling bin group. Only join confirmed wall ends along
// continuous ink. The selection itself supplies no wall evidence.
export function joinShortWallReturns(layout: InteriorRoomLayoutResult, context: CanvasRenderingContext2D, outline: RoomPoint[]) {
    const edges = layout.structureEdges;
    if (!edges?.length || outline.length < 3) return layout;
    const { width, height } = context.canvas;
    const px = (p: RoomPoint) => ({ x: p.x * width, y: p.y * height });
    const points = outline.map(px), xs = points.map(p => p.x), ys = points.map(p => p.y);
    const span = Math.min(Math.max(...xs)-Math.min(...xs), Math.max(...ys)-Math.min(...ys));
    if (span < 90 || span > 320) return layout;
    const distance = (p: RoomPoint, q: RoomPoint) => Math.hypot(p.x-q.x,p.y-q.y);
    const trace = edges.map(e => ({ kind:e.kind, a:px(e.from), b:px(e.to) }));
    const wallEnds = trace.flatMap(e => e.kind === "wall" ? [e.a,e.b] : []);
    const extra: RoomPerspective["boundaries"] = [];
    let data: Uint8ClampedArray | undefined;
    for (const [i,a] of points.entries()) {
        const b = points[(i+1)%points.length], len = distance(a,b);
        if (len < 3) continue;
        const dx = (b.x-a.x)/len, dy = (b.y-a.y)/len;
        const at = (u: number, v = 0) => ({ x:a.x+dx*u-dy*v, y:a.y+dy*u+dx*v });
        const along = (p: RoomPoint) => (p.x-a.x)*dx + (p.y-a.y)*dy;
        const near = (p: RoomPoint) => distance(at(along(p)),p) < 2.5;
        const covered = trace.filter(e => near(e.a) && near(e.b)).map(e =>
            [along(e.a),along(e.b)].sort((x,y) => x-y)).sort((x,y) => x[0]-y[0]);
        let cursor = 0;
        for (const [start,end] of [...covered,[len,len]]) {
            const lo = cursor, hi = Math.min(len,start), gap = hi-lo;
            cursor = Math.max(cursor,end);
            if (gap < 2 || gap > span * 0.14 || lo > 0 && hi < len) continue;
            if (![lo,hi].every(u => wallEnds.some(p => distance(at(u),p) < 2.6))) continue;
            data ??= context.getImageData(0,0,width,height).data;
            let hits = 0;
            for (let j = 0; j < 20; j++) {
                const u = lo + (j+0.5)*gap/20;
                let dark = 0;
                for (let v=-2; v<=2; v++) {
                    const p = at(u,v), x=Math.round(p.x), y=Math.round(p.y);
                    const k = (y*width+x)*4;
                    if (x>=0 && x<width && y>=0 && y<height && data[k+3]>192 && data[k]+data[k+1]+data[k+2]<480
                        && Math.abs(data[k]-data[k+2])<32) dark++;
                }
                if (dark >= 2) hits++;
            }
            if (hits < 18) continue;
            const point = (u: number) => ({x: at(u).x/width, y: at(u).y/height});
            extra.push({ kind:"wall",from:point(lo),to:point(hi) });
        }
    }
    if (!extra.length) return layout;
    const perspective = layout.perspective;
    return { ...layout, structureEdges: [...edges,...extra], ...(perspective ?
        { perspective: { ...perspective, boundaries: [...perspective.boundaries,...extra] } } : {}) };
}
