import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, LayoutTemplate, Scaling, Search } from './StudioIcons';
import { aspect, ratios, summary, type Generation } from './generation';
import { resolveTemplateImage, type PromptTemplate } from './promptTemplates';
import { apiRequest } from '../../services/authSession';
import { apiUrl } from '../../services/apiBase';
import './panels.css';

function Tool({ name, label, wide, children, onOpen, onClose }: {
  name: string; label: ReactNode; wide?: boolean; children: ReactNode; onOpen?: () => void; onClose?: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  function position() {
    const el = panel.current;
    const box = trigger.current?.getBoundingClientRect();
    if (!el || !box || !el.matches(':popover-open')) return;
    const composer = wide ? trigger.current?.closest<HTMLElement>('.ais-launch-form') : null;
    if (composer) {
      const bounds = composer.getBoundingClientRect();
      const width = Math.min(bounds.width, document.documentElement.clientWidth - 16);
      const viewportHeight = document.documentElement.clientHeight;
      const panelBottom = Math.min(viewportHeight - 8, Math.max(bounds.top - 10, 196));
      el.style.width = `${width}px`;
      el.style.maxHeight = `${Math.min(320, panelBottom - 8)}px`;
      el.style.left = `${Math.max(8, Math.min(bounds.left + (bounds.width - width) / 2, document.documentElement.clientWidth - width - 8))}px`;
      el.style.top = 'auto';
      el.style.bottom = `${viewportHeight - panelBottom}px`;
      el.style.visibility = 'visible';
      return;
    }
    const above = box.top - 16, below = window.innerHeight - box.bottom - 16;
    const up = above >= el.scrollHeight + 2 || above > below;
    el.style.maxHeight = `${Math.max(0, up ? above : below)}px`;
    el.style.top = `${up ? box.top - el.offsetHeight - 8 : box.bottom + 8}px`;
    el.style.bottom = 'auto';
    el.style.left = `${Math.max(8, Math.min(box.left, document.documentElement.clientWidth - el.offsetWidth - 8))}px`;
    el.style.visibility = 'visible';
  }
  useEffect(() => {
    if (!open) return;
    const observer = new ResizeObserver(position);
    if (panel.current) observer.observe(panel.current);
    const composer = wide ? trigger.current?.closest('.ais-launch-form') : null;
    if (composer) observer.observe(composer);
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [open, wide]);
  return <>
    <button ref={trigger} type="button" className="ais-tool" popoverTarget={id} aria-label={name} aria-expanded={open} aria-haspopup="dialog">
      {label}<ChevronDown size={13} />
    </button>
    <div ref={panel} id={id} popover="auto" role="dialog" aria-label={name} className={'ais-tool-panel' + (wide ? ' wide' : '')}
      onBeforeToggle={(e) => {
        if (e.newState === 'open') {
          e.currentTarget.style.visibility = 'hidden';
          onOpen?.();
          requestAnimationFrame(position);
        } else {
          onClose?.();
        }
      }}
      onToggle={(e) => { setOpen(e.newState === 'open'); position(); }}>
      {children}
    </div>
  </>;
}

export function GenerationTool({ value, change }: { value: Generation; change: (next: Generation) => void }) {
  const group = <K extends keyof Generation>(title: string, key: K, values: readonly Generation[K][], display: (v: Generation[K]) => ReactNode) => (
    <fieldset className={'ais-param ' + key}><legend>{title}</legend><div>
      {values.map((v) => <button type="button" key={String(v)} aria-pressed={value[key] === v} onClick={() => change({ ...value, [key]: v })}>{display(v)}</button>)}
    </div></fieldset>
  );
  return <Tool name="生成参数" label={<><Scaling size={15} />{summary(value)}</>}>
    {group('生图比例', 'ratio', ratios, (v) => <>{v === '自动' ? <Scaling size={16} /> : <i aria-hidden="true" style={{ width: 21 * Math.min(1, aspect(v)), height: 19 / Math.max(1, aspect(v)) }} />}{v}</>)}
    {group('生成分辨率', 'resolution', ['1k', '2k'], (v) => v)}
    {group('生成张数', 'count', [1, 2, 3], (v) => `${v}张`)}
    {group('透明通道开关', 'transparent', [true, false], (v) => v ? '开启' : '关闭')}
  </Tool>;
}

export function TemplateTool({ apply }: { apply: (template: PromptTemplate) => void }) {
  const [availableTemplates, setAvailableTemplates] = useState<PromptTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const requestId = useRef(0);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const previewId = useId();
  const [hovered, setHovered] = useState<{ template: PromptTemplate; rect: DOMRect; panel: HTMLElement } | null>(null);
  const hidePreview = () => setHovered(null);
  const loadTemplates = () => {
    const currentRequest = ++requestId.current;
    setLoadingTemplates(true);
    setTemplateError('');
    void apiRequest<PromptTemplate[]>('/api/v1/ai-studio/templates')
      .then((items) => {
        if (currentRequest !== requestId.current) return;
        setAvailableTemplates(items.map((item) => ({ ...item, preview: item.preview?.startsWith('/api/') ? apiUrl(item.preview) : resolveTemplateImage(item.preview || '') })));
        setCategory('全部');
      })
      .catch((reason: unknown) => {
        if (currentRequest === requestId.current) setTemplateError(reason instanceof Error ? reason.message : '模板读取失败');
      })
      .finally(() => {
        if (currentRequest === requestId.current) setLoadingTemplates(false);
      });
  };
  useEffect(() => {
    if (!hovered) return;
    const hide = () => setHovered(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [hovered]);
  const categories = ['全部', ...new Set(availableTemplates.map(({ category: c }) => c))];
  const filtered = availableTemplates.filter(({ category: c, name, prompt }) => (category === '全部' || category === c) && (c + name + prompt).includes(query.trim()));
  const showPreview = (template: PromptTemplate, element: HTMLButtonElement) => {
    const panel = element.closest<HTMLElement>('[popover]');
    if (!panel || !template.preview) return;
    const rect = element.getBoundingClientRect();
    setHovered((current) => current?.template === template &&
      current.rect.top === rect.top && current.rect.left === rect.left &&
      current.rect.width === rect.width && current.rect.height === rect.height
      ? current
      : { template, rect, panel });
  };
  const preview = hovered && typeof document !== 'undefined' ? (() => {
    const width = Math.min(280, window.innerWidth - 16);
    const above = hovered.rect.top - 16;
    const below = window.innerHeight - hovered.rect.bottom - 16;
    const showAbove = above >= 154 || above >= below;
    const height = Math.min(154, showAbove ? above : below);
    const top = showAbove ? hovered.rect.top - height - 8 : hovered.rect.bottom + 8;
    const left = Math.min(Math.max(8, hovered.rect.left + hovered.rect.width / 2 - width / 2), window.innerWidth - width - 8);
    return createPortal(
      <div id={previewId} role="tooltip" className="ais-template-hover-preview" style={{ top, left, width, height }} aria-live="polite">
        <img src={hovered.template.preview} alt={`${hovered.template.name}参考图`} />
        <strong>{hovered.template.name}</strong>
      </div>,
      hovered.panel,
    );
  })() : null;
  return <Tool name="提示词模板" wide onOpen={loadTemplates} onClose={hidePreview} label={<><LayoutTemplate size={15} />提示词模板</>}>
    <div className="ais-template-layout">
      <div className="ais-template-nav"><label><Search size={14} /><input type="search" aria-label="搜索模板" placeholder="搜索模板" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /></label>
        <div>{categories.map((c) => <button type="button" key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>)}</div>
      </div>
      <div className="ais-template-body"><header><strong>{category}</strong><small>{loadingTemplates ? '加载中…' : templateError ? '读取失败' : `${filtered.length} 个模板`}</small></header>
        {loadingTemplates ? <p role="status">正在读取模板…</p> : templateError ? <div className="ais-template-load-error" role="alert"><span>{templateError}</span><button type="button" onClick={loadTemplates}>重试</button></div> : <>
          <div className="ais-template-grid">{filtered.map((template) => <button type="button" key={`${template.category}:${template.name}`} aria-describedby={hovered?.template === template ? previewId : undefined} onMouseEnter={(e) => showPreview(template, e.currentTarget)} onMouseMove={(e) => showPreview(template, e.currentTarget)} onMouseLeave={hidePreview} onFocus={(e) => showPreview(template, e.currentTarget)} onBlur={hidePreview} onClick={(e) => { e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); hidePreview(); apply(template); }}>{template.name}</button>)}</div>
          {!availableTemplates.length && <p role="status">管理员还没有保存可用模板</p>}
          {availableTemplates.length > 0 && !filtered.length && <p role="status">没有匹配的模板</p>}
        </>}
      </div>
      {preview}
    </div>
  </Tool>;
}
