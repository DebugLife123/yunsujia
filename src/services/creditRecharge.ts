import { apiRequest } from './authSession';

export interface CreditSummary {
  account: { userId: string; balance: number; updatedAt: string };
  entries: Array<{ id: string; delta: number; balanceAfter: number; eventType: string; note: string | null; createdAt: string }>;
}

export interface AdminCreditUser { userId: string; email: string; displayName: string; balance: number; updatedAt: string }
export type RechargePaymentChannel = 'WECHAT' | 'ALIPAY';
export const rechargePaymentLabels: Record<RechargePaymentChannel, string> = { WECHAT: '微信支付', ALIPAY: '支付宝' };
export interface RechargeOrder { id: string; userId: string; email: string; credits: number; creditsPerYuan: number; amountCents: number; status: 'PENDING_PAYMENT' | 'PAID' | 'CANCELLED'; paymentReference: string | null; createdAt: string; paidAt: string | null; paymentChannel?: RechargePaymentChannel | null; orderKind?: 'CREDIT_PACK' | 'SUBSCRIPTION'; planId?: string | null; planMonths?: number | null }
export interface TestProduct { enabled: boolean; priceCents: number; credits: number; name: string }
export interface RechargeCheckout { channel: RechargePaymentChannel; qrImage: string | null; paymentUrl: string | null }
export interface PaymentChannelSettings {
  enabled: boolean;
  available: boolean;
  identifiers: Record<string, string>;
  configuredCredentials: Record<string, boolean>;
}
export interface PaymentSettings {
  revision: number;
  callbackBaseUrl: string;
  returnUrl: string;
  credentialStorageReady: boolean;
  wechat: PaymentChannelSettings;
  alipay: PaymentChannelSettings;
}
export type PaymentChannelEdit = Pick<PaymentChannelSettings, 'enabled' | 'identifiers'> & { credentials: Record<string, string> };
export type PaymentSettingsEdit = Pick<PaymentSettings, 'revision' | 'callbackBaseUrl' | 'returnUrl'> & {
  wechat: PaymentChannelEdit;
  alipay: PaymentChannelEdit;
};
export const loadAdminPaymentSettings = () => apiRequest<PaymentSettings>('/api/v1/admin/credits/payment-settings');
export const saveAdminPaymentSettings = (settings: PaymentSettingsEdit) =>
  apiRequest<PaymentSettings>('/api/v1/admin/credits/payment-settings', { method: 'PUT', body: JSON.stringify(settings) });
export const loadRechargePaymentChannels = () => apiRequest<RechargePaymentChannel[]>('/api/v1/credits/payment-channels');
export const startRechargePayment = (id: string, channel: RechargePaymentChannel, mobile: boolean) =>
  apiRequest<RechargeCheckout>(`/api/v1/credits/recharge-orders/${encodeURIComponent(id)}/pay`, {
    method: 'POST', body: JSON.stringify({ channel, mobile }),
  });
export const loadRechargeOrders = () => apiRequest<RechargeOrder[]>('/api/v1/credits/recharge-orders');
export const createRechargeOrder = (credits: number, key: string) => apiRequest<RechargeOrder>('/api/v1/credits/recharge-orders', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ credits }) });
export const loadTestProduct = () => apiRequest<TestProduct>('/api/v1/credits/test-product');
export const createTestRechargeOrder = (key: string) => apiRequest<RechargeOrder>('/api/v1/credits/test-product-orders', { method: 'POST', headers: { 'Idempotency-Key': key } });
export const createSubscriptionOrder = (planId: string, key: string) => apiRequest<RechargeOrder>('/api/v1/credits/subscription-orders', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ planId }) });
export const cancelRechargeOrder = (id: string) => apiRequest<RechargeOrder>(`/api/v1/credits/recharge-orders/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
export const loadAdminRechargeOrders = () => apiRequest<RechargeOrder[]>('/api/v1/admin/credits/recharge-orders');
export const confirmRechargeOrder = (id: string, paymentReference: string) => apiRequest<RechargeOrder>(`/api/v1/admin/credits/recharge-orders/${encodeURIComponent(id)}/confirm`, { method: 'POST', body: JSON.stringify({ paymentReference }) });


export async function loadCredits(): Promise<CreditSummary> {
  const data = await apiRequest<CreditSummary>('/api/v1/credits/me');
  return { ...data, account: { ...data.account, balance: data.account.balance / 100 }, entries: data.entries.map(e => ({ ...e, delta: e.delta / 100, balanceAfter: e.balanceAfter / 100 })) };
}
export const loadRechargeRate = () => apiRequest<{creditsPerYuan: number}>('/api/v1/credits/recharge-rate');
export const loadAdminRechargeRate = () => apiRequest<{creditsPerYuan: number}>('/api/v1/admin/credits/recharge-rate');
export const saveAdminRechargeRate = (creditsPerYuan: number) => apiRequest<{creditsPerYuan: number}>('/api/v1/admin/credits/recharge-rate', { method: 'PUT', body: JSON.stringify({creditsPerYuan}) });
