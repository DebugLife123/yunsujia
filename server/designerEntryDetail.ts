import sharp from 'sharp';
import type { Mark } from '../src/types/designerPlan.ts';

// Make a render-only copy when the outward leaf and its CAD swing arc are both visible.
// Project storage and structural review continue to use the original drawing.
export async function inwardEntryReference(original: string, entry: Mark): Promise<string | undefined> {
  const side = /([东南西北])侧(?:的)?(?:入户|进户)/.exec(entry.fact)?.[1];
  if (!side || !/向(?:户外|室外|外)|外开/.test(entry.fact)) return;
  const angle = ({ 东: 0, 南: 270, 西: 180, 北: 90 } as Record<string, number>)[side];
  const point = angle === 0 ? [entry.x, entry.y] : angle === 270 ? [entry.y, 1-entry.x] : angle === 180 ? [1-entry.x,1-entry.y] : [1-entry.y,entry.x];
  const { data, info: { width, height } } = await sharp(Buffer.from(original.split(',')[1], 'base64'))
    .rotate(angle).resize({width:1400,height:1400,fit:'inside',withoutEnlargement:true}).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const colored = (x:number,y:number) => {const i=(y*width+x)*3; return data[i+1]-data[i]>35 && data[i+2]-data[i]>35;};
  const ink = (x:number,y:number) => {const i=(y*width+x)*3;return Math.max(data[i],data[i+1],data[i+2])<210;};
  const cx=point[0]*width, cy=point[1]*height, scale=Math.min(width,height);
  let best: {x:number;y:number;r:number;dy:number;score:number} | undefined;
  for(let y=Math.max(2,Math.floor(cy-scale*.11));y<Math.min(height-2,cy+scale*.11);y++) {
    for(let x=Math.max(2,Math.floor(cx-scale*.03));x<Math.min(width-2,cx+scale*.18);x++) {
      if(!colored(x,y) || colored(x-1,y)) continue;
      const start=x; while(x<width-1 && colored(x,y)) x++;
      const r=x-start; if(r<scale*.035 || r>scale*.105) continue;
      for(const dy of [-1,1]) {
        if(y+dy*(r+4)<2 || y+dy*(r+4)>=height-2) continue;
        let hits=0;
        for(let deg=12;deg<=78;deg+=3) {
          const a=deg*Math.PI/180, px=Math.round(start+r*Math.cos(a)),py=Math.round(y+dy*r*Math.sin(a));
          if([-2,-1,0,1,2].some(d=>ink(px+d,py)||ink(px,py+d))) hits++;
        }
        if(hits>=18 && (!best||hits>best.score)) best={x:start,y,r,dy,score:hits};
      }
    }
  }
  if(!best) return;
  // A separate close-up depicts the requested swing. Its open leaf and door jambs
  // are drawn in plan, with no sweep arc for the renderer to extrude.
  const {x,y,r,dy}=best, left=Math.max(0,Math.floor(x-1.7*r)),top=Math.max(0,Math.floor(y-1.6*r));
  const w=Math.min(width-left,Math.ceil(3.25*r)),h=Math.min(height-top,Math.ceil(3.25*r));
  const hx=x-left,hy=y-top, endX=hx-.92*r,endY=hy+dy*.38*r;
  const overlay=Buffer.from(`<svg width="${w}" height="${h}"><rect x="${hx}" y="${Math.min(hy,hy+dy*r)-4}" width="${r+7}" height="${r+8}" fill="white"/><path d="M${hx} ${hy-4*dy}v${4*dy} M${hx} ${hy+dy*r}v${4*dy}" stroke="black" stroke-width="4"/><path d="M${hx} ${hy}L${endX} ${endY}" stroke="#815821" stroke-width="4" stroke-linecap="butt"/></svg>`);
  const patch = await sharp(data, {raw:{width,height,channels:3}}).extract({left,top,width:w,height:h})
    .composite([{input:overlay}]).png().toBuffer();
  const corrected = await sharp(data,{raw:{width,height,channels:3}}).composite([{input:patch,left,top}]).png().toBuffer();
  const oriented = await sharp(corrected).rotate((360-angle)%360).png().toBuffer();
  return 'data:image/png;base64,'+oriented.toString('base64');
}
