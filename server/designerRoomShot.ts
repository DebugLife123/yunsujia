import sharp from 'sharp';
import type { Mark, RoomShot, PassagePoints } from '../src/types/designerPlan.ts';

type Box = RoomShot['cadBox'];
function box(b: unknown): Box {
  if (
    !Array.isArray(b) ||
    b.length !== 4 ||
    !b.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)
  )
    throw Error('单空间裁切框无效。');
  const [l, t, r, d] = b;
  if (r - l < 0.025 || d - t < 0.025 || (r - l) * (d - t) > 0.7)
    throw Error('未能可靠定位单空间局部。');
  return [l, t, r, d];
}
function points(v: unknown): PassagePoints {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1),
    ) ||
    Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]) < 0.02
  )
    throw Error('缺少通路两侧的独立定位点。');
  return v as PassagePoints;
}
function includePassages(b: Box, points: number[][]): Box {
  if (!points.length) return b;
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const margin = 0.02;
  return box([
    Math.max(0, Math.min(b[0], Math.min(...xs) - margin)),
    Math.max(0, Math.min(b[1], Math.min(...ys) - margin)),
    Math.min(1, Math.max(b[2], Math.max(...xs) + margin)),
    Math.min(1, Math.max(b[3], Math.max(...ys) + margin)),
  ]);
}
function normalizeEntryView(
  cadBox: Box,
  stationPoint: [number, number],
  towardPoint: [number, number],
  anchors: { name: string; x: number; y: number }[],
  station: string,
  toward: string,
) {
  const hasEntry = anchors.some((anchor) => /门洞|门口|房门|入口/.test(anchor.name) && Math.hypot(anchor.x - stationPoint[0], anchor.y - stationPoint[1]) < 0.07)
    || /门洞|门口|门内/.test(station);
  if (!hasEntry) return { station, toward, towardPoint };
  const [left, top, right, bottom] = cadBox;
  const width = right - left,
    height = bottom - top,
    side = [
      { name: 'top', distance: Math.max(0, stationPoint[1] - top) },
      { name: 'bottom', distance: Math.max(0, bottom - stationPoint[1]) },
      { name: 'left', distance: Math.max(0, stationPoint[0] - left) },
      { name: 'right', distance: Math.max(0, right - stationPoint[0]) },
    ].sort((a, b) => a.distance - b.distance)[0];
  if (!side || side.distance > Math.min(width, height) * 0.35) return { station, toward, towardPoint };
  const target: [number, number] = side.name === 'top'
    ? [stationPoint[0], Math.min(bottom - 0.01, stationPoint[1] + height * 0.6)]
    : side.name === 'bottom'
      ? [stationPoint[0], Math.max(top + 0.01, stationPoint[1] - height * 0.6)]
      : side.name === 'left'
        ? [Math.min(right - 0.01, stationPoint[0] + width * 0.6), stationPoint[1]]
        : [Math.max(left + 0.01, stationPoint[0] - width * 0.6), stationPoint[1]];
  if (Math.hypot(target[0] - stationPoint[0], target[1] - stationPoint[1]) < 0.01) return { station, toward, towardPoint };
  const cleanedStation = station.replace(/[，,；;]\s*(?:镜头|视点)?(?:朝|面向|看向|对着)[^，。；;]*/g, '').trim() || station;
  return {
    station: cleanedStation,
    toward: '房间内部纵深（垂直于入口门洞所在墙面）',
    towardPoint: target,
  };
}
function deriveFrameSides(
  stationPoint: [number, number],
  towardPoint: [number, number],
  anchors: { name: string; x: number; y: number }[],
  reported: Record<string, string>,
) {
  const fx = towardPoint[0] - stationPoint[0],
    fy = towardPoint[1] - stationPoint[1],
    length = Math.hypot(fx, fy) || 1;
  const grouped: Record<'left' | 'right' | 'ahead' | 'behind', string[]> = {
    left: [], right: [], ahead: [], behind: [],
  };
  for (const anchor of anchors) {
    const dx = anchor.x - stationPoint[0],
      dy = anchor.y - stationPoint[1];
    if (Math.hypot(dx, dy) < 0.025) {
      if (!grouped.behind.includes(anchor.name)) grouped.behind.push(anchor.name);
      continue;
    }
    const forward = (dx * fx + dy * fy) / length;
    const right = (-dx * fy + dy * fx) / length;
    const lateralThreshold = Math.max(0.015, Math.abs(forward) * 0.12);
    const side = right > lateralThreshold ? 'right' : right < -lateralThreshold ? 'left' : forward >= 0 ? 'ahead' : 'behind';
    if (!grouped[side].includes(anchor.name)) grouped[side].push(anchor.name);
  }
  const anchorNames = anchors.map((anchor) => anchor.name);
  const fallback = (key: 'left' | 'right' | 'ahead' | 'behind') => {
    if (grouped[key].length) return grouped[key].join('、');
    const reportedText = String(reported[key] || '').trim();
    // Never fall back to a text that contradicts coordinates already assigned to a side.
    if (!reportedText || anchorNames.some((name) => reportedText.includes(name))) return '';
    return reportedText;
  };
  return {
    left: fallback('left'),
    right: fallback('right'),
    ahead: fallback('ahead'),
    behind: fallback('behind'),
  };
}
function needsPassage(room: Mark) {
  return (
    /客厅|会客|起居|餐厅|客餐|品茶|茶室|门厅/.test(room.label) &&
    room.fact
      .split(/[，。；]/)
      .some(
        (clause) =>
          !/不通|不相通|不连通|未连通|门扇|平开门|推拉门/.test(clause) &&
          /相通|连通|贯通|互通|开放连接|敞开相连|[上下左右]通|无门垭口/.test(clause),
      )
  );
}
export function parseShot(raw: string, room: Mark): RoomShot {
  const o = JSON.parse(
    raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, ''),
  );
  const cadBox = box(o.cadBox),
    birdBox = box(o.birdBox);
  if (room.x < cadBox[0] || room.y < cadBox[1] || room.x > cadBox[2] || room.y > cadBox[3])
    throw Error('局部框与原图空间定位不符。');
  for (const k of ['station', 'toward', 'visible'])
    if (typeof o[k] !== 'string' || !o[k].trim() || o[k].length > 500)
      throw Error('缺少可定位的机位或可见物。');
  const frame = o.frame;
  if (!frame || typeof frame !== 'object' || Array.isArray(frame))
    throw Error('缺少相机画面的左右关系。');
  for (const k of ['left', 'right', 'ahead', 'behind'])
    if (typeof (frame as Record<string, unknown>)[k] !== 'string' || !String((frame as Record<string, unknown>)[k]).trim() || String((frame as Record<string, unknown>)[k]).length > 500)
      throw Error('缺少相机画面的左右关系。');
  const point = (v: unknown, name: string): [number, number] => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1))
      throw Error(`缺少有效的${name}。`);
    return [v[0], v[1]];
  };
  const stationPoint = point(o.stationPoint, '站位点');
  const towardPoint = point(o.towardPoint, '朝向点');
  if (Math.hypot(towardPoint[0] - stationPoint[0], towardPoint[1] - stationPoint[1]) < 0.01)
    throw Error('站位点与朝向点过近。');
  if (!Array.isArray(o.anchors) || o.anchors.length < 2 || o.anchors.length > 12)
    throw Error('缺少用于判断左右关系的空间对象点。');
  const anchors = o.anchors.map((item: unknown) => {
    const a = item as Record<string, unknown>;
    const name = typeof a?.name === 'string' ? a.name.trim() : '';
    if (!name || name.length > 60) throw Error('空间对象名称无效。');
    return { name, ...(() => { const [x, y] = point([a.x, a.y], '空间对象点'); return { x, y }; })() };
  });
  const entryView = normalizeEntryView(cadBox, stationPoint, towardPoint, anchors, o.station, o.toward);
  const frameSides = deriveFrameSides(stationPoint, entryView.towardPoint, anchors, frame as Record<string, string>);
  if (
    !Array.isArray(o.passages) ||
    o.passages.length > 8 ||
    (needsPassage(room) && !o.passages.length)
  )
    throw Error('缺少开放通路的取景证据。');
  const passages = o.passages.map((p: NonNullable<RoomShot['passages']>[number]) => {
    if (typeof p?.sightline !== 'string' || !p.sightline.trim() || p.sightline.length > 500)
      throw Error('缺少开口两侧的可见关系。');
    return { sightline: p.sightline, cad: points(p.cad), bird: points(p.bird) };
  }) as NonNullable<RoomShot['passages']>;
  return {
    cadBox: includePassages(
      cadBox,
      passages.flatMap((p) => p.cad),
    ),
    birdBox: includePassages(
      birdBox,
      passages.flatMap((p) => p.bird),
    ),
    passages,
    station: entryView.station,
    toward: entryView.toward,
    visible: o.visible,
    frame: frameSides,
    stationPoint,
    towardPoint: entryView.towardPoint,
    anchors,
  };
}
export const shotPrompt = (room: Mark, basis: string) =>
  `为单空间制作取景工单，不生图。第一张是原图（结构权威），第二张是批准鸟瞰，两张的边距、尺寸可能不同。目标：${JSON.stringify(room)}。设计师确认：${basis}。在两张图上分别定位同一空间，紧贴本区墙段/开口及家具外沿，留少量上下文，不框整屋；开放空间不要框进完整相邻房。坐标分别以各自输入图片左上为原点，按未旋转的图片计算，cadBox 应包含给定房间定位点。独立给出两个框 [左,上,右,下]，均为0到1。以图中实际存在的入口或边缘为人眼站位，朝向本空间主要物件，给出应见墙窗、左右关系及不该看到的区域；不得凭空加门，不确定返回 null。必须把平面图方位转换成从这个机位看向目标时的画面左右：frame.left 写画面左侧应出现的墙/家具/门窗，frame.right 写画面右侧应出现的墙/家具/门窗，frame.ahead 写正前方，frame.behind 写镜头后方或入口一侧；不要只写东南西北或“床头靠西墙”这类平面图方位。例如站在门口面向房间时，床在画面右侧就写进 frame.right，不能写进 frame.left。有明确门洞的独立房间（卧室、书房、卫生间等）：机位在门内侧，towardPoint 必须取门内沿垂直于入口墙面方向的房间纵深点，toward 写朝房间内部纵深/正对对面墙窗，不要把床、柜等主要家具当作正前方中心，这样床等家具会按原图落在画面左右侧而非居中。还必须在原图坐标系给出 stationPoint（站位点）、towardPoint（主视线目标点）和 anchors（主要对象点）：三者都使用与原图 cadBox 相同的左上原点归一化坐标 [x,y]；anchors 至少4个、最多10个，列出画面内主要对象点（床/沙发/茶几/窗/门洞/衣柜/长柜等），name 简短，x/y 用对象中心或特征点；程序会用这些点计算画面左右，frame 仅作补充。公共空间先沿已确认的跨区开口选机位：让镜头能读出目标家具、开口及另一侧连续地面或可辨物，不用墙、门、屏风或取景遮挡代替开放边界。两图分别标开口近侧及相邻空间深处可辨物旁地面的点（不是门洞左右端）。为每条入镜通路写清从哪里看、哪个家具后方、透过哪里可见相邻空间什么实物。相邻不等于相通，不虚构开口；没有跨区开口时用空数组，证据冲突时返回 null。严格 JSON {"passages":[{"sightline":"具体视线与远侧实物","cad":[[x1,y1],[x2,y2]],"bird":[[x1,y1],[x2,y2]]}],"cadBox":[],"birdBox":[],"station":"具体站位","toward":"看向哪个实物或墙段","visible":"画面边界与可见物","frame":{"left":"画面左侧应出现的物","right":"画面右侧应出现的物","ahead":"正前方物","behind":"镜头后方/入口一侧"},"stationPoint":[0.5,0.5],"towardPoint":[0.5,0.5],"anchors":[{"name":"双人床","x":0.5,"y":0.5},{"name":"门洞","x":0.5,"y":0.5}]}。`;
