import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiRequest } from '../services/authSession';
import { shanghaiDay } from '../services/resellerFollowUp';
import { formatSaasAmount as amount, latestSaasSettlementMonth, parseSaasAmount, saasSettlementStatus, type SaasSettlementStatus } from '../services/saasRevenue';

import SettlementReceiptAction from './SettlementReceiptAction';
import SettlementDisputes from './SettlementDisputes';
import type { SettlementDispute } from '../services/saasRevenue';

interface Account {
  accountHolder: string; bankName: string; accountLastFour: string; contractReference: string;
}
interface Bill {
  revision: number; status: SaasSettlementStatus; accruedCents: number; payableCents: number; paidCents: number;
  approvedOn: string | null; account: Account;
  payments: { amountCents: number; paidOn: string; reference: string; bankReceiptReference: string; receiptFileName?: string | null }[];
}
interface Change {
  id: string; month: string; kind: 'ACCOUNT' | 'PAYMENT'; reason: string; requestedAt: string;
  previousAccount: Account | null; proposedAccount: Account | null; reference: string | null;
  previousCents: number | null; proposedCents: number | null; revision: number | null;
  decision: 'ACCEPTED' | 'REJECTED' | null; reply: string | null; decidedAt: string | null; requestedBy: string;
}
interface Workspace {
  disputes: SettlementDispute[]; canResolveDispute: boolean;
  changes: Change[]; canDecideChange: boolean; canCorrectPayment: boolean;
  opensOn: string; startsOn: string; endsOn: string; plannedPayOn: string | null;
  accruedCents: number; availableCents: number; blocker: string | null; account: Account | null; bill: Bill | null;
  canGenerate: boolean; canRefresh: boolean; canFinanceReview: boolean; canManagerReview: boolean;
  canRecordPayment: boolean; canVoid: boolean; canEditAccount: boolean;
}
interface PaymentHistory {
  payments: { amountCents: number; paidOn: string; reference: string }[];
}

