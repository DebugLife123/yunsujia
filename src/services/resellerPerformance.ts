import type { ResellerLevel } from './saasRevenue';

export const goals = [
  ['registrations', '新增注册'],
  ['certified', '认证通过'],
  ['payingCompanies', '付费企业'],
] as const;
export type GoalKey = typeof goals[number][0];
export type Target = Record<GoalKey, number | null> & { revision: number };
export type Agent = Record<GoalKey, number> & {
  resellerId: string; name: string; code: string; level: ResellerLevel; status: string;
  earningsCents: number; rechargeCents: number; target: Target;
};

export function completion(actual: number, target: number) {
  return new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(actual / target);
}