export async function cropReference(data: string, b: Box) {
  const im = sharp(Buffer.from(data.substring(data.indexOf(',') + 1), 'base64'), {
    limitInputPixels: 48_000_000,
  });
  const { width: w, height: h } = await im.metadata();
  if (!w || !h) throw Error('参考图无法解码。');
  const left = Math.floor(w * b[0]),
    top = Math.floor(h * b[1]);
  const png = await im
    .extract({ left, top, width: Math.ceil(w * b[2]) - left, height: Math.ceil(h * b[3]) - top })
    .png()
    .toBuffer();
  return 'data:image/png;base64,' + png.toString('base64');
}
export const roomPrompt = (s: RoomShot) =>
  `生成一张人在室内拍摄的单空间照片，眼高约1.55米，镜头水平、垂直线端正。站在${s.station}，看向${s.toward}。画面可见范围：${s.visible}。${s.passages?.length ? '必须拍到以下跨区视线：' + s.passages.map((p) => p.sightline).join('；') + '。开口两侧地面须延续，露出远侧空间的可辨参照，不得在地毯边缘或空间分区线处补墙。' : ''}第一张局部平面图决定布局、墙窗及家具相对位置；第二张局部鸟瞰仅供材料与风格，不复制俯视角。禁止去顶剖切、轴测、全屋俯视或多个房间总览。`;
