import { createId } from '../utils/id';
import StudioBillingSettings from '../features/aiStudio/StudioBillingSettings';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import { templates as examples } from '../features/aiStudio/promptTemplates';
import { useAppStore } from '../stores/appStore';
import { getAiStudioSettings, readAiStudioModels, saveAiStudioSettings, saveAiStudioTemplates, uploadAiStudioImage, type AiStudioSettingsDraft, type ManagedPromptTemplate } from '../services/aiStudioAdmin';
import './AdminPage.css';
import './AdminAiStudioPage.css';

const initial: AiStudioSettingsDraft = { provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: '', allowedModels: [], chatProtocol: 'UNCONFIGURED', chatModel: '', apiKey: '', clearApiKey: false, chatApiKey: '', clearChatApiKey: false, templates: examples.map((item, index) => ({ ...item, id: `template-${index + 1}` })) };
export default function AdminAiStudioPage() {
  const navigate = useNavigate(); const signOut = useAppStore((state) => state.signOut);
  const createButtonRef = useRef<HTMLButtonElement>(null); const templateNameRef = useRef<HTMLInputElement>(null); const removeCancelRef = useRef<HTMLButtonElement>(null); const removeDialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(initial); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [readingModels, setReadingModels] = useState(false); const [models, setModels] = useState<string[]>([]);
  const [chatKeyConfigured, setChatKeyConfigured] = useState(false);
  const [keyConfigured, setKeyConfigured] = useState(false); const [keyMask, setKeyMask] = useState(''); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [uploading, setUploading] = useState<string | null>(null);
  const [creatingTemplate, setCreatingTemplate] = useState(false); const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null); const [addingTemplate, setAddingTemplate] = useState(false); const [templateError, setTemplateError] = useState('');
  const [pendingRemoval, setPendingRemoval] = useState<ManagedPromptTemplate | null>(null); const [removingTemplate, setRemovingTemplate] = useState(false); const [removeError, setRemoveError] = useState('');
  const [newTemplate, setNewTemplate] = useState<Omit<ManagedPromptTemplate, 'id'>>({ name: '', category: '空间设计', prompt: '', preview: '' });
  useEffect(() => { let live = true; void getAiStudioSettings().then((data) => { if (!live) return; setDraft({ provider: data.provider, baseUrl: data.baseUrl, model: data.model, allowedModels: data.allowedModels || [], chatProtocol: data.chatProtocol || 'UNCONFIGURED', chatModel: data.chatModel || '', apiKey: '', clearApiKey: false, chatApiKey: '', clearChatApiKey: false, templates: data.templates.length ? data.templates : initial.templates }); setModels(data.allowedModels || []); setKeyConfigured(data.apiKeyConfigured); setChatKeyConfigured(data.chatApiKeyConfigured); setKeyMask(data.apiKeyMask); }).catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : '配置读取失败'); }).finally(() => { if (live) setLoading(false); }); return () => { live = false; }; }, []);
  useEffect(() => {
    if (!creatingTemplate) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.setTimeout(() => templateNameRef.current?.focus(), 0);
    const onKeyDown = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setCreatingTemplate(false); };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, [creatingTemplate]);
  useEffect(() => {
    const dialog = removeDialogRef.current;
    if (pendingRemoval && dialog && !dialog.open) {
      dialog.showModal();
      removeCancelRef.current?.focus();
    } else if (!pendingRemoval && dialog?.open) {
      dialog.close();
    }
  }, [pendingRemoval]);
  const openTemplateModal = () => { setEditingTemplateId(null); setNewTemplate({ name: '', category: '空间设计', prompt: '', preview: '' }); setTemplateError(''); setCreatingTemplate(true); };
  const openEditTemplate = (item: ManagedPromptTemplate) => { setEditingTemplateId(item.id); setNewTemplate({ name: item.name, category: item.category, prompt: item.prompt, preview: item.preview }); setTemplateError(''); setCreatingTemplate(true); };
  async function addTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addingTemplate) return;
    const item = { ...newTemplate, id: editingTemplateId || createId(), name: newTemplate.name.trim(), category: newTemplate.category.trim(), prompt: newTemplate.prompt.trim() };
    if (!item.name || !item.category || !item.prompt) return;
    if (editingTemplateId) {
      setDraft((value) => ({ ...value, templates: value.templates.map((template) => template.id === editingTemplateId ? item : template) }));
      setCreatingTemplate(false); setEditingTemplateId(null);
      setNotice('模板修改已加入草稿，点击“保存全部配置”后同步到用户端。');
      return;
    }
    setAddingTemplate(true); setTemplateError(''); setError(''); setNotice('');
    try {
      const savedTemplates = await saveAiStudioTemplates([...draft.templates, item]);
      setDraft((value) => ({ ...value, templates: savedTemplates }));
      setCreatingTemplate(false);
      setNotice('模板已保存并同步到用户端。');
    } catch (reason) {
      setTemplateError(reason instanceof Error ? reason.message : '模板保存失败');
    } finally {
      setAddingTemplate(false);
    }
  }
  async function confirmRemoveTemplate() {
    if (!pendingRemoval || removingTemplate) return;
    setRemovingTemplate(true); setRemoveError('');
    try {
      const remaining = draft.templates.filter((item) => item.id !== pendingRemoval.id);
      const savedTemplates = await saveAiStudioTemplates(remaining);
      setDraft((value) => ({ ...value, templates: savedTemplates }));
      setNotice(`模板“${pendingRemoval.name}”已移除并自动保存。`);
      setPendingRemoval(null);
    } catch (reason) {
      setRemoveError(reason instanceof Error ? reason.message : '模板移除失败，请重试。');
    } finally {
      setRemovingTemplate(false);
    }
  }
  async function uploadNewTemplateImage(event: ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; event.target.value = ''; if (!file) return; setUploading('new'); setTemplateError(''); try { const preview = await uploadAiStudioImage(file); setNewTemplate((value) => ({ ...value, preview })); } catch (reason) { setTemplateError(reason instanceof Error ? reason.message : '参考图上传失败'); } finally { setUploading(null); } }
  function trapTemplateTab(event: KeyboardEvent<HTMLDivElement>) { if (event.key !== 'Tab') return; const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')).filter((element) => element.offsetParent !== null); const first = controls[0]; const last = controls.at(-1); if (!first || !last) return; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } }
  async function save() { setSaving(true); setError(''); setNotice(''); try { const allowedModels = draft.allowedModels.includes(draft.model) ? draft.allowedModels : [...draft.allowedModels, draft.model].filter(Boolean); const saved = await saveAiStudioSettings({ ...draft, allowedModels }); setDraft((value) => ({ ...value, model: saved.model, allowedModels: saved.allowedModels, apiKey: '', clearApiKey: false, chatApiKey: '', clearChatApiKey: false, baseUrl: saved.baseUrl })); setModels((value) => Array.from(new Set([...value, ...saved.allowedModels]))); setKeyConfigured(saved.apiKeyConfigured); setKeyMask(saved.apiKeyMask); setNotice('AI 创作配置已保存，用户只能使用已勾选的模型。'); } catch (reason) { setError(reason instanceof Error ? reason.message : '配置保存失败'); } finally { setSaving(false); } }
  async function readModels() { setReadingModels(true); setError(''); try { const result = await readAiStudioModels({ baseUrl: draft.baseUrl, apiKey: draft.apiKey }); const ids = result.map((item) => item.id).filter(Boolean); setModels((value) => Array.from(new Set([...value, ...ids]))); setDraft((value) => { const model = value.model || (ids.length === 1 ? ids[0] : ''); const allowedModels = value.allowedModels.length ? value.allowedModels : model && ids.includes(model) ? [model] : value.allowedModels; return { ...value, model, allowedModels }; }); setNotice(ids.length ? `已读取 ${ids.length} 个模型，请勾选生图模型，并单独填写对话模型。` : '服务商返回的模型列表为空。'); } catch (reason) { setError(reason instanceof Error ? reason.message : '读取模型列表失败'); } finally { setReadingModels(false); } }
  function setDefaultModel(model: string) { setDraft((value) => ({ ...value, model, allowedModels: value.allowedModels.includes(model) ? value.allowedModels : [...value.allowedModels, model] })); setModels((value) => value.includes(model) ? value : [...value, model]); }
  function toggleAllowedModel(model: string, enabled: boolean) { setDraft((value) => { const allowedModels = enabled ? Array.from(new Set([...value.allowedModels, model])) : value.allowedModels.filter((item) => item !== model); return { ...value, allowedModels, model: enabled ? (value.model || model) : value.model === model ? allowedModels[0] || '' : value.model }; }); }
  function selectAllModels() { if (!models.length) return; setDraft((value) => ({ ...value, allowedModels: models, model: value.model && models.includes(value.model) ? value.model : models[0] })); }
  function keepDefaultModel() { setDraft((value) => ({ ...value, allowedModels: value.model ? [value.model] : [] })); }
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage"><AdminTopbar title="AI 创作配置" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} /><main className="admin-content admin-ai-content">
    <div className="admin-heading"><div><span className="admin-kicker">CREATIVE / MODEL & PROMPTS</span><h1>AI 对话创作台</h1></div><button className="admin-ai-save" type="button" onClick={() => void save()} disabled={loading || saving}>{saving ? '保存中…' : '保存全部配置'}</button></div>
    {error && <div className="admin-error" role="alert">{error}</div>}{notice && <div className="admin-ai-notice" role="status">{notice}</div>}
    {loading ? <div className="admin-ai-loading">正在读取 AI 创作配置…</div> : <>
      <section className="admin-ai-model"><div className="admin-ai-model-heading"><span>MODEL CONNECTION</span><h2>模型连接</h2></div><div className="admin-ai-model-fields">
        <label>接口协议<select value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value })}><option value="openai-compatible">OpenAI 风格图片接口</option><option value="custom-relay">国内中转站（自定义协议）</option></select><small>中转站的请求路径、参数和返回格式不同，需要按服务商文档适配。</small></label>
        <label>API 地址<input type="url" required value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} placeholder="https://api.example.com/v1" /><small>填写服务商的接口根地址，例如截图中的 http://www.openai2api.com:3000/v1，不要填写 /models。</small></label>
        <label>默认生图模型<div className="admin-ai-model-input"><input required value={draft.model} onChange={(e) => setDraft((value) => ({ ...value, model: e.target.value }))} onBlur={() => { const model = draft.model.trim(); if (model) { setDraft((value) => ({ ...value, allowedModels: value.allowedModels.includes(model) ? value.allowedModels : [...value.allowedModels, model] })); setModels((value) => value.includes(model) ? value : [...value, model]); } }} placeholder="例如：grok-imagine-image-2.0" /><button type="button" onClick={() => void readModels()} disabled={readingModels || !draft.baseUrl}>{readingModels ? '读取中…' : '通过 Key 读取'}</button></div><small>图片生成只使用这里配置的模型。</small></label>
        <label>对话协议<select value={draft.chatProtocol} onChange={(e) => setDraft({ ...draft, chatProtocol: e.target.value as AiStudioSettingsDraft['chatProtocol'] })}><option value="UNCONFIGURED">尚未配置</option><option value="ANTHROPIC_MESSAGES">Anthropic Messages · /v1/messages</option><option value="OPENAI_CHAT_COMPLETIONS">Chat Completions · /v1/chat/completions</option><option value="OPENAI_RESPONSES">Responses · /v1/responses</option></select><small>按中转站文档选择协议。</small></label>
        <label>对话文本模型<div className="admin-ai-model-input"><input list="admin-ai-chat-model-list" value={draft.chatModel} onChange={(e) => setDraft({ ...draft, chatModel: e.target.value })} placeholder="填写可进行文本对话的模型名称" /><datalist id="admin-ai-chat-model-list">{models.map((model) => <option key={model} value={model} />)}</datalist></div><small>可从模型列表选择或手动填写；不能使用纯生图模型。</small></label>
        <label className="admin-ai-key">生图 API Key<input type="password" autoComplete="new-password" value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value, clearApiKey: false })} placeholder={keyConfigured ? `已配置 ${keyMask} · 留空保留当前密钥` : '粘贴模型服务商提供的 API Key'} /><small>{keyConfigured ? '密钥已加密保存。留空不会覆盖现有密钥。' : '密钥仅提交至后端保存，不会写入浏览器存储。'}</small></label>
        <label className="admin-ai-key">对话 API Key（可选）<input type="password" autoComplete="new-password" value={draft.chatApiKey} onChange={e => setDraft({ ...draft, chatApiKey: e.target.value, clearChatApiKey: false })} placeholder={chatKeyConfigured ? '已配置独立对话密钥 · 留空保留' : '未配置时使用生图密钥'} /><small>对话和生图使用不同密钥时，在这里设置对话密钥。</small></label>
        {chatKeyConfigured && <button type="button" className="admin-ai-clear-key" onClick={() => setDraft({ ...draft, clearChatApiKey: !draft.clearChatApiKey, chatApiKey: '' })}>{draft.clearChatApiKey ? '取消清除对话密钥' : '清除独立对话密钥'}</button>}
        {keyConfigured && <button type="button" className="admin-ai-clear-key" onClick={() => setDraft({ ...draft, clearApiKey: !draft.clearApiKey, apiKey: '' })}>{draft.clearApiKey ? '取消清除密钥' : '清除已保存密钥'}</button>}
      </div><section className="admin-ai-model-access"><header><div><h3>用户可用模型 <small>{draft.allowedModels.length} 个已启用</small></h3><p>只会在用户创作台展示已勾选的模型。默认模型也必须处于启用状态。</p></div><div className="admin-ai-model-actions"><button type="button" onClick={selectAllModels} disabled={!models.length}>全部启用</button><button type="button" onClick={keepDefaultModel} disabled={!draft.model}>仅保留默认</button></div></header>{models.length ? <div className="admin-ai-model-list">{models.map((model) => <div className="admin-ai-model-option" key={model}><label><input type="checkbox" checked={draft.allowedModels.includes(model)} onChange={(event) => toggleAllowedModel(model, event.target.checked)} /><span>{model}</span></label><label className="admin-ai-model-default"><input type="radio" name="ai-studio-default-model" checked={draft.model === model} disabled={!draft.allowedModels.includes(model)} onChange={() => setDefaultModel(model)} /><span>默认</span></label></div>)}</div> : <div className="admin-ai-model-empty">点击“通过 Key 读取”载入模型后，可勾选用户端开放的模型。手动填写默认模型时，该模型会自动加入允许列表。</div>}</section><div className="admin-ai-runtime-note"><span className="admin-ai-dot" />API Key 始终由服务端代理保存和调用，不会下发到浏览器。用户端的模型选择会由后端白名单校验。</div></section>
      <StudioBillingSettings />
      <section className="admin-ai-templates"><header><div><span>REFERENCE LIBRARY</span><h2>提示词模板 <small>{draft.templates.length}</small></h2><p>新建与移除会立即保存；编辑模板后，请点“保存全部配置”。</p></div><button ref={createButtonRef} type="button" onClick={openTemplateModal}>＋ 新建模板</button></header>
        <div className="admin-ai-template-grid">{draft.templates.map((item) => <article className="admin-ai-template-card" key={item.id}><div className="admin-ai-template-card-preview">{item.preview ? <img src={item.preview} alt={`${item.name}参考图`} /> : <span>暂无参考图</span>}</div><div className="admin-ai-template-card-copy"><strong title={item.name}>{item.name}</strong><span>{item.category}</span><p>{item.prompt}</p></div><footer><button type="button" onClick={() => openEditTemplate(item)}>编辑</button><button type="button" className="admin-ai-delete" aria-label={`移除模板：${item.name}`} onClick={() => { setRemoveError(''); setPendingRemoval(item); }}>移除</button></footer></article>)}</div>
        {!draft.templates.length && <div className="admin-ai-empty">还没有提示词模板。新建模板后，用户即可在创作台中使用。</div>}
      </section>
    </>}
    <dialog ref={removeDialogRef} className="admin-ai-modal admin-ai-remove-dialog" aria-labelledby="admin-ai-remove-title" aria-describedby="admin-ai-remove-description" onCancel={(event) => { event.preventDefault(); if (!removingTemplate) setPendingRemoval(null); }} onClose={() => { if (pendingRemoval) setPendingRemoval(null); }}>
      <header><div><span>REMOVE PROMPT TEMPLATE</span><h2 id="admin-ai-remove-title">确认移除模板？</h2></div><button type="button" className="admin-ai-modal-close" aria-label="取消移除" disabled={removingTemplate} onClick={() => setPendingRemoval(null)}>×</button></header>
      <p className="admin-ai-remove-copy" id="admin-ai-remove-description">“{pendingRemoval?.name}”将从管理列表和用户端移除，确认后会立即保存，无法撤销。</p>
      {removeError && <p className="admin-ai-modal-error" role="alert">{removeError}</p>}
      <footer><button ref={removeCancelRef} type="button" className="admin-ai-modal-cancel" disabled={removingTemplate} onClick={() => setPendingRemoval(null)}>取消</button><button type="button" className="admin-ai-remove-confirm" disabled={removingTemplate} onClick={() => void confirmRemoveTemplate()}>{removingTemplate ? '正在保存…' : '确认移除'}</button></footer>
    </dialog>
    {creatingTemplate && <div className="admin-ai-modal-backdrop" onMouseDown={(event) => { if (!addingTemplate && event.target === event.currentTarget) setCreatingTemplate(false); }}><div className="admin-ai-modal" role="dialog" aria-modal="true" aria-labelledby="admin-ai-modal-title" onKeyDown={trapTemplateTab}><header><div><span>{editingTemplateId ? 'EDIT PROMPT TEMPLATE' : 'NEW PROMPT TEMPLATE'}</span><h2 id="admin-ai-modal-title">{editingTemplateId ? '编辑提示词模板' : '新建提示词模板'}</h2><p>{editingTemplateId ? '修改内容会先保存到当前草稿。' : '点击保存并添加后，模板会立即同步到用户端。'}</p></div><button type="button" className="admin-ai-modal-close" aria-label="关闭模板编辑" disabled={addingTemplate} onClick={() => setCreatingTemplate(false)}>×</button></header><form onSubmit={addTemplate}><div className="admin-ai-modal-layout"><div className="admin-ai-modal-fields"><label>模板名称<input ref={templateNameRef} autoFocus required maxLength={80} value={newTemplate.name} onChange={(event) => setNewTemplate((value) => ({ ...value, name: event.target.value }))} placeholder="例如：自然原木客厅" /></label><label>分类<input required maxLength={60} value={newTemplate.category} onChange={(event) => setNewTemplate((value) => ({ ...value, category: event.target.value }))} placeholder="例如：空间设计" /></label><label>提示词<textarea required maxLength={12000} rows={7} value={newTemplate.prompt} onChange={(event) => setNewTemplate((value) => ({ ...value, prompt: event.target.value }))} placeholder="填写用户使用该模板时加入输入框的提示词…" /><small>{newTemplate.prompt.length.toLocaleString()} / 12,000</small></label></div><div className="admin-ai-modal-image"><div className="admin-ai-modal-image-preview">{newTemplate.preview ? <img src={newTemplate.preview} alt="模板参考图预览" /> : <span>尚未添加参考图</span>}</div><label className="admin-ai-modal-upload">{uploading === 'new' ? '上传中…' : newTemplate.preview ? '更换参考图' : '上传参考图'}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading !== null || addingTemplate} onChange={(event) => void uploadNewTemplateImage(event)} /></label>{newTemplate.preview && <button type="button" className="admin-ai-modal-remove-image" disabled={addingTemplate} onClick={() => setNewTemplate((value) => ({ ...value, preview: '' }))}>移除参考图</button>}<small>JPG、PNG 或 WEBP，最大 10 MB</small></div></div>{templateError && <p className="admin-ai-modal-error" role="alert">{templateError}</p>}<footer><button type="button" className="admin-ai-modal-cancel" disabled={addingTemplate} onClick={() => setCreatingTemplate(false)}>取消</button><button type="submit" className="admin-ai-modal-submit" disabled={uploading !== null || addingTemplate}>{addingTemplate ? '保存中…' : editingTemplateId ? '暂存修改' : '保存并添加模板'}</button></footer></form></div></div>}
  </main></div></div>;
}
