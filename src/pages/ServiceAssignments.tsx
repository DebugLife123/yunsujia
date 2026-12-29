import { useEffect, useState } from 'react';
import { apiRequest } from '../services/authSession';
import { shanghaiDay } from '../services/resellerFollowUp';
import './SaasOperations.css';

const labels = { CUSTODY: '省代代管', HANDOVER: '待移交', CUSTODY_ENDED: '代管已失效', CONFLICT: '市代合同重叠', REGION: '注册地缺失', SUSPENDED: '代理暂停', MISMATCH: '辖区不符或失效', UNASSIGNED: '未分配', ASSIGNED: '已分配' };
export interface Assignment {
  companyId: string; companyName: string; province: string | null; city: string | null;
  ownerId: string | null; ownerName: string | null; candidateId: string | null; candidateName: string | null;
  promoterName: string | null; promotionCode: string | null;
  provinceId?: string; provinceName?: string; custodyUntil?: string; requested?: boolean;
  revision: number; status: keyof typeof labels;
}
interface Handover {
  revision: number; previousName: string | null; nextName: string | null; reason: string;
  actorId: string; actorName: string | null; changedAt: string;
}
const root = '/api/v1/admin/resellers/';
const group = (row: Assignment) => row.status === 'CUSTODY' ? '省代代管'
  : row.status === 'HANDOVER' || row.status === 'CUSTODY_ENDED' ? '待移交'
  : row.status === 'UNASSIGNED' ? '未分配' : row.status === 'ASSIGNED' ? '已分配' : '归属异常';

function ChangeOwner({ row, refresh, close }: { row: Assignment; refresh: () => Promise<void>; close: () => void }) {
  const [until, setUntil] = useState('');
  const canGrant = !row.ownerId && !row.candidateId && row.provinceId && ['UNASSIGNED','SUSPENDED'].includes(row.status);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<Handover[]>();
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Handover[]>(root + 'companies/' + row.companyId + '/handovers', { signal: controller.signal, cache: 'no-store' })
      .then(setHistory).catch(() => { if (!controller.signal.aborted) setError('交接记录读取失败，请刷新。'); });
    return () => controller.abort();
  }, [row.companyId]);
  async function save(remove: boolean, custody = false) {
    const destination = custody ? row.provinceId : remove ? row.ownerId : row.candidateId;
    if (busy || !destination || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      await apiRequest(root + destination + '/companies/' + row.companyId + (custody ? '/custody' : ''), {
        method: remove ? 'DELETE' : 'PUT', body: JSON.stringify({ revision: row.revision, reason: reason.trim(), until: custody ? until : undefined }),
      });
      await refresh();
      close();
    } catch (err) { setError(err instanceof Error ? err.message : '变更失败，请刷新。'); }
    finally { setBusy(false); }
  }
  const eligible = row.candidateId && row.candidateId !== row.ownerId;
  return <div className="saas-ops-detail">
    <header><strong>{row.companyName} · 服务交接</strong><button disabled={busy} onClick={close}>收起</button></header>
    <p>当前服务方 {row.ownerName || '未分配'} · 注册地可承接市代 {row.candidateName || '暂无唯一有效市代'}</p>
    <p>推广来源 · {row.promotionCode ? row.promoterName + '（' + row.promotionCode + '）' : '未填写推广码'}</p>
    <p>变更立即影响服务权限，历史分成保持不变。</p>
    {row.custodyUntil && <p>代管截至 {row.custodyUntil}{row.requested && ' · 省代已申请移交'}
      {row.ownerId === row.candidateId && ' · 同一代理转为市级服务前请先解除代管'}</p>}
    {canGrant && <p>可授权 {row.provinceName} 临时代管本企业。仅开放资料、跟进与代办续费，无市级分成。市代入驻后需总部确认移交。</p>}
    {(eligible || row.ownerId || canGrant) && <div className="saas-ops-actions">
      <input aria-label="变更原因" placeholder="填写变更原因" maxLength={canGrant ? 250 : 300} value={reason} onChange={(e) => setReason(e.target.value)} />
      {canGrant && <>
        <label>代管截止日 <input type="date" min={shanghaiDay.format()} value={until} onChange={e => setUntil(e.target.value)} /></label>
        <button className="primary" disabled={busy || !reason.trim() || until < shanghaiDay.format()}
          onClick={() => void save(false, true)}>授权省代代管</button>
      </>}
      {eligible && <button className="primary" disabled={busy || !reason.trim()} onClick={() => void save(false)}>
        {row.ownerId ? '确认交接给' : '确认分配给'}{row.candidateName}</button>}
      {row.ownerId && <button disabled={busy || !reason.trim()} onClick={() => void save(true)}>解除归属</button>}
    </div>}
    {error && <p role="alert">{error}</p>}
    <strong>交接记录</strong>
    {history?.map((h) => <p key={h.revision}>{new Date(h.changedAt).toLocaleString('zh-CN')} · {h.actorName || h.actorId} · {h.previousName || '未分配'} → {h.nextName || '未分配'} · {h.reason}</p>)}
    {history?.length === 0 && <p>暂无交接记录</p>}
  </div>;
}

export default function ServiceAssignments({ rows, refresh }: { rows: Assignment[]; refresh: () => Promise<void> }) {
  const target = new URLSearchParams(window.location.search).get('handover');
  const requested = rows.find(row => row.companyId === target && row.requested);
  const [tab, setTab] = useState(requested ? group(requested) : '未分配');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(8);
  const [selected, setSelected] = useState<Assignment | undefined>(requested);
  const filtered = rows.filter((row) => group(row) === tab &&
    [row.companyName, row.city, row.province, row.ownerName, row.candidateName, row.promoterName, row.promotionCode].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="saas-ops" aria-label="企业服务归属">
    <header><h2>企业服务归属</h2>
      <input aria-label="搜索企业或代理" placeholder="企业、地区、代理或推广码" value={search}
        onChange={(e) => { setSearch(e.target.value); setSelected(undefined); setLimit(8); }} /></header>
    <p>企业注册时自动匹配注册城市唯一有效的市代。暂无市代时由总部管理，可按企业限期授权省代。市代入驻、代管失效或省代申请后，请查看待移交。</p>
    <div className="saas-ops-actions">{['未分配', '省代代管', '待移交', '归属异常', '已分配'].map((name) =>
      <button key={name} aria-pressed={tab === name} onClick={() => { setTab(name); setSelected(undefined); setLimit(8); }}>
        {name} {rows.filter((row) => group(row) === name).length}</button>)}</div>
    {selected && <ChangeOwner key={selected.companyId} row={selected} refresh={refresh} close={() => setSelected(undefined)} />}
    {!filtered.length && <p>没有符合条件的企业。</p>}
    {filtered.slice(0, limit).map((row) => <div className="saas-ops-row" key={row.companyId}>
      <div><strong>{row.companyName}</strong><small>{row.province} {row.city || '请核对注册地'}</small>
        {row.promotionCode && <small>推广 · {row.promoterName}（{row.promotionCode}）</small>}</div>
      <div>{labels[row.status]}{row.requested && <small>省代已申请移交</small>}{row.custodyUntil && <small>截至 {row.custodyUntil}</small>}<small>当前 · {row.ownerName || '未分配'}</small></div>
      <div>可承接市代<small>{row.candidateName || '暂无唯一有效市代'}</small></div>
      <button onClick={() => setSelected(row)}>归属与交接</button>
    </div>)}
    {filtered.length > limit && <button onClick={() => setLimit(limit + 8)}>查看更多企业</button>}
  </section>;
}
