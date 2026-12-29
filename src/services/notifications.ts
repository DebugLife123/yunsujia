import { apiRequest } from './authSession';

export type NotificationType = 'CERTIFICATION' | 'CERTIFICATION_PAYMENT' | 'QUOTE_EXPIRING' | 'INQUIRY' | 'ADMIN_REVIEW' | 'ADMIN_PAYMENT' | 'ADMIN_SUBSCRIPTION' | 'MATERIAL_REVIEW' | 'SUBSCRIPTION_EXPIRING' | 'SUBSCRIPTION_EXPIRED' | 'SUBSCRIPTION_QUOTA';

export interface AppNotification {
  key: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  createdAt: string | null;
  read: boolean;
}

export const notificationReadUpdated = 'decoration-notification-read-updated';

export function loadNotifications() {
  return apiRequest<AppNotification[]>('/api/v1/notifications');
}

export async function markNotificationRead(key: string) {
  await apiRequest<void>(`/api/v1/notifications/${encodeURIComponent(key)}/read`, { method: 'PATCH' });
  window.dispatchEvent(new Event(notificationReadUpdated));
}

export async function markAllNotificationsRead() {
  await apiRequest<void>('/api/v1/notifications/read-all', { method: 'POST' });
  window.dispatchEvent(new Event(notificationReadUpdated));
}