export default function AdminResellerSettlements({ resellerId, fixedMonth, initialMonth, onChange }: {
  resellerId: string; fixedMonth?: string; initialMonth?: string; onChange?: () => void;
}) {
  const today = shanghaiDay.format();
  const [month, setMonth] = useState(() => fixedMonth ?? initialMonth ?? latestSaasSettlementMonth(today));
  const [workspace, setWorkspace] = useState<Workspace>();
  const [history, setHistory] = useState<PaymentHistory>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const base = `/api/v1/admin/resellers/${resellerId}`;
  const endpoint = `${base}/settlement-bills/${month}`;

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Workspace>(endpoint, { signal: controller.signal, cache: 'no-store' }).then((data) => {
      if (!controller.signal.aborted) setWorkspace(data);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setLoadError(reason instanceof Error ? reason.message : '月结账单加载失败。');
    });
    return () => controller.abort();
  }, [endpoint, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<PaymentHistory>(`${base}/settlements?month=${month}`, { signal: controller.signal, cache: 'no-store' }).then((data) => {
      if (!controller.signal.aborted) setHistory(data);
    }).catch(() => {
      if (!controller.signal.aborted) setHistory(undefined);
    });
    return () => controller.abort();
  }, [base, month, workspace?.bill?.paidCents]);

  async function save(path: string, success: string, body?: object, method = 'POST') {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setWorkspace(await apiRequest<Workspace>(endpoint + path, { method, body: body && JSON.stringify(body) }));
      setNotice(success);
      onChange?.();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败。');
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = { accountHolder: data.get('accountHolder'), bankName: data.get('bankName'),
      accountLastFour: data.get('accountLastFour'), contractReference: data.get('contractReference') };
    const reason = String(data.get('reason') ?? '').trim();
    if (account && !reason) { setError('请说明收款账户变更原因。'); return; }
    if (account) { void save('/account/changes', '账户变更已提交，等待经理审批。', { account: fields, reason }); return; }
    void save('/account', '签约收款账户已保存。', fields, 'PUT');
  }

  function decideChange(event: FormEvent<HTMLFormElement>, change: Change) {
    event.preventDefault();
    const reply = String(new FormData(event.currentTarget).get('reply')).trim();
    const decision = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
    if (!decision || !reply) { setError('请填写复核意见并明确选择处理结果。'); return; }
    const action = decision === 'ACCEPTED' ? '通过' : '退回';
    const target = change.kind === 'ACCOUNT' ? '收款账户变更' : '汇款更正至 ' + amount(change.proposedCents ?? 0);
    if (window.confirm('确认' + action + target + '？')) {
      void save('/changes/decision', '变更申请已处理。', { id: change.id, decision, reply });
    }
  }

  function correctPayment(event: FormEvent<HTMLFormElement>, payment: Bill['payments'][number], bill: Bill) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const proposedCents = parseSaasAmount(String(fields.get('amount')).trim());
    const reason = String(fields.get('reason')).trim();
    if (proposedCents == null || proposedCents === payment.amountCents || !reason) {
      setError('请输入与原登记不同的有效正数金额，并填写原因。');
      return;
    }
    void save('/payment-corrections', '汇款更正已提交，等待经理复核。', {
      revision: bill.revision, reference: payment.reference, previousCents: payment.amountCents, proposedCents, reason,
    });
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>, bill: Bill) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const amountCents = parseSaasAmount(String(fields.get('amount')).trim());
    if (amountCents === null) {
      setError('请输入有效的打款金额，最多保留两位小数。');
      return;
    }
    if (await save('/payments', '银行回单已登记，账单金额已核销。', {
      revision: bill.revision, amountCents, paidOn: fields.get('paidOn'),
      reference: fields.get('reference'), bankReceiptReference: fields.get('bankReceiptReference'),
      confirmReducedBalance: fields.has('confirmReducedBalance'),
    })) form.reset();
  }

  function changeMonth(value: string) {
    if (!value) return;
    setWorkspace(undefined);
    setHistory(undefined);
    setNotice('');
    setError('');
    setLoadError('');
    setMonth(value);
  }

  const bill = workspace?.bill;
  const account = workspace?.account;
  const remaining = bill ? bill.payableCents - bill.paidCents : 0;
  const historic = history?.payments.filter((payment) => !bill?.payments.some((record) => record.reference === payment.reference));
  return <section className="admin-reseller-territory admin-reseller-settlements">
    <h3>月结账单</h3>
    <label className="admin-reseller-settlement-month">结算月份
      <input type="month" min="2000-01" max={today.slice(0, 7)} value={month} disabled={busy || !!fixedMonth}
        onChange={(event) => changeMonth(event.target.value)} />
    </label>
    {loadError && <><p role="alert">{loadError}</p>
      <button type="button" onClick={() => { setLoadError(''); setAttempt((value) => value + 1); }}>重新加载</button></>}
    {!workspace && !loadError && <p role="status">正在读取月结账单…</p>}
    {workspace && <>
      <p>{workspace.startsOn} 至 {workspace.endsOn}（北京时间） · {workspace.opensOn} 起复核</p>
      <p>{workspace.plannedPayOn ? `计划打款日 ${workspace.plannedPayOn}` : '计划打款日由财务安排'}</p>
      <p>本期分益 {amount(workspace.accruedCents)} · 当前可付 {amount(workspace.availableCents)}</p>
      <h4>签约收款账户</h4>
      <p>{account ? `${account.accountHolder} · ${account.bankName} · 尾号 ${account.accountLastFour} · 合同 ${account.contractReference}` : '尚未登记。'}</p>
      {workspace.canEditAccount && <details>
        <summary>{account ? '修改签约收款账户' : '登记签约收款账户'}</summary>
        <form key={JSON.stringify(account)} className="admin-reseller-form" onSubmit={saveAccount}>
          <label>收款户名<input name="accountHolder" maxLength={120} defaultValue={account?.accountHolder} required disabled={busy} /></label>
          <label>开户行<input name="bankName" maxLength={120} defaultValue={account?.bankName} required disabled={busy} /></label>
          <label>银行账号尾号<input name="accountLastFour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
            defaultValue={account?.accountLastFour} required disabled={busy} /></label>
          <label>签约资料编号<input name="contractReference" maxLength={120} defaultValue={account?.contractReference} required disabled={busy} /></label>
          {account && <label>变更原因<input name="reason" maxLength={500} required disabled={busy} /></label>}
          <button type="submit" disabled={busy}>{account ? '提交账户变更审批' : '保存签约账户'}</button>
        </form>
      </details>}
      {workspace.changes?.length > 0 && <section className="settlement-changes">
        <h4>账户变更与汇款更正 · 最近记录</h4>
        {workspace.changes.map(change => <details key={change.id} open={!change.decision}>
          <summary>{change.month} · {change.kind === 'ACCOUNT' ? '收款账户变更' : '汇款金额更正'} · {
            change.decision === 'ACCEPTED' ? '已通过' : change.decision === 'REJECTED' ? '已退回' : '待经理复核'}</summary>
          {change.kind === 'ACCOUNT' ? <>
            {[change.previousAccount, change.proposedAccount].map((item,i) => item && <p key={i}>
              {i ? '新账户' : '原账户'}　{item.accountHolder} · {item.bankName} · 尾号 {item.accountLastFour} · 合同 {item.contractReference}
            </p>)}
            {!change.decision && <p>请对照线下签约资料核验。通过后，未付账单将重新进入财务复核。</p>}
          </> : <p>流水 {change.reference} · {amount(change.previousCents ?? 0)} → {amount(change.proposedCents ?? 0)}
            {!change.decision && '。通过后将同步调整已汇金额与代理余额，不会发起转账。'}</p>}
          <p>{new Date(change.requestedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · {change.reason}</p>
          {change.decidedAt && <p>处理时间 · {new Date(change.decidedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</p>}
          {change.reply && <p>处理意见 · {change.reply}</p>}
          {!change.decision && workspace.canDecideChange && <form className="admin-reseller-form"
            onSubmit={event => decideChange(event, change)}>
            <label>复核意见<input name="reply" maxLength={500} required disabled={busy} /></label>
            <button type="submit" value="REJECTED" disabled={busy}>退回申请</button>
            <button type="submit" value="ACCEPTED" disabled={busy}>通过审批</button>
          </form>}
        </details>)}
      </section>}
      {workspace.blocker && <p role="status">{workspace.blocker}</p>}
      <button type="button" disabled={busy} onClick={() => {
        setLoadError('');
        setAttempt((value) => value + 1);
      }}>刷新账单状态</button>
      {workspace.canGenerate && <button type="button" disabled={busy} onClick={() => void save('', '月结账单已生成。')}>生成月结账单</button>}
      {bill && <div className="admin-reseller-settlement-bill">
        <h4>{saasSettlementStatus[bill.status]} · 第 {bill.revision} 版</h4>
        <p>账单应付 {amount(bill.payableCents)} · 已核销 {amount(bill.paidCents)} · 待核销 {amount(bill.payableCents - bill.paidCents)}</p>
        <p>账单收款账户 {bill.account.accountHolder} · {bill.account.bankName} · 尾号 {bill.account.accountLastFour} · 合同 {bill.account.contractReference}</p>
        <SettlementDisputes items={workspace.disputes} />
        {workspace.canResolveDispute && <form className="saas-dispute-form" onSubmit={(event) => {
          event.preventDefault();
          const decision = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
          if (!decision || !window.confirm(decision === 'ACCEPTED' ? '确认已核对并接受异议？' : '确认驳回异议并恢复原账单流程？')) return;
          void save('/disputes/resolve', '处理结果已反馈代理。', {
            revision: bill.revision, id: workspace.disputes[0].id, decision,
            reply: new FormData(event.currentTarget).get('reply'),
          });
        }}>
          <label>总部处理意见<textarea name="reply" maxLength={500} required /></label>
          <p>{bill.paidCents ? '已分笔汇款，请先线下核清差异。处理后保留原账单和回单，恢复剩余汇款。' : '接受后将重新计算账单并启动双人审核。驳回后恢复原流程。'}</p>
          <div className="admin-reseller-settlement-actions">
            <button disabled={busy} type="submit" value="ACCEPTED">接受异议</button>
            <button disabled={busy} type="submit" value="REJECTED">驳回异议</button>
          </div>
        </form>}
        <div className="admin-reseller-settlement-actions">
          {workspace.canFinanceReview && <button type="button" disabled={busy}
            onClick={() => void save('/finance-review', '财务复核通过。', { revision: bill.revision })}>财务复核通过</button>}
          {workspace.canManagerReview && <button type="button" disabled={busy}
            onClick={() => void save('/manager-review', '总经理已确认，可安排打款。', { revision: bill.revision })}>总经理确认</button>}
          {workspace.canRefresh && <button type="button" disabled={busy}
            onClick={() => {
              if (bill.approvedOn && !window.confirm('请确认银行尚未执行这张账单的任何转账，再更新并重新复核。')) return;
              void save('/refresh', '账单已更新，请重新复核。', { revision: bill.revision });
            }}>更新并重新复核</button>}
          {workspace.canVoid && <button type="button" disabled={busy} onClick={() => {
            if (window.confirm('请确认银行尚未执行这张账单的任何转账。作废后将同时退回关联的提现申请。确认作废？')) void save('/void', '账单已作废。', { revision: bill.revision });
          }}>作废账单</button>}
        </div>
        {bill.payments.length > 0 && <ul>{bill.payments.map((payment) => <li key={payment.reference}>
          {payment.paidOn} · {amount(payment.amountCents)} · 流水 {payment.reference} · 回单 {payment.bankReceiptReference}
          <SettlementReceiptAction resellerId={resellerId} month={month} reference={payment.reference}
            fileName={payment.receiptFileName} onDone={() => { setAttempt(n => n+1); onChange?.(); }} />
          {workspace.canCorrectPayment && <details>
            <summary>申请更正金额</summary>
            <form className="admin-reseller-form" onSubmit={event => correctPayment(event,payment,bill)}>
              <p>原登记 {amount(payment.amountCents)}。请按银行回单填写这笔汇款的实际总额，不填差额。</p>
              <label>实际汇款金额（元）<input name="amount" inputMode="decimal" required disabled={busy} /></label>
              <label>更正原因<input name="reason" maxLength={500} required disabled={busy} /></label>
              <button type="submit" disabled={busy}>提交经理复核</button>
            </form>
          </details>}
        </li>)}</ul>}
        {workspace.canRecordPayment && <form className="admin-reseller-form" onSubmit={(event) => void recordPayment(event, bill)}>
          <p>财务完成线下打款后，按银行回单登记。完整账号请以签约资料为准。</p>
          <label>打款金额（元）<input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01"
            max={Math.min(9999999999.99, remaining / 100)} required disabled={busy} /></label>
          <label>打款日期<input name="paidOn" type="date" min={bill.approvedOn ?? workspace.opensOn} max={today} defaultValue={today} required disabled={busy} /></label>
          {workspace.availableCents < remaining && <label className="admin-reseller-settlement-confirmation">
            <input type="checkbox" name="confirmReducedBalance" disabled={busy} />
            可付余额已下降，我确认银行已经完成这笔打款
          </label>}
          <label>银行流水号<input name="reference" maxLength={120} required disabled={busy} /></label>
          <label>银行回单编号<input name="bankReceiptReference" maxLength={120} required disabled={busy} /></label>
          <button type="submit" disabled={busy}>登记回单并核销</button>
        </form>}
      </div>}
      {(historic?.length ?? 0) > 0 && <details><summary>历史线下付款记录</summary>
        <ul>{historic?.map((payment) => <li key={payment.reference}>{payment.paidOn} · {amount(payment.amountCents)} · {payment.reference}</li>)}</ul>
      </details>}
    </>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
