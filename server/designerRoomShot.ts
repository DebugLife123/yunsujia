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
    station: o.station,
    toward: o.toward,
    visible: o.visible,
  };
}
export const shotPrompt = (room: Mark, basis: string) =>
  `为单空间制作取景工单，不生图。第一张是原图（结构权威），第二张是批准鸟瞰，两张的边距、尺寸可能不同。目标：${JSON.stringify(room)}。设计师确认：${basis}。在两张图上分别定位同一空间，紧贴本区墙段/开口及家具外沿，留少量上下文，不框整屋；开放空间不要框进完整相邻房。坐标分别以各自输入图片左上为原点，按未旋转的图片计算，cadBox 应包含给定房间定位点。独立给出两个框 [左,上,右,下]，均为0到1。以图中实际存在的入口或边缘为人眼站位，朝向本空间主要物件，给出应见墙窗、左右关系及不该看到的区域；不得凭空加门，不确定返回 null。公共空间先沿已确认的跨区开口选机位：让镜头能读出目标家具、开口及另一侧连续地面或可辨物，不用墙、门、屏风或取景遮挡代替开放边界。两图分别标开口近侧及相邻空间深处可辨物旁地面的点（不是门洞左右端）。为每条入镜通路写清从哪里看、哪个家具后方、透过哪里可见相邻空间什么实物。相邻不等于相通，不虚构开口；没有跨区开口时用空数组，证据冲突时返回null。严格 JSON {"passages":[{"sightline":"具体视线与远侧实物","cad":[[x1,y1],[x2,y2]],"bird":[[x1,y1],[x2,y2]]}],"cadBox":[],"birdBox":[],"station":"具体站位","toward":"看向哪个实物或墙段","visible":"画面边界与可见物"}。`;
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
export const roomPrompt = (s: RoomShot, includeBird = true) =>
  `生成一张人在室内拍摄的单空间照片，眼高约1.55米，镜头水平、垂直线端正。站在${s.station}，看向${s.toward}。画面可见范围：${s.visible}。${s.passages?.length ? '必须拍到以下跨区视线：' + s.passages.map((p) => p.sightline).join('；') + '。开口两侧地面须延续，露出远侧空间的可辨参照，不得在地毯边缘或空间分区线处补墙。' : ''}第一张局部平面图决定布局、墙窗及家具相对位置；${includeBird ? '第二张局部鸟瞰仅供材料与风格，不复制俯视角。' : ''}禁止去顶剖切、轴测、全屋俯视或多个房间总览。`;
export const frameRule =
  '先审最后一张成图的机位，而不是在全屋图里寻找目标房间。frame 字段必须记录 {kind:"eye_level|overhead|cutaway|multi_room|wrong_room|wrong_view|unknown",observed:"从画面读出的机位、主体及证据"}。只有目标空间、指定站位和朝向、室内平视构图均吻合才用 eye_level；已见站位或朝向与工单矛盾用 wrong_view；无法核实用 unknown。';
