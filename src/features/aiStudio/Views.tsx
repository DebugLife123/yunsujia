import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Check,
  Columns2,
  Download,
  Expand,
  FolderOpen,
  Heart,
  ImageIcon,
  Plus,
  RotateCw,
  Search,
  SlidersHorizontal,
  X,
} from './StudioIcons';
import { base, fmt, image, type Result, type Session } from './model';
import { aspect, defaults, type Generation } from './generation';
import { useAppStore } from '../../stores/appStore';
import { saveStudioResultToProject } from './aiStudioProjects';
import { aiStudioBusinessEnabled } from '../../services/aiStudioData';
import { StudioImage } from './StudioImage';

function resultImage(result: Result) {
  return result.imageUrl || image[result.scene];
}

function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="ais-modal"
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="关闭弹窗" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
async function download(r: Result, g: Generation) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = resultImage(r);
  await img.decode();
  const canvas = document.createElement('canvas');
  const longEdge = g.resolution === '2k' ? 2048 : 1024;
  const ratio = img.width / img.height;
  canvas.width = Math.round(longEdge * Math.min(1, ratio));
  canvas.height = Math.round(longEdge / Math.max(1, ratio));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error();
  // Opaque exports fill the frame; alpha exports preserve the whole fixture with transparent margins.
  const scale = (g.transparent ? Math.min : Math.max)(canvas.width / img.width, canvas.height / img.height);
  const w = img.width * scale, h = img.height * scale;
  ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, g.transparent ? 'image/png' : 'image/jpeg', 0.9));
  if (!blob) throw Error();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const name = ['云速佳', r.imageUrl ? '效果图' : '示例', r.brief.space, r.brief.style, r.id.slice(0, 8)]
    .filter(Boolean).join('-').replace(/[\\/:*?"<>|]/g, '_');
  a.download = `${name}.${g.transparent ? 'png' : 'jpg'}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function Results({
  s,
  r,
  patch,
  show,
  edit,
  generationPending,
  regen,
  toast,
}: {
  s: Session;
  r: Result;
  patch: (s: Session) => void;
  show: (r: Result) => void;
  edit: () => void;
  generationPending: boolean;
  regen: () => void;
  toast: (v: string) => void;
}) {
  const [modal, setModal] = useState<'zoom' | 'compare' | 'save' | null>(null);
  const [other, setOther] = useState(s.results.find((x) => x.id !== r.id)?.id || '');
  const projects = useAppStore((state) => state.projects);
  const [projectId, setProjectId] = useState(r.projectId || 'new');
  const [newProjectName, setNewProjectName] = useState(r.project || `${r.brief.style || 'AI'}${r.brief.space || '空间'}方案`);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [naturalRatio, setNaturalRatio] = useState<number>();
  const alt = s.results.find((x) => x.id === other);
  const index = s.results.indexOf(r) + 1;
  const generation = r.generation ?? s.generation ?? defaults;
  const frame = {
    aspectRatio: naturalRatio ?? aspect(generation.ratio),
    objectFit: 'contain' as const,
  };
  const num = (v: number) => String(v).padStart(2, '0');
  const update = (fields: Partial<Result>) =>
    patch({ ...s, results: s.results.map((x) => (x.id === r.id ? { ...x, ...fields } : x)) });
  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError('');
    try {
      await download(r, generation);
      toast('图片已开始下载。');
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : '图片暂时无法下载，请检查图片链接后重试。');
    } finally {
      setDownloading(false);
    }
  };
  const parent = s.results.find((x) => x.id === r.parent);
  return (
    <>
      <div className="ais-pagehead ais-resulthead">
        <div>
          <h1>生成结果</h1>
          <p>{s.title}</p>
        </div>
        <Link className="ais-secondary" to={`${base}/s/${s.id}`}>
          <ArrowLeft size={15} />
          返回对话
        </Link>
      </div>
      <div className="ais-resultgrid">
        <div className="ais-resultphoto">
          <button
            aria-label="放大预览"
            style={{ aspectRatio: frame.aspectRatio, maxWidth: `min(100%, ${frame.aspectRatio * 62}vh, ${frame.aspectRatio * 760}px)` }}
            onClick={() => setModal('zoom')}
          >
            <StudioImage
              src={resultImage(r)}
              alt={s.title + (r.imageUrl ? '生成结果' : '示意图')}
              onLoad={r.imageUrl ? (event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth && naturalHeight) setNaturalRatio(naturalWidth / naturalHeight);
              } : undefined}
            />
            <span className="ais-expand">
              <Expand size={18} />
            </span>
          </button>
        </div>
        <aside className="ais-resultinfo">
          <h2>方案 {num(index)}</h2>
          {r.projectId && <Link className="ais-textbtn" to={`/projects?projectId=${r.projectId}`}>打开项目：{r.project || '我的项目'} <ArrowUpRight size={15} /></Link>}
          <p>
            {r.imageUrl ? 'AI 模型生成' : '本地示例素材'}
            {parent && ` · 基于方案 ${num(s.results.indexOf(parent) + 1)} 修改`}
          </p>
          <dl>
            {[
              ['空间', r.brief.space || '客厅'],
              ['风格', r.brief.style || '未指定'],
              ['氛围', r.brief.mood || '未指定'],
              ['规格', `${generation.ratio} · ${generation.resolution} · ${generation.transparent ? 'PNG' : 'JPG'}`],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="ais-resulttools">
            <button onClick={() => update({ favorite: !r.favorite })} aria-pressed={r.favorite}>
              <Heart size={15} fill={r.favorite ? 'currentColor' : 'none'} />
              {r.favorite ? '已收藏' : '收藏'}
            </button>
            <button onClick={() => void handleDownload()} disabled={downloading}>
              <Download size={15} />
              {downloading ? '正在准备…' : r.imageUrl ? '下载图片' : '下载示例'}
            </button>
          </div>
          {downloadError && <div className="ais-result-action-error" role="alert"><span>{downloadError}</span><button type="button" onClick={() => void handleDownload()} disabled={downloading}>重试下载</button></div>}
          <div className="ais-versions">
            <h3>
              本次创作 <small>{s.results.length} 版</small>
            </h3>
            <div>
              {s.results.map((x, i) => (
                <button
                  key={x.id}
                  aria-label={`查看方案 ${i + 1}`}
                  aria-pressed={r.id === x.id}
                  onClick={() => show(x)}
                >
                  <StudioImage src={resultImage(x)} alt={`方案 ${i + 1}`} />
                  <span>{num(i + 1)}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
      <div className="ais-actionbar ais-resultsbar">
        <button className="ais-textbtn" disabled={generationPending} onClick={regen}>
          <RotateCw size={15} />
          {generationPending ? '正在生成…' : '再生成一版'}
        </button>
        <div>
          <button
            className="ais-secondary"
            disabled={!alt}
            title={!alt ? '再生成一版后即可对比' : undefined}
            onClick={() => setModal('compare')}
          >
            <Columns2 size={15} />
            并排对比
          </button>
          <button className="ais-secondary" onClick={edit}>
            <SlidersHorizontal size={15} />
            基于本图修改
          </button>
          <button className="ais-primary" onClick={() => setModal('save')}>
            {r.project ? <Check size={15} /> : <Bookmark size={15} />} {r.project ? '已保存方案' : '保存到方案'}
          </button>
        </div>
      </div>
      <section className="ais-resultbrief" aria-labelledby="ais-resultbrief-title">
        <h2 id="ais-resultbrief-title">这轮设计要求</h2>
        <p>{r.brief.notes || '按默认设计要求预览。'}</p>
      </section>
      {modal && (
        <Modal
          close={() => setModal(null)}
          title={
            modal === 'zoom'
              ? `方案 ${num(index)} · 放大预览`
              : modal === 'compare'
                ? '并排对比'
                : '保存到我的项目'
          }
        >
          {modal === 'zoom' ? (
            <StudioImage className="ais-zoomimg" style={frame} src={resultImage(r)} alt="方案放大预览" />
          ) : modal === 'compare' && alt ? (
            <>
              <label className="ais-field">
                与当前图片对比
                <select value={other} onChange={(e) => setOther(e.target.value)}>
                  {s.results
                    .filter((x) => x.id !== r.id)
                    .map((x) => (
                      <option value={x.id} key={x.id}>
                        方案 {num(s.results.indexOf(x) + 1)}
                      </option>
                    ))}
                </select>
              </label>
              <div className="ais-compare">
                {[r, alt].map((x) => (
                  <figure key={x.id}>
                    <StudioImage style={frame} src={resultImage(x)} alt="方案对比图片" />
                    <figcaption>
                      方案 {num(s.results.indexOf(x) + 1)} · {x.brief.style || '默认风格'}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </>
          ) : (
            <>
              <p>保存后，这张效果图会作为方案版本出现在“我的项目”中。</p>
              <label className="ais-field">
                目标项目
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="new">新建项目</option>
                  {projects.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
                </select>
              </label>
              {projectId === 'new' && <label className="ais-field">
                新项目名称
                <input maxLength={160} value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} placeholder="例如：客厅改造方案" />
              </label>}
              <button
                className="ais-primary"
                disabled={saving}
                onClick={() => {
                  if (saving) return;
                  if (r.projectId && projectId === r.projectId) {
                    setModal(null);
                    toast('这张图片已保存到当前项目。');
                    return;
                  }
                  setSaving(true);
                  setSaveError('');
                  const persisted = async () => {
                    const next = await saveStudioResultToProject(s, r, projectId, newProjectName);
                    useAppStore.setState((state) => ({
                      projects: [next, ...state.projects.filter((item) => item.id !== next.id)],
                      currentProject: next,
                      projectsStatus: 'ready',
                    }));
                    setProjectId(next.id);
                    setNewProjectName(next.name);
                    update({ project: next.name, projectId: next.id });
                    setModal(null);
                    toast(`已保存到「${next.name}」，可在我的项目中继续编辑`);
                  };
                  void persisted().catch((error: unknown) => setSaveError(error instanceof Error ? error.message : '项目保存失败，请重试。')).finally(() => setSaving(false));
                }}
              >
                {saving ? '正在保存…' : '确认保存'} <Check size={15} />
              </button>
              {saveError && <p role="alert">{saveError}</p>}
            </>
          )}
        </Modal>
      )}
    </>
  );
}
export function Library({
  sessions,
  open,
  show,
  remove,
}: {
  sessions: Session[];
  open: (s: Session) => void;
  show: (s: Session, r: Result) => void;
  remove: (s: Session) => Promise<void>;
}) {
  const nav = useNavigate();
  const [pendingDelete, setPendingDelete] = useState<Session | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'all';
  const [query, setQuery] = useState('');
  const entries: { s: Session; r?: Result }[] =
    tab === 'all'
      ? sessions.map((s) => ({ s }))
      : sessions.flatMap((s) =>
          s.results.filter((r) => (tab === 'fav' ? r.favorite : !!r.project)).map((r) => ({ s, r })),
        );
  const visible = entries.filter(({ s, r }) =>
    (s.title + ' ' + (r?.project || '') + ' ' + (r?.brief.style || s.brief.style)).includes(query.trim()),
  );
  return (
    <>
      <div className="ais-librarybar">
        <div className="ais-tabs">
          {[
            ['all', '全部创作'],
            ['fav', '我的收藏'],
            ['saved', '已保存方案'],
          ].map(([id, title]) => (
            <button key={id} aria-pressed={tab === id} onClick={() => setParams((previous) => { const next = new URLSearchParams(previous); if (id === 'all') next.delete('tab'); else next.set('tab', id); return next; })}>
              {title}
            </button>
          ))}
        </div>
        <div className="ais-library-actions">
          <label className="ais-search">
            <Search size={15} />
            <input
              placeholder="搜索创作或项目"
              aria-label="搜索创作或项目"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Link className="ais-primary" to={base}>
            <Plus size={16} />
            开始新创作
          </Link>
        </div>
      </div>
      <div className="ais-libgrid">
        {visible.map(({ s, r }) => {
          const pic = r || s.results.at(-1);
          const b = r?.brief || s.brief;
          return (
            <div className="ais-libentry" key={r?.id || s.id} data-session-id={s.id}><button className="ais-libcard" onClick={() => (r ? show(s, r) : open(s))}>
              <div className="ais-libimg">
                {pic ? (
                  <StudioImage alt={s.title} src={resultImage(pic)} />
                ) : (
                  <span>
                    <ImageIcon />
                    等待首次预览
                  </span>
                )}
                <small>
                  {r?.project && tab === 'saved'
                    ? r.project
                    : s.id === 'sample-daylight'
                      ? '示例会话'
                      : r
                        ? '示例图片'
                        : s.results.length
                          ? `${s.results.length} 个版本`
                          : '对话草稿'}
                </small>
              </div>
              <div className="ais-libbody">
                <small>
                  {b.space || '空间待定'} / {b.style || '风格待定'}
                </small>
                <h3>{s.title}</h3>
                <footer>
                  <span>{fmt(r?.date || s.date)} · {aiStudioBusinessEnabled() ? '账号记录' : '本地记录'}</span>
                  <ArrowUpRight size={15} />
                </footer>
              </div>
            </button>
            {tab === 'all' && <button className="ais-delete-session" onClick={() => { setDeleteError(''); setPendingDelete(s); }} aria-label={`删除创作：${s.title}`}>删除记录</button>}</div>
          );
        })}
      </div>
      {pendingDelete && <Modal title="删除创作记录" close={() => { if (!deleting) setPendingDelete(null); }}><p>确认删除「{pendingDelete.title}」及其对话？已保存到“我的项目”的方案会保留，未完成任务的预占积分会退回。</p>{deleteError && <p role="alert">{deleteError}</p>}<button className="ais-secondary" disabled={deleting} onClick={() => setPendingDelete(null)}>取消</button><button className="ais-primary" disabled={deleting} onClick={() => { setDeleting(true); void remove(pendingDelete).then(() => setPendingDelete(null)).catch(error => setDeleteError(error instanceof Error ? error.message : '删除失败，请重试')).finally(() => setDeleting(false)); }}>{deleting ? '正在删除…' : '确认删除'}</button></Modal>}
      {!visible.length && (
        <div className="ais-empty">
          <FolderOpen />
          <h2>
            {query
              ? '没有匹配的创作'
              : tab === 'fav'
                ? '还没有收藏的图片'
                : tab === 'saved'
                  ? '还没有保存的方案'
                  : '从一句话开始'}
          </h2>
          <p>{query ? '换个关键词试试。' : '完成一次预览后，即可在结果页收藏或保存。'}</p>
          <button className="ais-secondary" onClick={() => (query ? setQuery('') : nav(base))}>
            {query ? '清除搜索' : '前往创作首页'}
            <ArrowRight size={14} />
          </button>
        </div>
      )}
    </>
  );
}
