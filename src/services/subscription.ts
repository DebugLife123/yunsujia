import { apiRequest } from './authSession';
import { submitOnce } from './pendingSubmission';

export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'GRACE_PERIOD' | 'EXPIRED' | 'CANCELLED';

export interface CompanySubscription {
  id: string;
  companyId: string;
  planCode: string;
  planName: string;
  monthlyPriceCents: number;
  status: SubscriptionStatus;
  startedAt: string;
  expiresAt: string;
  trialEndsAt: string | null;
  generationQuota: number;
  generationPeriodStart: string;
  storageLimitBytes: number;
  materialLimit: number;
  caseLimit: number;
  materialCount: number;
  caseCount: number;
  generationUsed: number;
  version: number;
  updatedAt: string;
}

export interface SubscriptionPlan {
  code: string;
  name: string;
  trialDays: number;
  generationQuota: number;
  storageLimitBytes: number;
  materialLimit: number;
  caseLimit: number;
  monthlyPriceCents: number;
  active: boolean;
}

export type SubscriptionOrderStatus = 'PENDING' | 'PAID' | 'CANCELLED' | 'ACTIVATED' | 'REJECTED';
export type SubscriptionPaymentChannel = 'WECHAT' | 'ALIPAY';

export interface SubscriptionCheckout {
  channel: SubscriptionPaymentChannel;
  qrImage: string | null;
  paymentUrl: string | null;
  expiresAt: string | null;
}
export interface SubscriptionUpgradeQuote {
  currentPlanCode: string; currentPlanName: string; currentMonthlyPriceCents: number;
  targetPlanCode: string; targetPlanName: string; targetMonthlyPriceCents: number;
  currentExpiresAt: string; remainingDays: number; amountCents: number; eligible: boolean;
}

export interface SubscriptionOrder {
  id: string;
  orderNo: string;
  planCode: string;
  planName: string;
  amountCents: number;
  status: SubscriptionOrderStatus;
  paymentChannel: string;
  createdAt: string;
  paidAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  resellerName?: string | null;
  checkoutExpiresAt?: string | null;
}

export const subscriptionOrderStatusLabels: Record<SubscriptionOrderStatus, string> = {
  PENDING: '待审核',
  PAID: '已支付',
  CANCELLED: '已撤回',
  ACTIVATED: '已开通',
  REJECTED: '未通过',
};

export function subscriptionOrderStatusLabel(order: SubscriptionOrder) {
  if (order.resellerName && order.status === 'ACTIVATED') return '已续费';
  if (order.paymentChannel !== 'MANUAL' && order.status === 'PENDING') return '待确认';
  if (order.paymentChannel !== 'MANUAL' && order.status === 'CANCELLED') return '已取消';
  return subscriptionOrderStatusLabels[order.status];
}

export type ResellerRenewals = {
  currentPlan?: { code: string; name: string; expiresAt: string; eligible: boolean } | null;
  pending?: { orderNo: string; planName: string; createdAt: string } | null;
  orders: SubscriptionOrder[];
};

function resellerRenewalsPath(companyId: string) {
  return '/api/v1/reseller/companies/' + encodeURIComponent(companyId) + '/renewals';
}

export function loadResellerRenewals(companyId: string, signal: AbortSignal): Promise<ResellerRenewals> {
  return apiRequest<ResellerRenewals>(resellerRenewalsPath(companyId), { signal, cache: 'no-store' });
}

export function createResellerRenewal(companyId: string, planCode: string, companyConfirmation: string,
                                      signal: AbortSignal): Promise<SubscriptionOrder> {
  const kind = 'reseller-renewal';
  const request = { planCode, companyConfirmation };
  return submitOnce(kind, { companyId, ...request }, (key) => apiRequest<SubscriptionOrder>(resellerRenewalsPath(companyId), {
    method: 'POST',
    headers: { 'Idempotency-Key': key.slice(kind.length + 1) },
    body: JSON.stringify(request),
    signal,
  }));
}

export function loadCompanySubscription(): Promise<CompanySubscription> {
  return apiRequest<CompanySubscription>('/api/v1/business/subscription');
}

export function loadSubscriptionPlans(): Promise<SubscriptionPlan[]> {
  return apiRequest<SubscriptionPlan[]>('/api/v1/business/subscription/plans');
}

export function loadSubscriptionOrders(): Promise<SubscriptionOrder[]> {
  return apiRequest<SubscriptionOrder[]>('/api/v1/business/subscription/orders');
}

export function createSubscriptionOrder(planCode: string, channel: 'MANUAL' | SubscriptionPaymentChannel = 'MANUAL'): Promise<SubscriptionOrder> {
  const request = { planCode, channel };
  return submitOnce('subscription', request, (key) => apiRequest<SubscriptionOrder>('/api/v1/business/subscription/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(request),
  }));
}

export function loadSubscriptionPaymentChannels(): Promise<SubscriptionPaymentChannel[]> {
  return apiRequest<SubscriptionPaymentChannel[]>('/api/v1/business/subscription/payment-channels');
}

export function loadSubscriptionUpgradeQuote(planCode: string): Promise<SubscriptionUpgradeQuote> {
  return apiRequest<SubscriptionUpgradeQuote>(`/api/v1/business/subscription/upgrade-quote?planCode=${encodeURIComponent(planCode)}`);
}

export function createSubscriptionUpgradeOrder(planCode: string, channel: 'MANUAL' | SubscriptionPaymentChannel = 'MANUAL'): Promise<SubscriptionOrder> {
  const request = { planCode, channel };
  return submitOnce('subscription-upgrade', request, (key) => apiRequest<SubscriptionOrder>('/api/v1/business/subscription/upgrade-orders', {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(request),
  }));
}

export function startSubscriptionPayment(orderId: string, channel: SubscriptionPaymentChannel, mobile: boolean): Promise<SubscriptionCheckout> {
  return apiRequest<SubscriptionCheckout>(`/api/v1/business/subscription/orders/${orderId}/pay`, {
    method: 'POST', body: JSON.stringify({ channel, mobile }),
  });
}

export function checkSubscriptionPayment(orderId: string): Promise<SubscriptionOrder> {
  return apiRequest<SubscriptionOrder>(`/api/v1/business/subscription/orders/${orderId}/check`, { method: 'POST' });
}

export function cancelSubscriptionOrder(orderId: string): Promise<SubscriptionOrder> {
  return apiRequest<SubscriptionOrder>(`/api/v1/business/subscription/orders/${orderId}/cancel`, { method: 'POST' });
}
