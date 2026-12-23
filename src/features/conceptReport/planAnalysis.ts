// Shared geometry/route input; keep this module usable by the server without browser imports.
type IdentifiedRoom = { id?: string; name: string; status?: 'confirmed' | 'identified' | 'unknown'; adjacentTo?: string[]; bounds?: { x: number; y: number; width: number; height: number } | null };
import { roomKind } from './scope.ts';

export const zoneColors = { public: '#E9DCC8', bedroom: '#D5DFD2', service: '#D1DFE0' };
export type PlanRoute = { label: string; color: string; rooms: IdentifiedRoom[]; text: string };
export function validBounds(room: IdentifiedRoom) {
  const b = room.bounds;
  return b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0 && b.x + b.width <= 1.001 && b.y + b.height <= 1.001 ? b : undefined;
}
export function zoneKind(room: IdentifiedRoom): keyof typeof zoneColors | undefined {
  if (room.status === 'unknown') return;
  const kind = roomKind(room.name);
  if (kind !== 'other') return kind;
  if (/厨|卫|浴|kitchen|bath|toilet/i.test(room.name)) return 'service';
  if (/玄关|过道|走廊|阳台|门厅|entry|hall|corridor|balcony/i.test(room.name)) return 'public';
}
/** Resolve model room ids to actual names; discard dangling/ambiguous references. */
export function planConnections(rooms: IdentifiedRoom[]) {
  const known = rooms.filter(r => r.status !== 'unknown');
  const resolve = (ref: string) => {
    const matches = known.filter(r => r.id === ref || r.name === ref);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const graph = new Map(known.map(r => [r, new Set<IdentifiedRoom>()]));
  for (const room of known) for (const ref of room.adjacentTo || []) {
    const target = resolve(ref);
    if (target && target !== room) { graph.get(room)!.add(target); graph.get(target)!.add(room); }
  }
  return graph;
}
export function planRoutes(rooms: IdentifiedRoom[]): PlanRoute[] {
  const graph = planConnections(rooms);
  const known = [...graph.keys()];
  const living = known.find(r => /客厅|客餐|起居|living/i.test(r.name)) || known.find(r => roomKind(r.name) === 'public');
  const entry = known.find(r => /玄关|入户|门厅|entry/i.test(r.name));
  const balcony = known.find(r => /阳台|balcony/i.test(r.name));
  const dining = known.find(r => /餐厅|客餐|dining/i.test(r.name)) || living;
  const kitchen = known.find(r => /厨房|kitchen/i.test(r.name));
  const path = (from?: IdentifiedRoom, to?: IdentifiedRoom) => {
    if (!from || !to || from === to) return [];
    const queue = [[from]], seen = new Set([from]);
    for (let i = 0; i < queue.length; i++) {
      const route = queue[i], last = route.at(-1)!;
      for (const next of graph.get(last) || []) {
        if (seen.has(next)) continue;
        const candidate = [...route, next]; if (next === to) return candidate;
        seen.add(next); queue.push(candidate);
      }
    }
    return [];
  };
  let day = path(entry, living);
  const outside = path(living, balcony);
  if (day.length && outside.length && !outside.slice(1).some(r => day.includes(r))) day = [...day, ...outside.slice(1)];
  if (!day.length) day = outside;
  const bed = known.filter(r => roomKind(r.name) === 'bedroom').map(r => path(living, r)).find(p => p.length) || [];
  return [
    { label: '起居', color: '#926E4D', rooms: day },
    { label: '归寝', color: '#63795E', rooms: bed },
    { label: '备餐', color: '#4C747A', rooms: path(dining, kitchen) },
  ].map(r => ({ ...r, text: r.rooms.length ? r.rooms.map(room => room.name).join(' → ') : '连接信息不足，待核对' }));
}
export function zoneDescription(rooms: IdentifiedRoom[], kind: keyof typeof zoneColors): string {
  const members = rooms.filter(r => zoneKind(r) === kind);
  if (!members.length) return '当前识别未提供该分区，请对照原始图纸。';
  const positioned = members.slice(0, 3).map(r => {
    const b = validBounds(r); if (!b) return r.name;
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    const vertical = y < .4 ? '上' : y > .65 ? '下' : '';
    const horizontal = x < .4 ? '左' : x > .65 ? '右' : '';
    return `${r.name}位于图面${vertical || horizontal ? vertical + horizontal + '侧' : '中部'}`;
  });
  if (members.length > 3) positioned.push(`另含${members.slice(3).map(r => r.name).join('、')}`);
  const note = kind === 'public' ? '串联日常活动与通行。' : kind === 'bedroom' ? '保留房间分隔与私密性。' : '沿用原有功能分隔与位置。';
  return `${positioned.join('；')}。${note}`;
}

/** Route only through free pixels, within the rooms of an evidenced connection. */
export function traceGridPath(blocked: Uint8Array, width: number, height: number, start: number, end: number): number[] {
  if (start < 0 || end < 0 || start >= blocked.length || end >= blocked.length || blocked[start] || blocked[end]) return [];
  const previous = new Int32Array(width * height).fill(-1), queue = new Int32Array(width * height);
  let head = 0, tail = 1; queue[0] = start; previous[start] = start;
  while (head < tail && previous[end] === -1) {
    const n = queue[head++], x = n % width, y = Math.floor(n / width);
    for (const next of [x ? n - 1 : -1, x + 1 < width ? n + 1 : -1, y ? n - width : -1, y + 1 < height ? n + width : -1]) {
      if (next < 0 || blocked[next] || previous[next] !== -1) continue;
      previous[next] = n; queue[tail++] = next;
    }
  }
  if (previous[end] < 0) return [];
  const path = [end]; while (path.at(-1) !== start) path.push(previous[path.at(-1)!]);
  return path.reverse();
}
