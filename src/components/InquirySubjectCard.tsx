import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { apiDownload } from '../services/authSession';
import { formatInquiryMaterialPrice, loadInquirySubject, type InquirySubject } from '../services/inquiries';
import { ProjectInquiryCover, ProjectInquirySummary, projectInquiryBudgetLabel } from '../features/projects/ProjectInquirySummary';
import './InquirySubjectCard.css';

export function SubjectImage({ path, title }: { path?: string; title: string }) {
  const [result, setResult] = useState<{ path: string; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    let active = true;
    let url = '';
    void apiDownload(path).then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setResult({ path, url });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [path, attempt]);
  if (result && result.path === path) return <img src={result.url} alt={title} onError={() => { setResult(null); setFailed(true); }} />;
  return <span className="inquiry-subject-image-placeholder">{!path ? '暂无图片' : failed ? <><span>图片加载失败</span><button type="button" onClick={(event) => { event.stopPropagation(); setFailed(false); setAttempt((value) => value + 1); }}>重试</button></> : '图片加载中…'}</span>;
}

export default function InquirySubjectCard({ inquiryId, title, company = false, eventId, kind = 'MATERIAL' }: { inquiryId: string; title: string; company?: boolean; eventId?: number; kind?: InquirySubject['type'] }) {
  const headingId = useId();
  const [subject, setSubject] = useState<InquirySubject | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [imageIndex, setImageIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadInquirySubject(company, inquiryId, controller.signal, eventId).then((result) => {
      if (controller.signal.aborted) return;
      setSubject(result); setImageIndex(0); setLoading(false);
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : '咨询对象读取失败'); setLoading(false);
    });
    return () => controller.abort();
  }, [company, inquiryId, attempt, eventId]);
  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [open]);
  const refresh = () => { setLoading(true); setError(''); setAttempt((value) => value + 1); };
  const type = subject?.type || kind;
  const project = subject?.projectSnapshot;
  const budgetLink = company ? null : subject?.projectBudgetLink;
  const contentLabel = type === 'PROJECT_INQUIRY' ? '项目方案' : type === 'CASE' ? '案例' : type === 'STYLE_TEMPLATE' ? '风格模板' : '材料';
  const typeLabel = project ? '整装询价' : `${eventId != null ? '企业推荐' : '咨询的'}${contentLabel}`;
  const attributes = subject ? [
    ['品牌', subject.brand], ['规格', subject.specification], ['报价', formatInquiryMaterialPrice(subject)],
    ['地区', subject.region], ['报价有效期', subject.validUntil], ['风格', subject.style],
    ['面积', subject.area == null ? null : `${subject.area} ㎡`],
    ['案例预算', subject.budget == null ? null : `¥${Number(subject.budget).toLocaleString('zh-CN')}`],
  ].filter(([, value]) => value) : [];

  return <section className={`inquiry-subject ${eventId != null ? 'inquiry-material-message' : ''}`} aria-label={eventId != null ? `推荐${contentLabel}` : '咨询对象'}>
    <div className="inquiry-subject-cover">{project
      ? <ProjectInquiryCover url={project.coverImageUrl} title={project.versionName} />
      : <SubjectImage key={subject?.images[0]?.path || 'empty'} path={subject?.images[0]?.path} title={subject?.title || title} />}
    </div>
    <div className="inquiry-subject-copy"><span>{typeLabel}</span><strong>{subject?.title || title}</strong>
      <small>{loading ? '读取中…' : error || (!subject?.available ? subject?.unavailableReason : project ? projectInquiryBudgetLabel(project.budget) : subject.type === 'MATERIAL' ? [subject.specification, formatInquiryMaterialPrice(subject)].filter(Boolean).join(' · ') : [subject.style, subject.area == null ? null : `${subject.area} ㎡`].filter(Boolean).join(' · ') || subject.companyName)}</small>
    </div>
    {error ? <button type="button" className="inquiry-subject-action" onClick={refresh}>重新加载</button> : <button type="button" className="inquiry-subject-action" disabled={loading || !subject?.available} onClick={() => { setOpen(true); refresh(); }}>查看详情</button>}
    {open && createPortal(<dialog ref={dialog} className="inquiry-subject-dialog" aria-labelledby={headingId} onCancel={(event) => { event.preventDefault(); setOpen(false); }}>
      <header><div><span>{typeLabel}</span><h2 id={headingId}>{subject?.title || title}</h2></div><button type="button" aria-label="关闭咨询对象详情" onClick={() => setOpen(false)}>×</button></header>
      <div className="inquiry-subject-detail">
        {loading ? <p role="status">正在读取详情…</p> : error ? <p role="alert">{error}<button type="button" onClick={refresh}>重试</button></p> : project ? <ProjectInquirySummary snapshot={project} /> : subject?.available ? <>
          <div className="inquiry-subject-gallery"><SubjectImage key={subject.images[imageIndex]?.path || 'empty'} path={subject.images[imageIndex]?.path} title={subject.title} /></div>
          {subject.images.length > 1 && <nav className="inquiry-subject-image-nav" aria-label="切换详情图片"><button type="button" disabled={imageIndex === 0} onClick={() => setImageIndex((value) => value - 1)}>上一张</button><span>{imageIndex + 1} / {subject.images.length}</span><button type="button" disabled={imageIndex === subject.images.length - 1} onClick={() => setImageIndex((value) => value + 1)}>下一张</button></nav>}
          <p className="inquiry-subject-company">{subject.companyName}</p>
          <dl>{attributes.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          {subject.description && <p className="inquiry-subject-description">{subject.description}</p>}
        </> : <p>{subject?.unavailableReason}</p>}
      </div>
      <footer>
        {project && budgetLink && !loading && !error && <Link to={`/projects?${new URLSearchParams({
          ...budgetLink, section: 'budget',
        })}`} onClick={() => setOpen(false)}>查看关联预算</Link>}
        <button type="button" onClick={() => setOpen(false)}>返回聊天</button>
      </footer>
    </dialog>, document.body)}
  </section>;
}
