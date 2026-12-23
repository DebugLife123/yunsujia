// Offline UI regression: real HTTP bridge + original Skill init, simulated Codex transport.
// Synthetic fixtures are NOT architectural, image-channel, or customer-approval evidence.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chromium } from '@playwright/test';
import { loadConfig, DATA } from './config.mjs';
import { Lab } from './lab.mjs';
import { createServer } from './server.mjs';

class FakeRpc extends EventEmitter {
  closed=false; turn=0; resumeCount=0;
  async start() {}
  async call(method,params) {
    if(method==='thread/start') return{thread:{id:'synthetic-thread'}};
    if(method==='thread/resume'){assert.equal(params.threadId,'synthetic-thread');this.resumeCount++;return{thread:{id:'synthetic-thread'}};}
    if(method==='turn/start'){
      this.turn++;
      setTimeout(()=>{
        this.emit('notification',{method:'turn/started',params:{threadId:'synthetic-thread',turn:{id:'synthetic-turn'}}});
        this.emit('notification',{method:'item/commandExecution/outputDelta',params:{delta:'PRIVATE_CANDIDATE_DO_NOT_SHOW'}});
        this.emit('notification',{method:'item/completed',params:{item:{id:'reasoning',type:'reasoning',content:['PRIVATE_REASONING_DO_NOT_SHOW']}}});
        this.emit('notification',{method:'item/completed',params:{item:{id:'image',type:'imageGeneration',result:'PRIVATE_IMAGE_DO_NOT_SHOW'}}});
        this.emit('request',{id:10,method:'item/tool/call',params:{tool:'cad_lab_ask',arguments:{question:'合成协议测试：请确认客厅右侧是否为阳台？'}}});
      },50);
      return{turn:{id:'synthetic-turn'}};
    }
    if(method==='turn/interrupt')return{};
    throw new Error('Unexpected method '+method);
  }
  respond(id,result){
    assert.equal(id,10);assert.equal(result.success,true);
    setTimeout(()=>{
      this.emit('notification',{method:'item/completed',params:{item:{id:'answer'+this.turn,type:'agentMessage',text:'已收到合成答复。此测试未调用生图，不代表真实识图验收。'}}});
      this.emit('notification',{method:'turn/completed',params:{turn:{status:'completed'}}});
    },30);
  }
  reject(){throw new Error('Unexpected rejection');}
  close(){this.closed=true;}
}
const config=await loadConfig();
config.image={baseUrl:'https://fixture.invalid/v1',model:'fixture',key:'unused',size:'1536x864'};
const root=path.join(DATA,'browser-qa',randomUUID());await fs.mkdir(root,{recursive:true});
const lab=new Lab(config,{taskRoot:path.join(root,'tasks'),rpcFactory:()=>new FakeRpc()});
const {server}=await createServer(config,lab);
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,channel:process.env.CAD_LAB_BROWSER || 'msedge'});
const page=await browser.newPage({viewport:{width:1440,height:1080}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
  await page.goto(base);await page.getByText('本地脚本自检通过').waitFor();
  await page.screenshot({path:path.join(root,'desktop.png'),fullPage:true});
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  await page.locator('#plan').setInputFiles({name:'合成测试.png',mimeType:'image/png',buffer:png});
  await page.locator('#brief').fill('这是离线协议测试，不是真实户型，请核对问题交互。');
  assert.equal(await page.locator('#consent, #budget, #max-calls, #call-ceiling, #max-cost').count(),0);
  assert.equal(await page.locator('#mode').inputValue(),'generation');
  await page.locator('#create').click();
  await page.locator('#pending').getByText('合成协议测试：请确认客厅右侧是否为阳台？').waitFor();
  assert.equal((await page.locator('body').innerText()).includes('PRIVATE_'),false);
  await page.reload();await page.locator('#pending').getByText('合成协议测试：请确认客厅右侧是否为阳台？').waitFor();
  await page.screenshot({path:path.join(root,'question.png'),fullPage:true});
  await page.locator('#pending textarea').fill('合成测试答复：是阳台。');
  await page.getByRole('button',{name:'确认并继续',exact:true}).click();
  await page.getByText('已收到合成答复。此测试未调用生图，不代表真实识图验收。').waitFor();
  await page.getByText('本轮结束 · 可继续',{exact:true}).waitFor();
  const id=await page.evaluate(()=>localStorage.getItem('cad-lab-task'));
  const project=lab.project(lab.get(id));
  const {authorization}=JSON.parse(await fs.readFile(path.join(project,'state/project.json'),'utf8'));
  assert.equal(authorization.execution_profile,'local_test_no_cost');assert.equal(authorization.max_paid_cost,undefined);
  assert.equal(lab.get(id).status,'awaiting_reply');assert.equal(lab.get(id).threadId,'synthetic-thread');
  // Stop runtime, reload persisted task into another Lab: resumes only on explicit user action.
  await lab.close();
  const restored=new Lab(config,{taskRoot:path.join(root,'tasks'),rpcFactory:()=>new FakeRpc()});await restored.init();
  assert.equal(restored.get(id).threadId,'synthetic-thread');assert.equal(restored.get(id).status,'awaiting_reply');
  await restored.start(id,'合成恢复测试');
  for(let i=0;i<60&&restored.get(id).status!=='waiting_user';i++)await new Promise(r=>setTimeout(r,50));
  assert.equal(restored.get(id).status,'waiting_user');assert.equal(restored.runtime.get(id).rpc.resumeCount,1);
  await restored.cancel(id);await restored.close();
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>scrollTo(0,0));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(root,'mobile.png'),fullPage:true});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:true,checks:['desktop render','upload + original Skill init','same-task question/answer','page-refresh pending recovery','private events filtered','service-restart thread resume','cancel','mobile no overflow'],imageApiCalls:0,screenshots:root},null,2));
}finally{await browser.close();await lab.close();await new Promise(r=>server.close(r));}
