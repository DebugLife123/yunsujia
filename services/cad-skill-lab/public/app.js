const $ = id => document.getElementById(id);
const statuses = { ready:'资料就绪',starting:'正在连接',running:'执行中',waiting_user:'等待你确认',waiting_approval:'等待工具授权',awaiting_reply:'本轮结束 · 可继续',cancelled:'已停止',interrupted:'中断待恢复',failed:'执行失败' };
let token = '', current = null, pollBusy = false, eventKey = '', pendingKey = '', artifactKey = '';
const active = new Set(['starting','running','waiting_user','waiting_approval','cancelling']);
function error(e) { $('error').textContent = e.message || String(e); $('error').hidden = false; }
function clearError() { $('error').hidden = true; }
async function api(url, data) {
  const response = await fetch(url, data === undefined ? {} : { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Cad-Lab-Token':token }, body:JSON.stringify(data) });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || '请求失败'); return result;
}
function element(tag, text, cls) { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el; }
async function busy(button, fn) { button.disabled = true; clearError(); try { await fn(); } catch (e) { error(e); } finally { button.disabled = false; } }
function resetKeys() { eventKey = ''; pendingKey = ''; artifactKey = ''; }
async function history() {
  const tasks = await api('/api/tasks'); $('history').replaceChildren();
  for (const task of tasks) {
    const button = element('button', task.title, 'history-item' + (task.id === current?.id ? ' active' : ''));
    button.append(element('small', `${statuses[task.status] || task.status} · ${new Date(task.createdAt).toLocaleDateString()}`));
    button.onclick = () => busy(button, async () => { resetKeys(); render(await api(`/api/tasks/${task.id}`)); await history(); }); $('history').append(button);
  }
}
function render(task) {
  current = task; localStorage.setItem('cad-lab-task', task.id);
  $('status').textContent = statuses[task.status] || task.status;
  $('task-meta').textContent = `${task.id.slice(0,8)} · ${task.generation ? '鸟瞰首件' : '仅识别'} · 本地 Skill 模式`;
  const nextEvents = JSON.stringify(task.events);
  if (nextEvents !== eventKey) {
    const nearBottom = $('events').scrollHeight - $('events').scrollTop - $('events').clientHeight < 100;
    $('events').replaceChildren();
    for (const item of task.events) {
      const box = element('div', undefined, `event ${item.kind}`);
      box.append(element('small', `${({user:'你',assistant:'设计智能体',progress:'进度',status:'任务',error:'提示',question:'待确认'})[item.kind] || '任务'} · ${new Date(item.at).toLocaleTimeString()}`), element('div', item.text));
      $('events').append(box);
    }
    if (nearBottom || !eventKey) $('events').scrollTop = $('events').scrollHeight;
    eventKey = nextEvents;
  }
  const nextPending = task.pending?.token || '';
  if (nextPending !== pendingKey) { renderPending(task.pending); pendingKey = nextPending; }
  $('reply-form').hidden = false;
  $('reply').disabled = active.has(task.status); $('continue').disabled = active.has(task.status); $('cancel').disabled = !active.has(task.status);
  $('continue').textContent = task.status === 'ready' ? '开始验证' : '发送并继续';
  const nextArtifacts = JSON.stringify(task.artifacts);
  if (nextArtifacts !== artifactKey) {
    $('artifacts').replaceChildren(); $('artifacts').className = task.artifacts.length ? '' : 'artifact-empty';
    if (!task.artifacts.length) $('artifacts').textContent = '未通过检查的候选留在内部；原版 Skill 放行预览后，结果才会出现在这里。';
    for (const a of task.artifacts) {
      const card = element('div', undefined, 'artifact-card'); const src = `/api/tasks/${task.id}/artifacts/${a.id}`;
      const img = document.createElement('img'); img.src = src; img.alt = a.name;
      img.onerror = () => { img.removeAttribute('src'); img.alt = '预览不可用：审核依据可能已变更，请继续任务核对'; };
      const link = element('a','下载这张鸟瞰'); link.href = src; link.download = 'birdseye.png';
      card.append(element('h3',a.name),img,element('p','通过原版预览检查 ≠ 客户批准 ≠ 精确几何认证'),link); $('artifacts').append(card);
    }
    artifactKey = nextArtifacts;
  }
}
function renderPending(pending) {
  const box = $('pending'); box.replaceChildren(); box.hidden = !pending; if (!pending) return;
  box.append(element('h3',pending.kind === 'approval' ? '需要你授权本次工具操作' : '请确认后继续'));
  if (pending.kind === 'approval') {
    box.append(element('p',pending.reason),element('p',pending.command),element('p',pending.warning));
    for (const [label,approved] of [['允许一次',true],['拒绝',false]]) {
      const button = element('button',label,approved ? 'primary':'secondary');
      button.onclick = () => busy(button, async () => render(await api(`/api/tasks/${current.id}/answer`,{token:pending.token,approved}))); box.append(button);
    }
  } else {
    const form = document.createElement('form'); const inputs = {};
    if (pending.kind === 'native_question') for (const q of pending.questions) {
      const label = element('label', q.question); const input = document.createElement('textarea'); input.required=true; input.maxLength=8000; input.rows=2;
      if (q.options?.length) label.append(element('p',q.options.map(o=>`${o.label}：${o.description}`).join('\n')));
      label.append(input); form.append(label); inputs[q.id] = input;
    } else { form.append(element('p',pending.question)); const input = document.createElement('textarea'); input.required=true; input.maxLength=8000; input.rows=3; input.setAttribute('aria-label','回答智能体的问题'); form.append(input); inputs.answer=input; }
    const button=element('button','确认并继续','primary'); button.type='submit'; form.append(button);
    form.onsubmit=e=>{e.preventDefault(); busy(button,async()=>{
      const data={token:pending.token}; if(pending.kind==='native_question') data.answers=Object.fromEntries(Object.entries(inputs).map(([id,el])=>[id,el.value])); else data.answer=inputs.answer.value;
      render(await api(`/api/tasks/${current.id}/answer`,data));
    });}; box.append(form);
  }
}
function readFile(file,role) { return new Promise((resolve,reject)=>{const reader=new FileReader(); reader.onload=()=>resolve({name:file.name,role,data:String(reader.result).split(',')[1]});reader.onerror=()=>reject(new Error('文件读取失败'));reader.readAsDataURL(file);}); }
$('plan').onchange=()=>{$('plan-names').textContent=[...$('plan').files].map(f=>f.name).join(' / ');};
$('create-form').onsubmit=e=>{e.preventDefault();busy($('create'),async()=>{
  const plans=[...$('plan').files],refs=[...$('references').files],all=[...plans,...refs];
  if(all.length>5||all.some(f=>f.size>16*1024*1024)||all.reduce((s,f)=>s+f.size,0)>28*1024*1024)throw new Error('最多 5 个文件；每个 ≤16 MB，合计 ≤28 MB');
  const files=await Promise.all([...plans.map(f=>readFile(f,'plan')),...refs.map(f=>readFile(f,'reference'))]);
  const task=await api('/api/tasks',{brief:$('brief').value,files,generation:$('mode').value==='generation'});
  resetKeys();render(task);render(await api(`/api/tasks/${task.id}/start`,{}));await history();
});};
$('reply-form').onsubmit=e=>{e.preventDefault();busy($('continue'),async()=>{render(await api(`/api/tasks/${current.id}/start`,{message:$('reply').value}));$('reply').value='';});};
$('cancel').onclick=()=>busy($('cancel'),async()=>{render(await api(`/api/tasks/${current.id}/cancel`,{}));await history();});
$('new-task').onclick=()=>{$('create-form').reset();$('plan-names').textContent='';$('brief').focus();};
async function init(){
  const boot=await api('/api/bootstrap');token=boot.token;$('readiness').replaceChildren();
  for(const [text,warn] of [[`Skill v${boot.version} · ${boot.skillFiles} 个文件校验通过`,false],[boot.doctor.ok?'本地脚本自检通过':`自检待处理：${boot.doctor.message}`,!boot.doctor.ok],[boot.image.configured?`生图：${boot.image.model} · ${boot.image.baseUrl}`:'生图未配置 · 可先检查识别流程',!boot.image.configured]]) $('readiness').append(element('span',text,warn?'warn':''));
  await history();const id=localStorage.getItem('cad-lab-task');if(id){try{render(await api(`/api/tasks/${id}`));}catch{localStorage.removeItem('cad-lab-task');}}
  setInterval(async()=>{if(!current||pollBusy||document.hidden)return;pollBusy=true;try{const old=current.status;render(await api(`/api/tasks/${current.id}`));if(old!==current.status)await history();}catch(e){error(e);}finally{pollBusy=false;}},2000);
}
init().catch(error);
