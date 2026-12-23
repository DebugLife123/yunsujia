import { useEffect, useState } from 'react';
import type { ConceptDocument, ReportInput } from './document';
import { prepareDocument, slideSvg, exportConceptPdf, exportConceptPpt } from './export';
import './ConceptReport.css';

export default function ConceptReport({ onBack, preparedDocument, ...input }: ReportInput & { onBack: () => void; preparedDocument?: ConceptDocument }) {
  const [state, setState] = useState<{ doc?: ConceptDocument; error?: string }>({});
  const [busy, setBusy] = useState<'ppt' | 'pdf' | null>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const { projectName, floorPlan, planAnnotationUrl, publicAnalysisUrl, rooms, selectedRooms, results, style } = input;
  useEffect(() => {
    if (preparedDocument) return;
    let cancelled = false; setState({});
    prepareDocument({ projectName, floorPlan, planAnnotationUrl, publicAnalysisUrl, rooms, selectedRooms, results, style }).then(doc => { if (!cancelled) setState({ doc }); }).catch(e => { if (!cancelled) setState({ error: e instanceof Error ? e.message : '汇报准备失败' }); });
    return () => { cancelled = true; };
  }, [projectName, floorPlan, planAnnotationUrl, publicAnalysisUrl, rooms, selectedRooms, results, style, retry, preparedDocument]);
  const doc = preparedDocument || state.doc;
  async function download(type: 'ppt' | 'pdf') {
    if (!doc || busy) return;
    setBusy(type); setError('');
    try { await (type === 'ppt' ? exportConceptPpt(doc) : exportConceptPdf(doc)); }
    catch (e) { setError(e instanceof Error ? e.message : '导出失败，请重试。'); }
    finally { setBusy(null); }
  }
  return <section className="concept-report whole-home-report" aria-label="全屋空间概念汇报">
    <header className="concept-toolbar"><button onClick={onBack} disabled={!!busy}>返回工作台</button>
      <strong>{projectName}</strong><span>{doc ? `${doc.slides.length} 页 · ${doc.complete ? '本次范围已完成' : '部分空间汇报'}` : '正在准备汇报'}</span>
      <button disabled={!doc || !!busy} onClick={() => void download('ppt')}>{busy === 'ppt' ? '正在导出…' : '导出 PPT'}</button>
      <button disabled={!doc || !!busy} onClick={() => void download('pdf')}>{busy === 'pdf' ? '正在导出…' : '导出 PDF'}</button>
    </header>
    {state.error ? <div className="concept-notice" role="alert">{state.error}<button onClick={() => setRetry(n => n + 1)}>重新加载素材</button></div> : !doc ? <p className="concept-notice" role="status">正在准备图纸与效果图，不会重新调用生图模型。</p> : <>
      <div className="concept-notice"><h1>{doc.complete ? '全屋空间概念方案' : '部分空间概念方案'}</h1>
      </div>
      <nav className="concept-chapters" aria-label="汇报章节">{doc.slides.map((s, i) => <a key={i} href={`#concept-page-${i + 1}`}>{String(i + 1).padStart(2, '0')} {s.title || '封面'}</a>)}</nav>
      <div className="concept-pages">{doc.slides.map((slide, i) => <article key={i} id={`concept-page-${i + 1}`} aria-label={`第${i + 1}页 ${slide.title || '封面'}`}>
        <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(slideSvg(slide))}`} alt={`${projectName} · ${slide.title || '封面'}。概念示意，非施工依据`} width="1600" height="900" />
      </article>)}</div>
    </>}
    {error && <p className="concept-notice" role="alert">{error}</p>}
  </section>;
}
