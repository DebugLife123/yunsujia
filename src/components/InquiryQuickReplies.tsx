import { createId } from '../utils/id';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadQuickReplies, saveQuickReplies, type QuickReplySettings } from '../services/inquiries';
import { readAuthSession } from '../services/authSession';
import './InquiryQuickReplies.css';

type Draft = { id: string; text: string };

export default function InquiryQuickReplies({ value, onChange, disabled, inputRef }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const [settings, setSettings] = useState<QuickReplySettings | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const role = readAuthSession()?.user.role;
  const canManage = role === 'COMPANY_ADMIN' || role === 'COMPANY_EDITOR';

  useEffect(() => {
    let active = true;
    void loadQuickReplies().then((result) => { if (active) setSettings(result); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : '快捷回复读取失败'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, [open]);

  async function refresh(openEditor = false) {
    setLoading(true);
    setError('');
    try {
      const result = await loadQuickReplies();
      setSettings(result);
      if (openEditor && canManage) {
        setDrafts(result.replies.map((text) => ({ id: createId(), text })));
        setOpen(true);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '快捷回复读取失败');
    } finally { setLoading(false); }
  }

  async function save() {
    if (!settings || saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await saveQuickReplies({ replies: drafts.map((item) => item.text.trim()), version: settings.version });
      setSettings(result);
      setOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '快捷回复保存失败');
    } finally { setSaving(false); }
  }

  return <section className="quick-replies" aria-label="快捷回复">
    <header><strong>快捷回复</strong>{canManage && <button type="button" disabled={loading} onClick={() => void refresh(true)}>{loading ? '读取中…' : '管理话术'}</button>}</header>
    {settings && <div className="quick-replies-options">{settings.replies.map((text, index) => {
      const next = value ? `${value}\n${text}` : text;
      return <button key={`${index}-${text}`} type="button" title={next.length > 2000 ? '当前草稿剩余字数不足' : text} disabled={disabled || next.length > 2000} onClick={() => { onChange(next); inputRef.current?.focus(); }}>{text}</button>;
    })}{settings.replies.length === 0 && <span>暂无快捷回复</span>}</div>}
    {!open && error && <p className="quick-replies-error" role="alert">{error}<button type="button" disabled={loading} onClick={() => void refresh()}>重新读取</button></p>}
    {open && createPortal(<dialog ref={dialog} className="quick-replies-dialog" aria-labelledby="quick-replies-title" onCancel={(event) => { event.preventDefault(); if (!saving) setOpen(false); }}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <header><div><h2 id="quick-replies-title">管理快捷回复</h2><span>{drafts.length} / 20 条</span></div><button type="button" aria-label="关闭快捷回复管理" disabled={saving} onClick={() => setOpen(false)}>×</button></header>
        <div className="quick-replies-editor">
          {drafts.map((item, index) => <div className="quick-reply-row" key={item.id}><label><span>话术 {index + 1}</span><textarea required maxLength={500} rows={2} value={item.text} disabled={saving} onChange={(event) => setDrafts((current) => current.map((row) => row.id === item.id ? { ...row, text: event.target.value } : row))} /></label><button type="button" disabled={saving} onClick={() => setDrafts((current) => current.filter((row) => row.id !== item.id))}>移除</button></div>)}
          <button type="button" className="quick-reply-add" disabled={saving || drafts.length >= 20} onClick={() => setDrafts((current) => [...current, { id: createId(), text: '' }])}>＋ 新增话术</button>
        </div>
        {error && <p className="quick-replies-error" role="alert">{error}</p>}
        <footer><button type="button" disabled={saving} onClick={() => setOpen(false)}>取消</button><button type="submit" className="quick-replies-save" disabled={saving || drafts.some((item) => !item.text.trim())}>{saving ? '保存中…' : '保存'}</button></footer>
      </form>
    </dialog>, document.body)}
  </section>;
}
