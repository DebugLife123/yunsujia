import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiRequest } from '../services/authSession';
import { completion, goals, type Agent, type Target } from '../services/resellerPerformance';
import './MonthlyPerformance.css';

export function ExcelButton({ agents, month, region = '', admin = false, filtered = false }: {
  agents: Agent[]; month: string; region?: string; admin?: boolean; filtered?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function download() {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const { downloadReport } = await import('../services/resellerWorkbook');
      if (!controller.signal.aborted) await downloadReport(month, agents, admin, region, filtered, controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '导出失败，请重试');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="monthly-download">
    <button type="button" className="reseller-button" onClick={() => void download()} disabled={busy || (!agents.length && (filtered || !!region))}>
      {busy ? '正在生成…' : region ? '导出地区业绩 Excel' : '导出月报 Excel'}
    </button>
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function EditTarget({ agent, month, cancel, saved }: {
  agent: Agent; month: string; cancel: () => void; saved: (target: Target) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(goals.map(([key]) => [key, form.get(key) ? Number(form.get(key)) : null]));
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest<Target>('/api/v1/admin/resellers/' + agent.resellerId + '/targets/' + month, {
        method: 'PUT', body: JSON.stringify({ ...body, revision: agent.target?.revision ?? 0 }),
      });
      saved(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
      setBusy(false);
    }
  }
  return <dialog className="goal-dialog" ref={dialog} aria-labelledby="goal-heading"
    onCancel={(e) => { e.preventDefault(); if (!busy) cancel(); }}>
    <form onSubmit={(e) => void submit(e)}>
      <h2 id="goal-heading">设置月度目标</h2>
      <p>{month} · {agent.name}（{agent.code}）</p>
      {goals.map(([key,label]) => <label key={key}>{label}
        <input type="number" name={key} min="1" max="2147483647" step="1" defaultValue={agent.target?.[key] ?? ''}
          placeholder="不考核" disabled={busy} aria-label={label + '目标'} /> 家
      </label>)}
      <p>留空可取消该项考核。修改仅对所选月份生效。</p>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={cancel}>取消</button>
        <button type="submit" disabled={busy}>{busy ? '保存中…' : '保存目标'}</button></footer>
    </form>
  </dialog>;
}

export function MonthlyPerformance({ month, attempt }: { month: string; attempt: number }) {
  const [result, setResult] = useState<{ attempt: number; month: string; data?: Agent; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Agent>('/api/v1/reseller/monthly-performance?month=' + month, { signal: controller.signal, cache: 'no-store' })
      .then((data) => { if (!controller.signal.aborted) setResult({ attempt, month, data }); })
      .catch((e: unknown) => { if (!controller.signal.aborted) setResult({ attempt, month, error: e instanceof Error ? e.message : '无法读取业绩' }); });
    return () => controller.abort();
  }, [attempt, month]);
  const ready = result?.month === month && result.attempt === attempt ? result : undefined;
  const agent = ready?.data;
  return <section className="reseller-panel goal-panel" aria-label="月度目标">
    <div className="reseller-panel-header">
      <div><h2>月度目标</h2><p>{month} · 按推广来源统计，付费企业当月去重</p></div>
      {agent && <ExcelButton agents={[agent]} month={month} />}
    </div>
    {ready?.error && <p role="alert">{ready.error}</p>}
    {!ready && <p role="status">正在读取目标…</p>}
    {agent && <div className="goal-progress">{goals.map(([key,label]) => {
      const value = agent[key];
      const target = agent.target?.[key];
      return <div key={key}>
        <span>{label}</span>
        <strong>{value} <small>{target ? '/ ' + target : ''} 家</small></strong>
        {target ? <>
          <progress aria-label={label + '完成进度'} max={target} value={Math.min(value, target)} />
          <span>{completion(value, target)} · {value < target ? '还差 ' + (target - value) + ' 家' : '已达标'}</span>
        </> : <span>总部未设置目标</span>}
      </div>;
    })}</div>}
  </section>;
}
