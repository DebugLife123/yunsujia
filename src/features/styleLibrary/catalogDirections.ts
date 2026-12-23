/** Business catalog identifiers that aren't built-in gallery templates. Keep the raw key through generation. */
export const catalogDirections = {
  'mid-century': ['中古风', '深胡桃木、低饱和橄榄绿、复古织物，运用简洁的中世纪现代家具轮廓。'],
  'italian-minimal': ['意式极简', '以理性的体块、低饱和石材、深色木饰面和隐形收纳组织克制的意式住宅。'],
  minimal: ['北欧原木', '白橡木与亚麻搭配浅灰白墙面，保持轻盈的家具比例和自然采光。'],
  cream: ['奶油法式', '柔和奶油白、细石膏线、圆润家具与亚麻织物，保持居住感。'],
  chinese: ['新中式', '胡桃木格栅、墨白墙面和自然石材，留白有序，避免仿古堆砌。'],
  wabi: ['自然侘寂', '温灰色矿物墙面、陶器、粗木和亚麻，在柔和的光线下呈现自然肌理。'],
  european: ['轻奢欧式', '深色饰面、石材和克制的金属细节，均衡比例，避免繁复装饰。'],
} as const;
export function catalogDirection(key: string) {
  return Object.hasOwn(catalogDirections, key) ? catalogDirections[key as keyof typeof catalogDirections] : undefined;
}
