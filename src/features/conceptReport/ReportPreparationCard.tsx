import { useEffect, useRef, useState } from 'react';
import { Check, FileText, LoaderCircle, AlertCircle } from 'lucide-react';
import type { ReportPreparation } from './preparation';
import './ReportPreparationCard.css';

const labels = { waiting: '等待中', running: '进行中', done: '已完成', error: '需重试', skipped: '无需生成' };
export default function ReportPreparationCard({ progress, complete }: { progress: ReportPreparation; complete: boolean }) {
  const signature = `${progress.status}:${progress.steps.map(step => step.status).join(':')}`;
  const [waiting, setWaiting] = useState({ signature, slow: false });
  if (waiting.signature !== signature) setWaiting({ signature, slow: false });
  const [notify, setNotify] = useState(false);
  const previous = useRef(progress.status);
  useEffect(() => {
    const newlyReady = previous.current !== 'ready' && progress.status === 'ready';
    previous.current = progress.status;
    if (!newlyReady) return;
    setNotify(true);
    const timer = window.setTimeout(() => setNotify(false), 6000);
    return () => window.clearTimeout(timer);
  }, [progress.status]);
  useEffect(() => {
    if (progress.status !== 'preparing') return;
    const timer = window.setTimeout(() => setWaiting({ signature, slow: true }), 30000);
    return () => window.clearTimeout(timer);
  }, [progress.status, signature]);
  if (progress.status === 'idle') return null;
  const ready = progress.status === 'ready', failed = progress.status === 'error';
  return <section className={`report-preparation ${progress.status}`} aria-label="汇报准备进度">
    {notify && progress.status === 'ready' && <div className="report-ready-toast" role="status"><Check size={18} /><span>汇报准备完成，可以查看了</span><button type="button" aria-label="关闭汇报就绪提醒" onClick={() => setNotify(false)}>关闭</button></div>}
    <div className="report-preparation-heading" role="status" aria-live="polite" aria-atomic="true">
      <span className="report-preparation-icon" aria-hidden="true">{ready ? <Check /> : failed ? <AlertCircle /> : <FileText />}</span>
      <div><span className="report-preparation-kicker">{ready ? '04 / 方案就绪' : '03 / 整理汇报方案'}</span>
        <h2>{ready ? '汇报方案已就绪' : failed ? '汇报整理暂未完成' : complete ? '效果图已生成，正在整理汇报方案' : '效果图已返回，正在整理汇报方案'}</h2>
        <p>{ready ? '点击「查看汇报方案」即可浏览与导出，也可以继续查看效果图。' : failed ? '已有的效果图会保留。点击「重试整理汇报」，无需重新生成效果图。' : '正在准备分析图与汇报页面，完成后即可查看完整汇报。你可以先浏览效果图。'}</p>
      </div>
    </div>
    <ol className="report-preparation-steps">{progress.steps.map(step => <li key={step.id} data-state={step.status}>
      <span aria-hidden="true">{step.status === 'done' ? <Check /> : step.status === 'running' ? <LoaderCircle className="report-spin" /> : step.status === 'error' ? <AlertCircle /> : <span className="report-step-dot" />}</span>
      <div><strong>{step.label}</strong><small>{labels[step.status]}</small></div>
    </li>)}</ol>
    {failed && <p className="report-preparation-error" role="alert">{progress.error}</p>}
    {waiting.slow && waiting.signature === signature && <p className="report-preparation-wait" role="status">汇报仍在处理中，暂时没有新的结果；无需重复提交，可继续浏览效果图。</p>}
  </section>;
}
