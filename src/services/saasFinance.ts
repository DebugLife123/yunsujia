import { apiRequest } from './authSession';

export type FinanceTrend = {
  day: string;
  receivedCents: number;
  refundedCents: number;
  netReceivedCents: number;
  provinceCents: number;
  cityCents: number;
  headquartersCents: number;
  unallocatedCents: number;
};

export type FinanceAlert = {
  code: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | string;
  title: string;
  detail: string;
  count: number;
  amountCents: number;
};

export type FinanceOverview = {
  startsOn: string;
  endsOn: string;
  receivedCents: number;
  refundedCents: number;
  netReceivedCents: number;
  subscriptionCents: number;
  personalCents: number;
  companyCents: number;
  provinceCents: number;
  cityCents: number;
  headquartersCents: number;
  unallocatedCents: number;
  unallocatedCount: number;
  settledPayoutCents: number;
  pendingWithdrawalCount: number;
  pendingWithdrawalCents: number;
  openBillCount: number;
  outstandingBillCents: number;
  pendingSubscriptionCount: number;
  pendingOnlineSubscriptionCount: number;
  missingReceiptCount: number;
  trends: FinanceTrend[];
  alerts: FinanceAlert[];
};

export function loadSaasFinanceOverview(from: string, to: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ from, to });
  return apiRequest<FinanceOverview>(`/api/v1/admin/saas/finance-overview?${query}`, {
    signal,
    cache: 'no-store',
  });
}
