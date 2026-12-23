import ImageReviewAdvice from '../components/ImageReviewAdvice';
import ReportPreparationCard from '../features/conceptReport/ReportPreparationCard';
import type { ReportPreparation } from '../features/conceptReport/preparation';
import { reportAvailability } from '../features/conceptReport/availability';
import type { StructureReview } from '../features/designQuality/structureReview';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DesignStyle } from '../stores/appStore';
import type { IdentifiedRoom, GenerationJob } from '../services/aiClient';
import {
  Upload,
  FileText,
  LoaderCircle,
  RotateCcw,
  Maximize,
  Minimize,
  Map as PlanIcon,
  Layers,
  Columns2,
  ChevronLeft,
  ChevronRight,
  Palette,
  Check,
  ScanLine,
  CircleCheck,
  Info,
  Image as ImageIcon,
} from 'lucide-react';
import './ResidentialBoard.css';
import FloorPlanUploadGuide, { PlanExample } from '../components/FloorPlanUploadGuide';

type Style = { key: DesignStyle; name: string; image: string; materials: string[]; note: string };
type Plate = { name: string; imageUrl: string; review?: StructureReview };
interface BoardProps {
  stage: 1 | 2 | 3;
  recognizing: boolean;
  canImport: boolean;
  uploadSetupRequested: boolean;
  onUploadSetupHandled: () => void;
  busy: boolean;
  submitting: boolean;
  recoverable: boolean;
  reconnect: (() => void) | null;
  projectName: string;
  onProjectName: (name: string) => void;
  onSaveProjectName?: () => Promise<void>;
  nameSaving?: boolean;
  identifiedRooms: IdentifiedRoom[];
  floorPlan: string;
  fileLabel?: string;
  style: Style;
  options: Style[];
  matched: boolean;
  reference?: string;
  rooms: string[];
  results: Plate[];
  progress: GenerationJob | null;
  issue: string;
  recovery: boolean;
  retryRooms?: () => void;
  resume?: () => void;
  archive: ReactNode;
  extras: ReactNode;
  onFile: (file?: File) => Promise<boolean>;
  onStyle: (style: DesignStyle) => void;
  onGenerate: () => void;
  onReport: () => void;
  onReset: () => void;
  onEdit?: (index: number, instruction?: string) => void;
  qualityBusy?: boolean;
  reportPreparation: ReportPreparation;
  onRetryReport: () => void;
  compare: (cover: string) => ReactNode;
}
const coverName = '全屋总览';
function ProgressMark({ complete, label }: { complete: boolean; label: string }) {
  // Results already present on mount are history, not new completions.
  const [settled] = useState(complete);
  return complete ? (
    <span className={'stamp' + (settled ? '' : ' fresh')} aria-label="已完成">
      <Check size={15} />
    </span>
  ) : (
    <small>{label}</small>
  );
}
export default function ResidentialBoard(p: BoardProps) {
  const [uploadGuideOpen, setUploadGuideOpen] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<File | null>(null);
  const [uploadStep, setUploadStep] = useState<'upload' | 'setup'>(p.stage === 1 && p.floorPlan ? 'setup' : 'upload');
  const [uploading, setUploading] = useState(false);
  const { uploadSetupRequested, onUploadSetupHandled } = p;
  // Only a successful user upload requests setup, including a replacement that remounts the board.
  useEffect(() => {
    if (!uploadSetupRequested) return;
    setUploadStep('setup'); setUploadGuideOpen(true);
    onUploadSetupHandled();
  }, [uploadSetupRequested, onUploadSetupHandled]);
  const uploadLock = useRef(false);
  const acceptFile = async (file?: File) => {
    if (!file || !p.canImport || uploadLock.current) return;
    uploadLock.current = true; setUploading(true); setUploadGuideOpen(true);
    try { if (await p.onFile(file)) { setPendingUpload(null); setUploadStep('setup'); } }
    finally { uploadLock.current = false; setUploading(false); }
  };
  const closeUploadGuide = () => { setUploadGuideOpen(false); setPendingUpload(null); };
  const openUploadGuide = () => { setUploadStep('upload'); setPendingUpload(null); setUploadGuideOpen(true); };
  const input = useRef<HTMLInputElement>(null),
    picker = useRef<HTMLDialogElement>(null);
  const [selection, select] = useState<string | null>(null),
    [preferred, setPreferred] = useState<'plan' | 'effect' | 'compare' | null>(null);
  const board = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false),
    [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    const changed = () => setExpanded(document.fullscreenElement === board.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  const quality = reportAvailability(p.results, p.rooms);
  const reportPreparing = p.reportPreparation.status === 'preparing';
  const reportFailed = p.reportPreparation.status === 'error';
  const reportIsReady = p.reportPreparation.status === 'ready';
  const setup = p.stage === 1,
    final = p.stage === 3;
  const images = new Map<string, string>();
  if (!setup && (!final || p.busy)) {
    if (p.progress?.cover) images.set(coverName, p.progress.cover);
    for (const r of p.progress?.rooms || []) if (r.imageUrl) images.set(r.name, r.imageUrl);
  }
  if (!setup) for (const r of p.results) if (r.imageUrl) images.set(r.name, r.imageUrl);
  const names = [...new Set([coverName, ...p.rooms, ...images.keys(), ...(p.progress?.failedRooms || [])])];
  const failed = names.filter((n) => !images.has(n) && (p.progress?.failedRooms?.includes(n) || (final && !p.busy)));
  const total = Math.max(names.length - 1, p.progress?.totalRooms || 0);
  const done = images.size - Number(images.has(coverName));
  const arrived = [...images.keys()];
  const [unseen, setUnseen] = useState<string[]>([]);
  const [known, setKnown] = useState<string[]>(() => arrived);
  const additions = arrived.filter((n) => !known.includes(n));
  if (additions.length) {
    setKnown([...known, ...additions]);
    const first = selection ?? (arrived.includes(coverName) ? coverName : arrived[0]);
    setUnseen([...unseen, ...additions.filter((n) => n !== first)]);
  }
  function viewPlate(n: string) {
    select(n);
    setPreferred(n === coverName && p.floorPlan ? 'compare' : 'effect');
    setUnseen((prev) => prev.filter((item) => item !== n));
  }
  const latest = unseen.at(-1);
  const [quiet, setQuiet] = useState(false);
  const phase = p.progress?.stage;
  const currentRoom =
    !p.reconnect && p.busy
      ? names.find(
          (n) =>
            !images.has(n) &&
            (p.progress?.message.startsWith(`正在生成${n}效果图`) ||
              p.progress?.message.startsWith(`正在复核${n}效果图`)),
        )
      : undefined;
  const watching = p.busy && !p.recognizing && !p.submitting && !p.reconnect;
  useEffect(() => {
    setQuiet(false);
    if (!watching) return;
    const timer = window.setTimeout(() => setQuiet(true), 30_000);
    return () => window.clearTimeout(timer);
  }, [watching, done, phase, images.size]);
  function feedback() {
    if (reportPreparing) return '正在整理汇报方案，你可以继续浏览效果图。';
    if (reportFailed) return '汇报整理暂未完成，请点击「重试整理汇报」。';
    if (p.reconnect) return `暂时无法更新进度，已返回 ${images.size} 张图。`;
    if (p.submitting) return '正在提交图纸…';
    if (p.recovery) return '任务需要处理，请查看任务记录。';
    if (p.recognizing) return '正在识别户型，读取房间与门窗。';
    if (final && !p.busy)
      return failed.length
        ? `${done} 个空间已完成，${failed.join('、')}未生成。`
        : quality.complete ? '本次概念方案已完成，可打开汇报；未选空间未生成独立效果图。' : '出图已结束，可直接查看概念汇报。';
    if (final && p.busy) return '正在重试未完成的空间，已有图纸可以继续查看。';
    if (phase === 'queued') return '任务已进入生成队列。';
    if (phase === 'plan-analysis') return '正在分析户型。';
    if (phase === 'room-review' && currentRoom) return `正在整理${currentRoom}效果图 · 已完成 ${done}/${total} 个空间`;
    if (phase === 'cover-generation') return `自动确定 ${total} 个重点空间，正在生成全屋总览。`;
    if (images.size) return `${latest || arrived.at(-1)}已出图 · 已完成 ${done}/${total} 个空间`;
    return total ? `自动确定 ${total} 个重点空间，正在准备出图。` : '正在读取生成任务。';
  }
  const cover = images.get(coverName);
  const name = selection && images.has(selection) ? selection : cover ? coverName : arrived[0];
  const plates = names.filter(n => images.has(n));
  const plateIndex = name ? plates.indexOf(name) : -1;
  function stepPlate(delta: number) {
    viewPlate(plates[(plateIndex + delta + plates.length) % plates.length]);
  }
  const mode = preferred ?? (!name ? 'plan' : name === coverName && p.floorPlan ? 'compare' : 'effect');
  const photo = p.reference || p.style.image;
  const activePlate = p.results.find((r) => r.name === name);
  const roomIndex = p.results.findIndex((r) => r.name === name) - 1;
  const paused = Boolean(p.reconnect || p.recovery || (!setup && !final && !p.busy));
  const scan = p.recognizing && !paused;
  const complete = final && !p.busy && reportIsReady && !failed.length && quality.complete;
  const identified = !setup && !scan && !p.submitting && (total > 0 || !!cover);
  const imagesDone = final && !p.busy;
  const stages = [
    { title: '识别户型', done: identified, note: identified ? `已识别 ${p.identifiedRooms.length} 个空间` : '读取墙体、门窗与房间分隔' },
    { title: '生成效果图', done: imagesDone && quality.complete, note: `总览${cover ? '已返回' : '待返回'} · ${done} / ${total} 个空间已出图` },
    { title: '整理汇报方案', done: reportIsReady, note: reportFailed ? '整理暂未完成，可直接重试' : reportIsReady ? '分析图与汇报页面已准备完成' : '制作分析图并准备汇报页面' },
    { title: '方案就绪', done: reportIsReady, note: reportIsReady ? '可查看与导出汇报' : '汇报准备完成后开放查看' },
  ];
  const active = reportPreparing ? 2 : paused || setup || !p.busy ? -1 : !identified ? 0 : 1;
  const stateLabel = reportFailed ? '汇报需重试' : reportPreparing ? '整理汇报中' : paused ? '等待处理'
    : reportIsReady ? '汇报已就绪' : final && !p.busy && !quality.canReport ? '暂无效果图' : setup ? '准备设计' : p.submitting ? '提交中' : scan ? '识别中' : '生成中';
  const report = (
    <button className="btn primary" disabled={p.busy || p.qualityBusy || (!reportFailed && !reportIsReady)} onClick={reportFailed ? p.onRetryReport : p.onReport}>
      {reportFailed ? <RotateCcw /> : reportIsReady || (!p.busy && !quality.canReport) ? <FileText /> : <LoaderCircle className="report-spin" />}
      {reportFailed ? '重试整理汇报' : reportIsReady ? '查看汇报方案' : p.busy ? '正在生成效果图…' : !quality.canReport ? '暂无可汇报的效果图' : '正在整理汇报方案…'}
    </button>
  );
  const start = (
    <button className="btn primary" disabled={!p.floorPlan || !p.projectName.trim() || p.busy} onClick={() => { setUploadStep('setup'); setUploadGuideOpen(true); }}>
      {p.recognizing ? '正在识别…' : '生成全屋方案'}
    </button>
  );
  const note = setup
    ? p.floorPlan
      ? '图纸已就绪，确认风格后即可开始。'
      : '请上传墙线、门窗与房间分隔清晰的户型图。'
    : feedback();
  const caption =
    mode === 'compare' ? '全屋对照' : mode === 'plan' ? '原始户型' : name === coverName ? '全屋效果' : '空间效果图';
  function resetView() {
    select(null);
    setPreferred(null);
    setResetKey((v) => v + 1);
  }
  return (
    <section className="residential-desk" aria-label="住宅设计工作台">
      <header className="hero">
        <div>
          <div className="greet">
            <img className="pic" src="/reference-design/header/avatar.svg" alt="" />
            <div>
              <b>你好，设计者</b>
              <small>{p.projectName} · 全屋设计项目</small>
            </div>
          </div>
          <h1>设计工作台</h1>
          <p>上传户型图，生成专属全屋设计方案</p>
        </div>
        <div className="btns">
          <button className="btn" disabled={!p.canImport} onClick={openUploadGuide}>
            <Upload />
            上传户型图
          </button>
          {setup && <button type="button" className="btn desk-style-entry" aria-haspopup="dialog" onClick={() => picker.current?.showModal()}>
            <Palette />选择风格 · {p.style.name}
          </button>}
          {final ? (
            report
          ) : setup ? (
            start
          ) : (
            <button className="btn primary" disabled>
              <LoaderCircle className="report-spin" />
              {p.submitting ? '正在提交图纸…' : p.recognizing ? '正在识别户型…' : '正在生成效果图…'}
            </button>
          )}
        </div>
        <input
          hidden
          ref={input}
          type="file"
          aria-label="选择户型图"
          accept="image/png,image/jpeg,image/webp"
          disabled={!p.canImport}
          onChange={(e) => {
            void acceptFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </header>
      <div className="layout">
        <div className="left">
          <ReportPreparationCard progress={p.reportPreparation} complete={quality.complete} />
          <article className="card board" ref={board}>
            <div className="bar">
              <h2>户型设计图板</h2>
              <div className="tools">
                <small>适应画布</small>
                <button className="iconbtn" aria-label="视图复位" title="视图复位" onClick={resetView}>
                  <RotateCcw />
                </button>
                {document.fullscreenEnabled && (
                  <button
                    className="iconbtn"
                    aria-label={expanded ? '退出全屏' : '放大图板'}
                    title={expanded ? '退出全屏' : '放大图板'}
                    onClick={() =>
                      void (expanded ? document.exitFullscreen() : board.current?.requestFullscreen())?.catch(() => {})
                    }
                  >
                    {expanded ? <Minimize /> : <Maximize />}
                  </button>
                )}
              </div>
            </div>
            {setup && <aside className="desk-upload-advice" aria-label="户型图纸上传建议">
              <p className="desk-advice-label">推荐上传以下任一图纸</p>
              <div className="desk-advice-types">
                <div className="desk-advice-type">
                  <div className="desk-advice-drawing" aria-hidden="true"><PlanExample furnished={false} /></div>
                  <div><h3>原始户型结构图</h3><p>标明房间名称、墙体轮廓和门窗位置。</p></div>
                </div>
                <div className="desk-advice-type">
                  <div className="desk-advice-drawing" aria-hidden="true"><PlanExample furnished /></div>
                  <div><h3>平面家具布置图</h3><p>标明房间名称与家具位置，保留清晰墙体和门窗。</p></div>
                </div>
              </div>
              <p className="desk-advice-note">请上传一张完整的单层户型图，房间名称和墙线清晰可辨；有尺寸标注更佳。</p>
            </aside>}
            <div
              className="field"
              onDragOver={setup ? (e) => e.preventDefault() : undefined}
              onDrop={
                setup
                  ? (e) => {
                      e.preventDefault();
                      if (!p.canImport || !e.dataTransfer.files[0]) return;
                      setUploadStep('upload');
                      setPendingUpload(e.dataTransfer.files[0]);
                      setUploadGuideOpen(true);
                    }
                  : undefined
              }
            >
              {cover && p.floorPlan && (
                <div key={resetKey} hidden={mode !== 'compare'}>
                  {p.compare(cover)}
                </div>
              )}
              {mode !== 'compare' &&
                (mode === 'effect' && name ? (
                  <img
                    className={'layer desk-sheet ' + (name === coverName ? 'cover' : 'room')}
                    src={images.get(name)}
                    alt={name}
                  />
                ) : p.floorPlan ? (
                  <img className="layer" src={p.floorPlan} alt="原始户型平面图" />
                ) : setup ? (
                  <div className="empty">
                    <img src="/residential-drawing.svg" alt="" />
                    <div>
                      <h2>放入你的户型图</h2>
                      <p>点击上传，或将图纸拖入这里</p>
                      <p>JPG、PNG 或 WEBP</p>
                      <button className="btn" onClick={openUploadGuide}>
                        <Upload />
                        上传户型图
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="empty">暂无原始户型图</p>
                ))}
              {scan && (
                <div className="scanning" aria-hidden="true">
                  <div className="scanbeam">
                    <span className="scanlabel">正在识别图纸</span>
                  </div>
                </div>
              )}
              {(p.floorPlan || name) && (
                <>
                  <div className="toolrack" role="group" aria-label="图板视图">
                    <button aria-pressed={mode === 'plan'} disabled={!p.floorPlan} onClick={() => setPreferred('plan')}>
                      <PlanIcon />
                      户型
                    </button>
                    <button
                      aria-pressed={mode === 'effect'}
                      disabled={!name}
                      onClick={() => {
                        select(name);
                        setPreferred('effect');
                      }}
                    >
                      <Layers />
                      效果
                    </button>
                    <button
                      aria-pressed={mode === 'compare'}
                      disabled={!cover || !p.floorPlan}
                      onClick={() => viewPlate(coverName)}
                    >
                      <Columns2 />
                      对照
                    </button>
                  </div>
                  {mode !== 'compare' && <span className="tag">{mode === 'plan' ? '原始户型' : name}</span>}
                </>
              )}
              {plates.length > 1 && <div className="desk-flip" role="group" aria-label="浏览已生成图片">
                <button type="button" aria-label="上一张" title="上一张" onClick={() => stepPlate(-1)}><ChevronLeft /></button>
                <button type="button" aria-label="下一张" title="下一张" onClick={() => stepPlate(1)}><ChevronRight /></button>
              </div>}
              {mode === 'effect' && roomIndex >= 0 && p.onEdit && (
                <button className="btn edit" onClick={() => p.onEdit?.(roomIndex)}>
                  局部编辑
                </button>
              )}
            </div>
            <div className="caption">
              {plateIndex >= 0 && mode !== 'plan' && <span className="desk-plate-count" aria-live="polite">{plateIndex + 1} / {plates.length}</span>}
              <b>{mode === 'effect' ? name : p.projectName}</b> ／ {caption}
              <small className="spacer">{mode === 'compare' ? '拖动中线，对照原图与效果' : '图纸按原比例显示'}</small>
            </div>
            <div className={'statusband ' + (complete ? '' : 'scan')}>
              {complete ? <CircleCheck /> : scan ? <ScanLine /> : <Info />}
              <div role="status">
                {note}
                {quiet && p.recoverable && <p>可稍后从「我的项目」继续查看。</p>}
              </div>
              {p.reconnect ? (
                <button onClick={p.reconnect}>重新连接</button>
              ) : (
                latest && <button onClick={() => viewPlate(latest)}>查看{latest}</button>
              )}
            </div>
          </article>
          {final && mode !== 'plan' && activePlate && <ImageReviewAdvice key={activePlate.name}
            name={activePlate.name} review={activePlate.review}
            onEdit={roomIndex >= 0 && p.onEdit ? prompt => p.onEdit?.(roomIndex, prompt) : undefined} />}
          {final && !quality.canReport && <p className="desk-advice-note">尚无可展示的效果图，请重试生成。</p>}
          <section className="card strip">
            <div className="striphead">
              <h2>方案预览</h2>
              <small>{identified ? `${done} / ${total} 个空间已出图` : scan ? '识别中' : '等待识别'}</small>
            </div>
            <div className="thumbs">
              {!identified && !images.size ? (
                <div className="thumb">
                  <div>{p.floorPlan ? <img src={p.floorPlan} alt="原始图纸缩略图" /> : <PlanIcon />}</div>
                  <span>{p.fileLabel || '原始户型'}</span>
                </div>
              ) : (
                names.map((n) => (
                  <button
                    key={n}
                    className="thumb"
                    aria-pressed={name === n && mode !== 'plan'}
                    disabled={!images.has(n)}
                    aria-label={`${n} · ${images.has(n) ? '已出图' : failed.includes(n) ? '未生成' : '待返回'}`}
                    onClick={() => viewPlate(n)}
                  >
                    <div>
                      {images.has(n) ? <img src={images.get(n)} alt="" /> : <ImageIcon />}
                      {unseen.includes(n) && n !== name && <i>新</i>}
                    </div>
                    <span>
                      {n}
                      {!images.has(n) && (failed.includes(n) ? ' · 未生成' : ' · 待返回')}
                    </span>
                  </button>
                ))
              )}
            </div>
          </section>
        </div>
        <aside className="card right">
          <div className="paneltitle">
            <h2>设计方案信息</h2>
            <small>当前项目</small>
          </div>
          <label className="desk-project-name">项目名称 <span>用于汇报首页</span>
            <input aria-label="项目名称" value={p.projectName} maxLength={60} placeholder="例如：滨江壹号·王先生新居" disabled={p.busy || p.nameSaving} onChange={e => p.onProjectName(e.target.value)} />
          </label>
          {p.onSaveProjectName && <button className="btn" disabled={p.busy || p.nameSaving || !p.projectName.trim()} onClick={() => void p.onSaveProjectName?.()}>保存项目名称</button>}
          <div className="stylecard">
            {photo && <img src={photo} alt={p.matched ? '同款风格参考' : '风格参考'} />}
            <div>
              <b>{p.style.name}</b>
              <p>{p.style.materials.join(' · ') || p.style.note}</p>
            </div>
            {setup && (
              <button className="desk-style-change" aria-haspopup="dialog" onClick={() => picker.current?.showModal()}>
                更换风格 <ChevronRight size={15}/>
              </button>
            )}
          </div>
          <dl className="facts">
            <dt>项目名称</dt>
            <dd>{p.projectName}</dd>
            <dt>设计范围</dt>
            <dd>全屋分析 · 各空间效果展示</dd>
            <dt>户型依据</dt>
            <dd>{p.floorPlan ? '已上传平面图' : '待上传'}</dd>
          </dl>
          {setup && <section className="desk-render-scope">
            <h3>自动生成的方案内容</h3>
            <p>全屋鸟瞰总览，以及每个已识别空间的效果图（玄关除外）。识别后直接生成，无需选择空间。</p>
            <p>厨房、卫生间、阳台、餐厅等均单独出图；玄关保留在全屋总览和平面解析中。</p>
          </section>}

          <hr />
          <div className="paneltitle">
            <h2>生成进度</h2>
            <span className="pill">{stateLabel}</span>
          </div>
          <p className="reportl">
            {identified ? `总览${cover ? '已返回' : '待返回'} · ${done} / ${total} 个空间已出图` : note}
          </p>
          <ol className="timeline">
            {stages.map((s, i) => (
              <li className={'step ' + (s.done ? 'done' : active === i ? 'current' : '')} key={s.title}>
                <i className="node" />
                <div>
                  <b>{s.title}</b>
                  <p>{s.note}</p>
                </div>
                <span className="steptag">
                  <ProgressMark
                    complete={s.done}
                    label={i === 2 && reportFailed ? '需重试' : active === i ? '进行中' : paused ? '已暂停' : failed.length && final ? '未完成' : '待处理'}
                  />
                </span>
              </li>
            ))}
          </ol>
          {identified && (
            <section className="roomlog">
              <div className="row">
                <b>空间记录</b>
                <small>
                  {done} / {total}
                </small>
              </div>
              {names.slice(1).map((n) => (
                <div className="roomrow" key={n}>
                  <Layers size={14} />
                  {n}
                  <span>
                    <ProgressMark
                      complete={images.has(n)}
                      label={
                        failed.includes(n)
                          ? '未生成'
                          : currentRoom === n
                            ? '生成中'
                            : paused
                              ? '已暂停'
                              : '待返回'
                      }
                    />
                  </span>
                </div>
              ))}
            </section>
          )}
          {setup && (
            <>
              <small>户型识别 1 积分，效果图按实际出图 1 积分 / 张。</small>
              <dialog ref={picker} className="desk-picker" aria-label="选择空间风格">
                <div className="row">
                  <h2>选择空间风格</h2>
                  <button className="desk-link" onClick={() => picker.current?.close()}>
                    关闭
                  </button>
                </div>
                <div className="styles">
                  {p.options
                    .filter((s) => s.image)
                    .map((s) => (
                      <button
                        key={s.key}
                        aria-pressed={s.key === p.style.key}
                        onClick={() => {
                          p.onStyle(s.key);
                          picker.current?.close();
                        }}
                      >
                        <img src={s.image} alt="" />
                        <span>{s.name}</span>
                        {s.key === p.style.key && <small className="desk-style-check"><Check size={13}/>已选</small>}
                      </button>
                    ))}
                </div>
              </dialog>
            </>
          )}
          <div className="aside-action">{final ? report : setup ? start : null}</div>
          {p.archive}
          {p.issue && (
            <div role="alert" className="desk-issue">
              {p.issue}
              {/积分不足|INSUFFICIENT/.test(p.issue) && <a href="/subscription"> 去补充积分 →</a>}
            </div>
          )}
          {p.resume && (
            <button className="desk-primary wide" onClick={p.resume}>
              继续生成方案
            </button>
          )}
          {p.retryRooms && (
            <button className="desk-link" onClick={p.retryRooms} disabled={p.busy}>
              {p.busy ? '正在重试…' : failed.length === 1 ? `仅重试${failed[0]}` : '重试未完成空间'}
            </button>
          )}
          {(final || p.recovery) && !p.busy && (
            <div>
              <button className="desk-link" onClick={p.onReset}>
                开始新方案
              </button>
            </div>
          )}
        </aside>
      </div>
      {p.extras}
      <FloorPlanUploadGuide open={uploadGuideOpen} hasPendingFile={Boolean(pendingUpload)} onClose={closeUploadGuide}
        uploading={uploading} error={p.issue}
        setup={uploadStep === 'setup' && p.floorPlan ? { floorPlan: p.floorPlan, projectName: p.projectName, onName: p.onProjectName,
          style: p.style.key, options: p.options, onStyle: p.onStyle,
          onConfirm: () => { if (!uploading && !p.busy) { closeUploadGuide(); p.onGenerate(); } },
          onReplace: () => { setUploadStep('upload'); input.current?.click(); } } : undefined}
        onContinue={() => {
          if (!p.canImport) return;
          if (pendingUpload) void acceptFile(pendingUpload);
          else input.current?.click();
        }} />
    </section>
  );
}
