import { useState } from 'react';
import { ChevronDown, Clipboard, ScanLine } from 'lucide-react';
import { imageReviewAdvice } from '../features/designQuality/imageReviewAdvice';
import type { StructureReview } from '../features/designQuality/structureReview';
import './ImageReviewAdvice.css';

export default function ImageReviewAdvice({ name, review, onEdit }: { name: string; review?: StructureReview; onEdit?: (prompt: string) => void }) {
  const [copyStatus, setCopyStatus] = useState('');
  const advice = imageReviewAdvice(name, review);
  if (!advice) return null;
  const { prompt } = advice;
  return <details className="desk-image-advice">
    <summary>
      <ScanLine size={18} aria-hidden="true" />
      <span><strong>{name} · 改图建议</strong><small>{advice.hasErrors ? '查看具体结构问题和修改办法' : '查看需要对照的区域'}</small></span>
      <ChevronDown className="desk-advice-chevron" size={18} aria-hidden="true" />
    </summary>
    <div className="desk-advice-body">
      <p>已完成 {advice.inspectionCount} 次检查，尝试 {advice.correctionCount} 次自动纠正。以下意见仅针对当前图片。</p>
      {advice.useFallback && <p>当前图片未取得可定位的结构结论。请对照原始户型{name === '全屋总览' ? '' : '与全屋鸟瞰'}，优先核对可见的门洞、墙体与相邻空间；没有证据时不要改动。</p>}
      {advice.issues.length > 0 && <ul>{advice.issues.map(issue => <li key={issue.key}>
        <strong><span data-kind={issue.status}>{issue.status === 'fail' ? '明确不符' : '无法核验'}</span>{issue.title}</strong>
        <p>{issue.reference && <b>{issue.reference}： </b>}{issue.evidence}</p>
        <p><b>{issue.status === 'fail' ? '怎么改：' : '怎么核对：'}</b>{issue.suggestion}</p>
      </li>)}</ul>}
      {prompt && <div className="desk-advice-prompt">
        <label>修改建议<textarea rows={4} readOnly value={prompt} onFocus={event => event.currentTarget.select()} /></label>
        <div className="desk-advice-actions">
          <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(prompt); setCopyStatus('已复制'); }
            catch { setCopyStatus('未能自动复制，可选中上方提示词手动复制。'); }
          }}><Clipboard size={15} aria-hidden="true" />复制修改建议</button>
          {onEdit && <button type="button" onClick={() => onEdit(prompt)}>按建议改图</button>}
          <span role="status">{copyStatus}</span>
        </div>
      </div>}
    </div>
  </details>;
}
