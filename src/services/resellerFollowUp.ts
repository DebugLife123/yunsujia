export const followUpStatusLabels = {
  TO_CONTACT: '待联系',
  CONTACTED: '已联系',
  AWAITING_CONFIRMATION: '待企业确认',
} as const;

export type FollowUpStatus = keyof typeof followUpStatusLabels;
export type FollowUpSummary = { status: FollowUpStatus; nextContactOn: string | null };
export type ContactFilter = 'today' | 'overdue';

export const contactFilterLabels = { today: '今天待联系', overdue: '已逾期' } as const;
export const shanghaiDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Shanghai' });

export function contactDue(nextContactOn: string | null | undefined, today: string): ContactFilter | null {
  if (!nextContactOn || nextContactOn > today) return null;
  return nextContactOn === today ? 'today' : 'overdue';
}
