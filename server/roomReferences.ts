/** Image roles follow the actual multipart order, including optional inputs. */
export function roomReferences(floorPlan: string, overview: string, crop?: string, hasStyle = false, imageOffset = 0) {
  const entries = [
    { image: floorPlan, name: 'floorplan', role: '原始完整户型图：核对目标房间位置、墙体门窗及与其他空间的连接关系' },
    ...(crop ? [{ image: crop, name: 'room-crop', role: '目标房间的原始户型裁剪：核对局部结构；裁剪边缘不等于墙体' }] : []),
    { image: overview, name: 'overview', role: '本任务全屋鸟瞰总览：严格遵循目标房间的空间布局结构、门窗连接、家具布局与全屋设计' },
  ];
  const roles = entries.map((entry, i) => `图片${i + 1 + imageOffset}（${entry.name}）：${entry.role}。`);
  if (hasStyle) roles.push(`图片${entries.length + 1 + imageOffset}（style-reference）：风格参考，仅提供材质、配色、家具造型与光线，不提供户型结构。`);
  return { images: entries.map(e => e.image), names: entries.map(e => e.name), prompt: roles.join('\n') +
    '\n原始户型图与全屋鸟瞰图是同等重要、必须同时满足的空间布局和结构依据，不得忽略任一依据。单空间效果图须严格对应鸟瞰中该房间的布局结构，同时与户型图的墙体、门窗、房间连通关系一致。不得复制鸟瞰中用于展示的去顶、隐藏墙体或剖切效果。两份依据若存在矛盾，不得擅自打通空间、补造门窗或将矛盾隐藏为正确结果。最终只输出指定房间的人视角效果图，不输出鸟瞰图、平面图或拼图。' };
}
