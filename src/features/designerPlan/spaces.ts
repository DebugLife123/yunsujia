import { defaultRenderRooms } from '../conceptReport/scope.ts';

export const birdName = '全屋鸟瞰';
// Match the space itself (including location/number qualifiers), not a room that borders it.
export function isCirculation(name: string) {
  const n = name
    .trim()
    .replace(/[（(][^()（）]*[)）]/g, '')
    .replace(/[\s_-]/g, '');
  // Compound living spaces (e.g. 客厅及玄关) still deserve their own room view.
  const parts = n.split(/(?:与|及|兼|和|、|\/|＋|\+)/).filter(Boolean);
  const passage =
    /(?:走廊|走道|过道|过厅|回廊|玄关|门厅|入户区|交通厅)(?:区|区域|空间|通道)?[东西南北上下左右侧段一二三四五六七八九十\d]*$/;
  return (
    parts.length > 0 &&
    parts.every(
      (part) =>
        passage.test(part) ||
        /^(?:corridor|hallway|foyer|entry(?:way)?|entrance(?:hall)?)[\d]*$/i.test(part),
    )
  );
}

export const designerRoomNames = (rooms: { label: string }[]) =>
  defaultRenderRooms(rooms.map((r) => ({ name: r.label }))).filter((name) => !isCirculation(name));
