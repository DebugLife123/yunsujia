import { type ReactNode, useRef, useState } from 'react';
import { ArrowRight, Check, FileImage, Palette, Upload } from 'lucide-react';
import FloorPlanUploadGuide from '../components/FloorPlanUploadGuide';
import './ResidentialBoard.css';
type Style = { id: string; name: string; image?: string };
export type DeskProps = {
  file: File | null;
  preview: string;
  error: string;
  busy: boolean;
  styles: Style[];
  style: Style;
  choose: (file?: File) => void;
  invalid: () => void;
  select: (id: string) => void;
  start: () => void;
};
export default function DesignerUploadDesk(
  p: DeskProps & {
    board?: ReactNode;
    boardTools?: ReactNode;
    sidebar?: ReactNode;
    results?: ReactNode;
    report?: ReactNode;
    onReportProgressTarget?: (node: HTMLDivElement | null) => void;
    scanning?: boolean;
    heading?: string;
    onReset?: () => void;
  },
) {
  const input = useRef<HTMLInputElement>(null),
    picker = useRef<HTMLDialogElement>(null);
  const [drag, setDrag] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<File | null>(null);
  const openUploadGuide = () => {
    if (p.sidebar || p.busy) return;
    setPendingUpload(null);
    setGuideOpen(true);
  };
  const closeUploadGuide = () => {
    setGuideOpen(false);
    setPendingUpload(null);
  };
  const continueUpload = () => {
    if (p.sidebar || p.busy) return;
    const pending = pendingUpload;
    setGuideOpen(false);
    setPendingUpload(null);
    if (pending) p.choose(pending);
    else input.current?.click();
  };
  return (
    <section className="residential-desk dp-upload-desk" aria-label="设计方案工作台">
      <header className="hero">
        <div>
          <div className="greet">
            <img className="pic" src="/reference-design/header/avatar.svg" alt="" />
            <div>
              <b>你好，设计者</b>
              <small>AI 创作 · 全屋设计项目</small>
            </div>
          </div>
          <h1>设计方案工作台</h1>
          <p>从确定的平面布局出发，生成全屋鸟瞰和逐房效果图。</p>
        </div>
        <div className="btns">
          {p.sidebar ? (
            <>
              <span className="pill">{p.heading}</span>
              <button className="btn" disabled={p.busy} onClick={p.onReset}>
                另建方案
              </button>
            </>
          ) : (
            <>
              <button
                className="btn desk-style-entry"
                disabled={p.busy}
                aria-haspopup="dialog"
                onClick={() => picker.current?.showModal()}
              >
                <Palette />
                选择风格 · {p.style.name}
              </button>
            </>
          )}
        </div>
      </header>
      <input
        ref={input}
        type="file"
        aria-label="选择户型图"
        hidden
        accept="image/png,image/jpeg"
        disabled={p.busy}
        onChange={(e) => {
          p.choose(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div className="layout">
        <div className="left">
          <div className="dp-report-progress-slot" ref={p.onReportProgressTarget} />
          <article className="card board">
            <div className="bar">
              <h2>户型设计图板</h2>
              {p.boardTools || <small>{p.scanning ? '识读中' : p.file || p.board ? '原图预览' : '等待图纸'}</small>}
            </div>
            {!p.sidebar && (
              <aside className="desk-upload-advice">
                <p className="desk-advice-label">上传最终平面方案图</p>
                <p className="desk-advice-note">
                  保留墙线、门窗、家具与房间名称；CAD 或 PDF 请先导出为图片。
                </p>
              </aside>
            )}
            <div
              className={'field' + (drag ? ' dp-dragging' : '')}
              onDragOver={(e) => {
                e.preventDefault();
                if (!p.sidebar) setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                if (p.sidebar || p.busy) return;
                const dropped = e.dataTransfer.files[0];
                if (dropped) {
                  setPendingUpload(dropped);
                  setGuideOpen(true);
                }
              }}
            >
              {p.board ||
                (p.preview ? (
                  <>
                    <img
                      className="layer"
                      src={p.preview}
                      alt="本地方案图预览"
                      onError={p.invalid}
                    />
                    <button
                      className="btn dp-replace"
                      disabled={p.busy}
                      onClick={() => input.current?.click()}
                    >
                      更换图纸
                    </button>
                  </>
                ) : (
                  <div className="empty">
                    <img src="/residential-drawing.svg" alt="" />
                    <div>
                      <h2>放入你的户型图</h2>
                      <p>点击上传，或将图纸拖入这里</p>
                      <p>JPG / PNG · 单张不超过 24 MB</p>
                      <button
                        className="btn"
                        disabled={p.busy}
                        onClick={openUploadGuide}
                      >
                        <Upload />
                        选择图纸
                      </button>
                    </div>
                  </div>
                ))}
              {p.scanning && (
                <div className="scanning" role="status" aria-label="正在识别图纸">
                  <div className="scanbeam">
                    <span className="scanlabel">正在识别图纸</span>
                  </div>
                </div>
              )}
            </div>
            {p.file && (
              <p className="dp-file">
                <FileImage size={16} />
                {p.file.name}
              </p>
            )}
            {p.error && (
              <p role="alert" className="dp-upload-error">
                {p.error}
              </p>
            )}
          </article>
          {p.results}
        </div>
        <aside className="card right">
          {p.sidebar || (
            <>
              <div className="paneltitle">
                <h2>方案设置</h2>
                <span className="pill">准备阶段</span>
              </div>
              <p className="reportl">当前风格 · {p.style.name}</p>
              {p.style.image && (
                <img
                  className="dp-style-cover"
                  src={p.style.image}
                  alt={p.style.name + '风格参考'}
                />
              )}
              <button
                className="desk-style-change"
                disabled={p.busy}
                onClick={() => picker.current?.showModal()}
              >
                <Palette size={16} />
                更换风格
              </button>
              <hr />
              <h2>出图流程</h2>
              <ol className="timeline">
                {[
                  '识读原图，确认布局疑点',
                  '生成全屋鸟瞰，确认采用图',
                  '按空间出图，按需圈选修改',
                  '整理全屋汇报，导出 PPT / PDF',
                ].map((step, i) => (
                  <li className={'step ' + (i === 0 ? 'current' : '')} key={step}>
                    <i className="node" />
                    <div>{step}</div>
                  </li>
                ))}
              </ol>
              <small>效果图（含鸟瞰）按交付计费，每张 1 积分。识图和自动返修免费，手动修改预览每次 1 积分。</small>
              <div className="aside-action">
                <button className="btn primary" disabled={!p.file || p.busy} onClick={p.start}>
                  {p.busy ? '正在提交…' : '开始识读图纸'}
                  <ArrowRight />
                </button>
              </div>
            </>
          )}
        </aside>
      </div>
      {p.report}
      <dialog ref={picker} className="desk-picker" aria-label="选择空间风格">
        <div className="row">
          <h2>选择空间风格</h2>
          <button className="desk-link" onClick={() => picker.current?.close()}>
            关闭
          </button>
        </div>
        <div className="styles">
          {p.styles.map((s) => (
            <button
              key={s.id}
              aria-pressed={s.id === p.style.id}
              onClick={() => {
                p.select(s.id);
                picker.current?.close();
              }}
            >
              {s.image ? <img src={s.image} alt="" /> : <Palette />}
              <span>{s.name}</span>
              {s.id === p.style.id && (
                <small className="desk-style-check">
                  <Check size={13} />
                  已选
                </small>
              )}
            </button>
          ))}
        </div>
      </dialog>
      <FloorPlanUploadGuide
        open={guideOpen}
        hasPendingFile={Boolean(pendingUpload)}
        onClose={closeUploadGuide}
        onContinue={continueUpload}
        uploading={p.busy}
        error={p.error}
      />
    </section>
  );
}
