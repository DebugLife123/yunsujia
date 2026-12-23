import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../services/authSession';
import { getAiStudioSettings } from '../../services/aiStudioAdmin';

type Limits = { dailyLimit: number; concurrentLimit: number };
export default function StudioBillingSettings() {
  const [points, setPoints] = useState('1');
  const [limits, setLimits] = useState<Limits>({ dailyLimit: 20, concurrentLimit: 2 });
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let live = true;
    Promise.all([getAiStudioSettings(), apiRequest<Limits>('/api/v1/admin/ai-studio/limits')])
      .then(([settings, saved]) => { if (live) { setPoints(String(settings.generationCreditCost / 100)); setLimits(saved); setReady(true); } })
      .catch(reason => { if (live) setError(reason instanceof Error ? reason.message : '计费设置读取失败'); });
    return () => { live = false; };
  }, []);
  async function save(event: FormEvent, kind: 'cost' | 'limits') {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (kind === 'cost') {
        const value = Number(points);
        if (!Number.isFinite(value) || value < 0 || value > 1000) throw new Error('请输入 0 至 1000 积分。');
        const saved = await apiRequest<{ generationCreditCost: number }>('/api/v1/admin/ai-studio/credit-cost', { method: 'PUT', body: JSON.stringify({ generationCreditCost: Math.round(value * 100) }) });
        setPoints(String(saved.generationCreditCost / 100)); setNotice('生成价格已保存，对后续提交和重试生效。');
      } else {
        setLimits(await apiRequest<Limits>('/api/v1/admin/ai-studio/limits', { method: 'PUT', body: JSON.stringify(limits) }));
        setNotice('生成次数与并发上限已保存。');
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败'); }
    finally { setBusy(false); }
  }
  return <section className="admin-ai-model" aria-labelledby="studio-billing-title">
    <div className="admin-ai-model-heading"><span>GENERATION SETTINGS</span><h2 id="studio-billing-title">积分与生成限制</h2></div>
    <form className="admin-ai-model-fields" onSubmit={event => void save(event, 'cost')}>
      <label>每次生成积分<input type="number" min="0" max="1000" step="0.01" required value={points} onChange={event => setPoints(event.target.value)} /><small>按每次任务计费（含本次选择的全部图片），0 为免费；失败自动退回。</small></label>
      <div><button className="admin-ai-save" disabled={!ready || busy} type="submit">保存生成价格</button></div>
    </form>
    <form className="admin-ai-model-fields" onSubmit={event => void save(event, 'limits')}>
      <label>每人每日生成次数<input type="number" min="0" max="1000" step="1" required value={limits.dailyLimit} onChange={event => setLimits({ ...limits, dailyLimit: Number(event.target.value) })} /><small>提交和重试均计入次数，0 表示不限制每日次数。</small></label>
      <label>每人同时进行的任务<input type="number" min="1" max="20" step="1" required value={limits.concurrentLimit} onChange={event => setLimits({ ...limits, concurrentLimit: Number(event.target.value) })} /></label>
      <div><button className="admin-ai-save" disabled={!ready || busy} type="submit">保存生成限制</button></div>
    </form>
    {error && <p role="alert" className="admin-error">{error}</p>}
    {notice && <p role="status" className="admin-ai-notice">{notice}</p>}
  </section>;
}
