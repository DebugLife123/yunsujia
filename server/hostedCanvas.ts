import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { databaseCredits, CREDIT_COSTS } from './databaseCredits.ts';
import { callApi, imageFrom, readBody, type GatewayConfig } from './aiGateway.ts';

type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>;
const okImage = (v: unknown): v is string => typeof v === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v);
function reply(res: ServerResponse, status: number, body: unknown) { res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(body)); }
async function render(config: GatewayConfig, req: IncomingMessage) {
  const body = await readBody<{ photo?: string; image?: string; mask?: string; references?: {dataUrl:string;name?:string}[]; prompt?:string; instruction?:string; size?:string; quality?:string; background?:string }>(req);
  const prompt = body.instruction || body.prompt;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 48000 || (body.references && (!Array.isArray(body.references) || body.references.length > 24))) throw new Error('无效的图片或提示词');
  const refs = [body.image || body.photo, ...(body.references || []).map(x => x.dataUrl)].filter(x => x !== undefined);
  if (!refs.every(okImage) || (body.mask && (!refs.length || !okImage(body.mask) || !body.mask.startsWith('data:image/png;')))) throw new Error('无效的参考图或蒙版');
  const settings = { model:config.imageModel, prompt, n:'1', size: /^(auto|\d{3,4}x\d{3,4})$/.test(body.size || '') ? body.size! : 'auto', response_format:'b64_json',
    ...(['low','medium','high','auto'].includes(body.quality || '') ? { quality:body.quality! } : {}), ...(['transparent','opaque','auto'].includes(body.background || '') ? {background:body.background!} : {}) };
  const form = new FormData(); for (const [k,v] of Object.entries(settings)) form.append(k,v);
  const blob = (s:string) => new Blob([Buffer.from(s.slice(s.indexOf(',')+1),'base64')],{type:s.slice(5,s.indexOf(';'))});
  refs.forEach((s,i) => {const image=blob(s);form.append(refs.length===1?'image':'image[]',image,`reference-${i+1}.${image.type.split('/')[1]}`);});
  if(body.mask) form.append('mask',blob(body.mask),'mask.png');
  const result = await callApi(config,refs.length?'/images/edits':'/images/generations',{method:'POST',body:refs.length?form:JSON.stringify({...settings,n:1})},{operation:'canvas-image',maxAttempts:1});
  const imageUrl=imageFrom(result); if(!imageUrl) throw new Error('模型未返回图片'); return {imageUrl};
}

export function hostedCanvasGateway(env:Record<string,string>, config:GatewayConfig): Handler {
  const wallet = databaseCredits(env), busy = new Map<string,number>();
  let routes: Promise<Map<string,Handler>> | undefined;
  return async (req,res) => {
    const path=(req.url || '/').split('?')[0];
    try {
      const identity=await wallet.resolveIdentity(req); if(!identity) return reply(res,401,{error:'请先登录个人账号'});
      if(req.method==='GET' && path==='/health') return reply(res,200,{ready:!!(config.imageApiKey || config.apiKey), model:config.imageModel, capabilities:[]});
      if(path==='/furniture/catalog') return reply(res,200,{items:[]});
      if(path==='/cad/convert') return reply(res,503,{error:'线上暂未配置 DWG 转换器，请导入 DXF 图纸。'});
      if(req.method!=='POST') return reply(res,405,{error:'请求方式无效'});
      const len=Number(req.headers['content-length']); if(!Number.isSafeInteger(len)||len<=0||len>64*1024*1024) return reply(res,413,{error:'请求过大或缺少长度'});
      if(!req.headers['content-type']?.startsWith('application/json')) return reply(res,415,{error:'请使用 JSON'});
      const image=['/ai/generate','/ai/edit-room-image'].includes(path);
      if (!routes) routes=import(/* @vite-ignore */ pathToFileURL(resolve('var/canvas-build/routes.mjs')).href).then(m=>m.canvasAnalysisRoutes({baseUrl:config.baseUrl,apiKey:config.apiKey,model:config.visionModel,timeoutMs:config.analysisTimeoutMs})).catch(e=>{routes=undefined;throw e;});
      const handler=(await routes).get(path);
      if(!image && !handler) return reply(res,404,{error:'画布接口不存在'});
      const id=identity.userId; if((busy.get(id)||0)>=4) return reply(res,429,{error:'请等待当前画布任务完成'});
      busy.set(id,(busy.get(id)||0)+1);
      try {
        const cost=image? (path.endsWith('edit-room-image')?CREDIT_COSTS.roomEdit:CREDIT_COSTS.coverImage):CREDIT_COSTS.floorplanAnalysis;
        const hold=await wallet.holdCredits(identity,cost,image?'画布图片生成与编辑':'画布 AI 分析');
        if(!hold.ok) return reply(res,402,{error:'积分不足',required:cost});
        let success=false;
        try {
          if (image) {const result=await render(config,req); if(!res.destroyed){reply(res,200,result);success=true;}}
          else {await handler!(req,res,()=>reply(res,404,{error:'接口不存在'}));success=res.writableEnded && res.statusCode<400;}
        } finally {await wallet.settleHold(hold.holdId,success?cost:0);}
      } finally {const n=(busy.get(id)||1)-1;if(n)busy.set(id,n);else busy.delete(id);}
    } catch { if(!res.headersSent && !res.destroyed) reply(res,502,{error:'画布请求失败，请检查输入或稍后重试。'}); }
  };
}
