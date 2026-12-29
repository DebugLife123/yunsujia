import { apiRequest } from './authSession';

export type SettlementDispute = {
  id: string; revision: number; reason: string; evidenceNote: string | null; submittedAt: string;
  decision: 'ACCEPTED' | 'REJECTED' | null; reply: string | null; resolvedAt: string | null;
};

export type RevenuePolicyInput = {
  provinceOnlyRate: number;
  provinceWithCityRate: number;
  cityRate: number;
  decisionStatus: 'PENDING_CONFIRMATION' | 'CONFIRMED';
  decisionNote: string;
};

export type RevenuePolicy = RevenuePolicyInput & {
  id: string;
  version: number;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
  activatedAt: string | null;
};

export type RevenuePolicyWorkspace = {
  active: RevenuePolicy | null;
  draft: RevenuePolicy | null;
  history: RevenuePolicy[];
};

const policyEndpoint = '/api/v1/admin/saas/revenue-policy';

export function loadRevenuePolicyWorkspace(signal?: AbortSignal) {
  return apiRequest<RevenuePolicyWorkspace>(policyEndpoint, { signal });
}

export function saveRevenuePolicy(input: RevenuePolicyInput, draft: RevenuePolicy | null) {
  return apiRequest<RevenuePolicy>(draft ? `${policyEndpoint}/draft/${draft.id}` : `${policyEndpoint}/draft`, {
    method: draft ? 'PUT' : 'POST',
    body: JSON.stringify({ ...input, expectedUpdatedAt: draft?.updatedAt }),
  });
}

export function publishRevenuePolicy(draft: RevenuePolicy) {
  return apiRequest<RevenuePolicy>(`${policyEndpoint}/draft/${draft.id}/publish`, {
    method: 'POST',
    body: JSON.stringify({ expectedUpdatedAt: draft.updatedAt }),
  });
}

const currencyFormat = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });

export function formatSaasAmount(cents: number) {
  return currencyFormat.format(cents / 100);
}

export function parseSaasAmount(raw: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return amount > 0 ? amount : null;
}

export const saasSettlementStatus = {
  FINANCE_REVIEW: '待财务复核',
  MANAGER_REVIEW: '待总经理确认',
  APPROVED: '已确认，待打款',
  PARTIALLY_PAID: '部分已核销',
  PAID: '已结清',
  VOID: '已作废',
} as const;

export type SaasSettlementStatus = keyof typeof saasSettlementStatus;

export const resellerLevelLabels = {
  PROVINCE: '省级代理',
  PROVINCE_WITH_CITY: '省级代理 · 保留市级权益',
  CITY: '市级代理',
  PENDING: '辖区待生效',
  UNASSIGNED: '待设置级别',
} as const;

export type ResellerLevel = keyof typeof resellerLevelLabels;
export type TerritoryLevel = 'PROVINCE' | 'CITY';

export function latestSaasSettlementMonth(today: string) {
  if (today.slice(8) >= '26') return today.slice(0, 7);
  const previous = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  previous.setUTCDate(0);
  return previous.toISOString().slice(0, 7);
}

export type Withdrawal = {
  id: string; month: string; amountCents: number; paidCents: number;
  status: SaasSettlementStatus | 'PENDING' | 'REJECTED' | 'DISPUTED'; requestedAt: string; rejectionReason: string | null;
};

export const withdrawalStatus = {
  ...saasSettlementStatus, DISPUTED: '异议处理中，暂停汇款', PENDING: '已通知总部', REJECTED: '已退回', PAID: '已汇款', PARTIALLY_PAID: '部分已汇款',
};

export const incomeSources = { ALL: '全部来源', PLAN: '套餐分成', PERSONAL: '个人充值', COMPANY: '企业充值' };
export type IncomeSource = keyof typeof incomeSources;
export type RevenueEntry = {
  orderNo: string; entryOn: string; kind: 'RECEIPT' | 'REFUND'; province: string; city: string;
  amountCents: number; provinceRate: number; cityRate: number; shareCents: number;
  source: Exclude<IncomeSource, 'ALL'>; policyVersion: number; settlementMonth: string;
  billStatus: SaasSettlementStatus | null; disputed: boolean;
};

export function billProgress(entry: RevenueEntry) {
  if (entry.kind === 'REFUND') return '总部处理';
  if (entry.disputed) return '异议处理中';
  return entry.billStatus ? saasSettlementStatus[entry.billStatus] : '待出账';
}

export function remainingWithdrawal(item: Withdrawal) {
  return item.status === 'REJECTED' ? 0 : Math.max(0, item.amountCents - item.paidCents);
}
