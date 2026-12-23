/** Resolve review-time image numbers before advice is reused in another request. */
export function describeReviewReferences(text: string, roles?: string[]) {
  return text.replace(/(?:图片|图)\s*([1-9]\d*)/g, (_match, number: string) => {
    const index = Number(number) - 1;
    if (roles?.[index]) return roles[index];
    // Legacy reviews did not store the optional crop's presence. Never guess image 3.
    return ['当前效果图', '原始户型图', '对应结构参考图（请对照户型局部与全屋鸟瞰确认）', '全屋鸟瞰'][index]
      || '对应参考图';
  });
}
