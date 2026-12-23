// Opt-in live model smoke test. Uses text tokens, never invokes image generation.
// This is synthetic protocol QA, NOT a real customer confirmation or Skill acceptance record.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, DATA } from './config.mjs';
import { CodexRpc } from './rpc.mjs';
import { TOOLS } from './lab.mjs';
if (!process.argv.includes('--live')) throw new Error('显式传 --live 才能调用已配置的远程推理模型（不生图）');
const config = await loadConfig();
const cwd = path.join(DATA, 'protocol-smoke'); await fs.mkdir(cwd, { recursive:true });
const rpc = new CodexRpc(config, cwd);
let asked = false, completed = false;
const result = new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(new Error('协议测试单步等待超时')),180000);
  rpc.on('closed',e=>{if(!completed){clearTimeout(timer);reject(e);}});
  rpc.on('request',m=>{
    if(m.method==='item/tool/call'&&m.params.tool==='cad_lab_ask'){
      asked=true; console.log('动态工具问题已收到；回传合成测试答复。');
      rpc.respond(m.id,{success:true,contentItems:[{type:'inputText',text:'这是自动化协议测试的合成答复，不代表任何客户确认：PROTOCOL_OK。请结束测试。'}]});
    } else rpc.reject(m.id,'协议测试禁止其他工具');
  });
  rpc.on('notification',m=>{if(m.method==='turn/completed'){completed=true;clearTimeout(timer);if(m.params.turn.status==='completed'&&asked)resolve();else reject(new Error(`未通过：${m.params.turn.status}，ask=${asked}，${config.redact(m.params.turn.error?.message||'')}`));}});
});
// Attach a rejection handler immediately while initialization is still pending.
result.catch(()=>{});
try{
  await rpc.start();
  const started=await rpc.call('thread/start',{cwd,sandbox:'workspace-write',approvalPolicy:'on-request',dynamicTools:TOOLS,developerInstructions:'只执行用户指定的合成协议测试，不读文件、不运行命令、不调用生图。'});
  await rpc.call('turn/start',{threadId:started.thread.id,input:[{type:'text',text:'这是本地桥接的合成协议测试，不是设计任务。请只调用一次 cad_lab_ask，question 填“协议测试：请返回 PROTOCOL_OK”。得到答复后回复“协议测试完成”。不要调用其他工具。',text_elements:[]}]});
  await result;
  console.log('PASS: 本地 Codex → 远程推理 → 动态工具问答 → 同一轮继续完成。图片 API 调用数：0。');
}catch(e){console.error(config.redact(e.message));process.exitCode=1;}finally{rpc.close();}
