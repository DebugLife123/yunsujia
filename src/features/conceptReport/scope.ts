
export function roomKind(name: string): 'bedroom' | 'public' | 'other' {
  if (/卧|主人房|老人房|儿童房|客房|bedroom/i.test(name)) return 'bedroom';
  if (/客厅|起居|餐厅|客餐|living|dining/i.test(name)) return 'public';
  return 'other';
}
/** Render every identified space except a standalone entrance; preserve combined rooms and corridors. */
export function defaultRenderRooms(rooms: { name: string; status?: 'confirmed' | 'identified' | 'unknown' }[]): string[] {
  const entrance = /^(?:(?:入户)?玄关(?:区|空间)?|入户区|门厅|foyer|entry(?:way)?|entrance(?: hall)?)[\s\d一二三四五六七八九十]*$/i;
  return [...new Set(rooms.filter(room => room.status !== 'unknown' && room.name.trim() && !entrance.test(room.name.trim())).map(room => room.name))];
}
export function validProjectName(value: string): string {
  const name = value.trim();
  if (!name) throw new Error('请填写项目名称，名称将用于汇报首页。');
  if (name.length > 60) throw new Error('项目名称不能超过60个字符。');
  return name;
}
export function safeReportFilename(name: string): string {
  return (name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').slice(0, 70) || '概念方案') + '_概念汇报';
}
