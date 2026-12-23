import { useEffect, useRef, useId } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import './FloorPlanUploadGuide.css';
import type { DesignStyle } from '../stores/appStore';

export function PlanExample({ furnished }: { furnished: boolean }) {
  return <svg viewBox="0 0 320 180" role="img" aria-label={furnished ? '带床、沙发和餐桌的平面家具布置示意图' : '标出墙体、门洞与窗户的原始户型结构示意图'}>
    <rect x="35" y="15" width="250" height="150" fill="#fff" />
    {furnished && <g fill="#e7edf8" stroke="#8b9bb5" strokeWidth="1.5">
      <rect x="49" y="29" width="56" height="62" rx="3" /><path d="M49 48h56" /><rect x="54" y="34" width="19" height="10" rx="2" /><rect x="79" y="34" width="19" height="10" rx="2" />
      <rect x="195" y="33" width="67" height="25" rx="4" /><path d="M201 33v19h55V33" /><rect x="212" y="69" width="34" height="19" rx="3" />
      <rect x="153" y="124" width="38" height="24" rx="4" /><path d="M160 119v-5h24v5m-24 34v5h24v-5" />
      <path d="M49 125h33v27H49z" /><ellipse cx="116" cy="146" rx="7" ry="10" />
    </g>}
    <g fill="none" stroke="#34455e" strokeWidth="5" strokeLinecap="square">
      <path d="M85 15H35v150h171m34 0h45V15h-55m-45 0h-50" />
      <path d="M139 15v70m0 30v50M35 108h65m27 0h12" />
    </g>
    <g fill="none" stroke="#7893bd" strokeWidth="1.5">
      <path d="M85 13h50v4H85zM185 13h45v4h-45z" />
      <path d="M139 85h30a30 30 0 0 1-30 30M100 108v27a27 27 0 0 0 27-27M240 165v-34a34 34 0 0 0-34 34" />
    </g>
    {!furnished && <g fill="#65758c" fontSize="12" textAnchor="middle"><text x="86" y="66">卧室</text><text x="213" y="97">客餐厅</text><text x="84" y="145">卫生间</text></g>}
  </svg>;
}

export default function FloorPlanUploadGuide({ open, hasPendingFile, onClose, onContinue, setup, uploading, error }: {
  open: boolean;
  hasPendingFile: boolean;
  onClose: () => void;
  onContinue: () => void;
  uploading?: boolean;
  error?: string;
  setup?: { floorPlan: string; projectName: string; onName: (name: string) => void; style: DesignStyle;
    options: { key: DesignStyle; name: string; image: string }[]; onStyle: (style: DesignStyle) => void;
    onConfirm: () => void; onReplace: () => void };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  const nameInput = useRef<HTMLInputElement>(null);
  const isSetup = Boolean(setup);
  useEffect(() => {
    if (open && isSetup) { dialog.current?.scrollTo(0, 0); nameInput.current?.focus({ preventScroll: true }); }
  }, [open, isSetup]);
  return <dialog ref={dialog} className="floorplan-upload-guide" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); if (!uploading) onClose(); }}>
    <div className="fug-content" key={setup ? 'setup' : 'upload'}>
      <button type="button" className="fug-close" aria-label="关闭上传引导" disabled={uploading} onClick={onClose}><X size={20} /></button>
      {setup ? <form onSubmit={event => { event.preventDefault(); if (setup.projectName.trim() && setup.projectName.trim().length <= 60) setup.onConfirm(); }}>
        <p className="fug-eyebrow">图纸已上传 · 02 / 02</p>
        <h2 id={titleId}>为这份新居方案定个基调</h2>
        <p id={descriptionId} className="fug-intro">填写项目名称、选好风格，再开始第一步户型分析。</p>
        <div className="fug-project"><img src={setup.floorPlan} alt="已上传的户型图" />
          <div><label htmlFor={`${titleId}-name`}>项目名称</label><input ref={nameInput} id={`${titleId}-name`} aria-label="本次方案名称" required maxLength={60} placeholder="例如：滨江壹号 · 王先生新居" value={setup.projectName} onChange={e => setup.onName(e.target.value)} />
            <button type="button" className="fug-replace" onClick={setup.onReplace}>更换图纸</button></div></div>
        <fieldset className="fug-style-field"><legend>选择风格模板</legend><div className="fug-styles">
          {setup.options.map(style => <button type="button" key={style.key} aria-pressed={style.key === setup.style} onClick={() => setup.onStyle(style.key)}>
            {style.image && <img src={style.image} alt="" />}<span>{style.name}{style.key === setup.style && <Check size={16} />}</span>
          </button>)}
        </div><p className="fug-style-hint">上下滑动查看更多风格 · 当前：{setup.options.find(style => style.key === setup.style)?.name}</p></fieldset>
        <p className="fug-note">自动生成：鸟瞰总览及每个已识别空间的效果图（玄关除外），无需逐个选择。</p>
        <footer className="fug-footer"><p>确认后才开始分析<span>户型识别 1 积分，效果图 1 积分 / 张</span></p>
          <button className="fug-continue" type="submit" disabled={!setup.projectName.trim() || uploading}>确认并分析户型<ArrowRight size={17} /></button></footer>
      </form> : <>
      <p className="fug-eyebrow">上传前的小建议</p>
      <h2 id={titleId}>从一张清晰的户型图开始</h2>
      <p id={descriptionId} className="fug-intro">推荐先上传以下两类图纸，帮助识别房间、墙体与门窗。</p>
      <div className="fug-examples">
        <article className="fug-example">
          <div className="fug-drawing"><PlanExample furnished={false} /><span>类型示意</span></div>
          <div className="fug-caption"><span className="fug-number">01</span><div><h3>原始户型结构图</h3><p>标明房间名称、墙体轮廓和门窗位置，房间分隔清晰可辨。</p></div></div>
        </article>
        <article className="fug-example">
          <div className="fug-drawing"><PlanExample furnished /><span>类型示意</span></div>
          <div className="fug-caption"><span className="fug-number">02</span><div><h3>平面家具布置图</h3><p>标明房间名称与家具位置，保留清晰的墙体轮廓和门窗。</p></div></div>
        </article>
      </div>
      <div className="fug-tips" aria-label="图纸准备建议">
        <span><Check size={15} />单层住宅</span><span><Check size={15} />一张完整户型</span><span><Check size={15} />墙体门窗清晰</span>
      </div>
      <p className="fug-note">建议避开复杂施工叠图、多户型拼图和模糊照片。CAD / PDF 请先导出为图片。</p>
      <footer className="fug-footer"><p>JPG / PNG / WEBP<span>单张不超过 24 MB</span></p><button type="button" className="fug-continue" disabled={uploading} onClick={onContinue}>{uploading ? '正在读取图纸…' : hasPendingFile ? '使用已拖入的图纸' : '了解了，选择图纸'}<ArrowRight size={17} /></button></footer>
      </>}
      {error && <p className="fug-error" role="alert">{error}</p>}
    </div>
  </dialog>;
}
