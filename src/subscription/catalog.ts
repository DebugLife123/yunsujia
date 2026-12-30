import type { CreditPack, Plan, PlanId } from './types';

export const PLANS: Plan[] = [
  {
    id: 'free',
    name: '免费体验',
    tier: 'FREE',
    tagline: '先体验一套完整方案，再决定是否升级。',
    priceCents: 0,
    period: 'none',
    creditsPerPeriod: 3,
    entitlements: { cad: false, nowatermark: false, hires: false, priority: false, history: false },
    limits: { concurrency: 1, historyDays: 30 },
    highlights: ['注册赠送 3 积分，永久有效', '单张效果图带演示水印', '每日最多 2 次生成', '方案记录保留 30 天'],
  },
  {
    id: 'pro_month',
    name: '专业版 · 月付',
    tier: 'PRO',
    tagline: '适合连续出方案的设计师与家装顾问。',
    priceCents: 39800,
    period: 'month',
    creditsPerPeriod: 398,
    bonusCreditsPerPeriod: 50,
    badge: '最超值',
    entitlements: { cad: true, nowatermark: true, hires: true, priority: true, history: true },
    limits: { concurrency: 3, historyDays: 3650 },
    highlights: ['每月到账 398 积分 + 赠送 50 积分', '去水印 + 2K 高清导出', '解锁 CAD 全屋渲染', '支持 3 个并发生成任务'],
  },
  {
    id: 'wechat_test',
    name: '微信支付验证 · ¥0.01',
    tier: 'TEST',
    tagline: '仅用于演示账号完成微信支付回调和小额入账验证。',
    priceCents: 1,
    period: 'month',
    creditsPerPeriod: 1,
    badge: '验证专用',
    entitlements: { cad: false, nowatermark: false, hires: false, priority: false, history: false },
    limits: { concurrency: 1, historyDays: 30 },
    highlights: ['仅演示账号可见', '微信支付 0.01 元', '验证完成后下架'],
  },
  {
    id: 'pro_year',
    name: '旗舰年卡',
    tier: 'FLAGSHIP',
    tagline: '一次付一年，覆盖长期装修创作需求。',
    priceCents: 398000,
    period: 'year',
    creditsPerPeriod: 3980,
    bonusCreditsPerPeriod: 1000,
    badge: '省 2 个月',
    entitlements: { cad: true, nowatermark: true, hires: true, priority: true, history: true },
    limits: { concurrency: 4, historyDays: 3650 },
    highlights: ['一次性到账 3980 积分 + 赠送 1000 积分', '包含专业版全部权益', '支持 4 个并发生成任务', '优先队列，出图更快'],
  },
];

// 定价阶梯（每积分实际单价）：积分包按需零售 ¥1/积分；月付 398 元 / 448 积分（398+50 赠送）≈ ¥0.89/积分；
// 年卡 3980 元 / 4980 积分（3980+1000 赠送）≈ ¥0.80/积分。
// 消耗参照：一套 3 室全屋方案约 8~9 积分（户型分析 1 + 封面 1 + 每空间 1）。
export const CREDIT_PACKS: CreditPack[] = [
  { id: 'pack_99', name: '99 积分包', credits: 99, bonus: 0, priceCents: 9900, validMonths: 12, note: '99 元得 99 积分，适合按需补充。' },
  { id: 'pack_199', name: '199 积分包', credits: 199, bonus: 0, priceCents: 19900, validMonths: 12, note: '199 元得 199 积分，适合连续创作。' },
];

export function findPlan(id: PlanId): Plan {
  return PLANS.find((plan) => plan.id === id) ?? PLANS[0];
}

export function formatCredits(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function formatPrice(cents: number): string {
  if (cents === 0) return '免费';
  const yuan = cents / 100;
  return `¥${Number.isInteger(yuan) ? yuan : yuan.toFixed(2)}`;
}
