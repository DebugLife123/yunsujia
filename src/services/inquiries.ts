import { createId } from '../utils/id';
import { apiRequest } from './authSession';

export type InquiryStatus = 'NEW' | 'CONTACTED' | 'QUOTED' | 'CLOSED';

export interface InquirySubject {
  type: 'MATERIAL' | 'STYLE_TEMPLATE' | 'CASE' | 'PROJECT_INQUIRY';
  id: string | null;
  title: string;
  available: boolean;
  unavailableReason: string | null;
  companyName: string;
  specification: string | null;
  brand: string | null;
  unit: string | null;
  price: number | null;
  region: string | null;
  validUntil: string | null;
  style: string | null;
  area: number | null;
  budget?: number | null;
  description: string | null;
  images: { id: string; path: string }[];
  projectSnapshot?: ProjectInquirySnapshot | null;
  projectBudgetLink?: { projectId: string; budgetId: string } | null;
}

export const formatInquiryMaterialPrice = (subject: InquirySubject) => subject.price == null ? '' : `¥${Number(subject.price).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}${subject.unit ? ` / ${subject.unit}` : ''}`;

export function loadInquirySubject(company: boolean, id: string, signal?: AbortSignal, eventId?: number) {
  return apiRequest<InquirySubject>(`${company ? '/api/v1/business/inquiries' : '/api/v1/inquiries'}/${encodeURIComponent(id)}${eventId == null ? '' : `/events/${eventId}`}/subject`, { signal });
}

export function loadShareableMaterials(query: string, signal?: AbortSignal) {
  return apiRequest<InquirySubject[]>(`/api/v1/business/inquiries/material-options?query=${encodeURIComponent(query)}`, { signal });
}

export function sendMaterialToInquiry(inquiryId: string, materialId: string, key: string) {
  return apiRequest<CompanyInquiry>(`/api/v1/business/inquiries/${encodeURIComponent(inquiryId)}/materials`, {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ materialId }),
  });
}

export type InquiryShowcaseType = 'CASE' | 'STYLE_TEMPLATE';

export function loadShareableShowcases(type: InquiryShowcaseType, query: string, signal?: AbortSignal) {
  return apiRequest<InquirySubject[]>(`/api/v1/business/inquiries/showcase-options?type=${type}&query=${encodeURIComponent(query)}`, { signal });
}

export function sendShowcaseToInquiry(inquiryId: string, type: InquiryShowcaseType, subjectId: string, key: string) {
  return apiRequest<CompanyInquiry>(`/api/v1/business/inquiries/${encodeURIComponent(inquiryId)}/showcases`, {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ type, subjectId }),
  });
}

export interface QuickReplySettings { replies: string[]; version: number }

export function loadQuickReplies() {
  return apiRequest<QuickReplySettings>('/api/v1/business/quick-replies');
}

export function saveQuickReplies(settings: QuickReplySettings) {
  return apiRequest<QuickReplySettings>('/api/v1/business/quick-replies', {
    method: 'PUT', body: JSON.stringify(settings),
  });
}

export interface CompanyInquiry {
  id: string;
  materialId: string | null;
  materialName: string;
  companyName: string;
  contactName: string;
  contactInfo: string;
  message: string;
  status: InquiryStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  consumerReadThrough: number;
  companyReadThrough: number;
  unread: boolean;
  events: InquiryEvent[];
  projectInquiry?: boolean;
}

export interface InquiryEvent {
  id: number;
  actorType: 'CONSUMER' | 'COMPANY' | 'SYSTEM';
  eventType: 'CREATED' | 'STATUS_CHANGED' | 'REPLY' | 'MATERIAL' | 'CASE' | 'STYLE_TEMPLATE' | 'PROJECT_QUOTE' | 'SITE_VISIT';
  status: InquiryStatus | null;
  content: string | null;
  createdAt: string;
  materialId?: string | null;
  materialName?: string | null;
  subjectId?: string | null;
  subjectName?: string | null;
  quoteRevision?: number | null;
  quote?: ProjectQuote | null;
  siteVisit?: SiteVisit | null;
}

export interface SiteVisit {
  quoteRevision: number;
  status: 'REQUESTED' | 'PROPOSED' | 'CONFIRMED';
  scheduledAt: string;
  note: string;
}

export type SiteVisitInput = {
  action: 'REQUEST' | 'PROPOSE' | 'CONFIRM';
  quoteRevision: number;
  previousEventId: number;
  scheduledAt?: string;
  note?: string;
};

export function latestSiteVisit(inquiry: CompanyInquiry | null) {
  return inquiry?.events.findLast((event) => event.eventType === 'SITE_VISIT');
}

export function updateSiteVisit(company: boolean, inquiryId: string, input: SiteVisitInput, key: string) {
  const path = company ? '/api/v1/business/inquiries' : '/api/v1/inquiries';
  return apiRequest<CompanyInquiry>(`${path}/${encodeURIComponent(inquiryId)}/site-visit`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(input),
  });
}

export interface CreateInquiryInput {
  materialId: string;
  contactName: string;
  contactInfo: string;
  message: string;
}

export type InquiryListFilter = 'ALL' | 'UNREAD' | 'CLOSED' | InquiryStatus;

export function sortInquiries(items: CompanyInquiry[]) {
  return [...items].sort((left, right) => {
    if (left.unread !== right.unread) return left.unread ? -1 : 1;
    const rightTime = Date.parse(right.updatedAt || right.createdAt);
    const leftTime = Date.parse(left.updatedAt || left.createdAt);
    return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
  });
}

export function idempotencyKey(prefix: string) {
  return `${prefix}-${createId()}`;
}

export function createMaterialInquiry(input: CreateInquiryInput): Promise<CompanyInquiry> {
  return apiRequest<CompanyInquiry>('/api/v1/inquiries', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey('material-inquiry') },
    body: JSON.stringify(input),
  });
}

export function createStyleTemplateInquiry(submissionId: string, input: Omit<CreateInquiryInput, 'materialId'>): Promise<CompanyInquiry> {
  return apiRequest<CompanyInquiry>(`/api/v1/inquiries/style-submissions/${encodeURIComponent(submissionId)}`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey('style-template-inquiry') },
    body: JSON.stringify(input),
  });
}

export function loadCompanyInquiries(): Promise<CompanyInquiry[]> {
  return apiRequest<CompanyInquiry[]>('/api/v1/business/inquiries');
}

export async function loadMyInquiries(focus?: string | null): Promise<CompanyInquiry[]> {
  const items = await apiRequest<CompanyInquiry[]>('/api/v1/inquiries');
  if (!focus || items.some((item) => item.id === focus)) return items;
  const target = await apiRequest<CompanyInquiry>(`/api/v1/inquiries/${encodeURIComponent(focus)}`).catch(() => null);
  return target ? [...items, target] : items;
}

export interface ProjectInquiryCompany { id: string; name: string; city: string | null }

export interface ProjectBudgetSummary {
  styleName: string | null;
  totalLow: number;
  totalHigh: number;
  dataQuality: string;
  createdAt: string;
}

export interface ProjectQuoteLine { name: string; scope: string; amount: number }

export interface ProjectQuoteContext {
  projectName: string;
  versionNumber: number;
  versionName: string;
  budget: ProjectBudgetSummary;
}

export interface ProjectQuote {
  lines: ProjectQuoteLine[];
  total: number;
  extras: string;
  workDays: number;
  validUntil: string;
  context: ProjectQuoteContext;
}

export interface ProjectCompanyQuote {
  companyId: string;
  companyName: string;
  inquiryId: string;
  revision: number;
  sentAt: string;
  quote: ProjectQuote;
}

export type ProjectQuoteInput = Pick<ProjectQuote, 'lines' | 'extras' | 'workDays' | 'validUntil'> & { previousRevision: number };

export function latestProjectQuote(inquiry: CompanyInquiry | null) {
  return inquiry?.events.filter((event) => event.eventType === 'PROJECT_QUOTE').at(-1);
}

export function sendProjectQuote(inquiryId: string, input: ProjectQuoteInput, key: string) {
  return apiRequest<CompanyInquiry>(`/api/v1/business/inquiries/${encodeURIComponent(inquiryId)}/quotes`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(input),
  });
}

export interface ProjectInquirySnapshot {
  projectName: string;
  spaceType: string;
  style: string;
  area: number | null;
  versionNumber: number;
  versionName: string;
  coverImageUrl: string | null;
  budget: ProjectBudgetSummary;
}

export interface ProjectInquirySelection { companyId: string; versionId: string; budgetId: string }

export interface ProjectInquiryPreview {
  company: ProjectInquiryCompany;
  snapshot: ProjectInquirySnapshot;
  fingerprint: string;
}

export type ProjectInquiryLink = Pick<CompanyInquiry, 'id' | 'companyName' | 'status' | 'createdAt'> & {
  siteVisitStatus?: SiteVisit['status'] | null;
  siteVisitAt?: string | null;
};

const projectInquiriesPath = (projectId: string) => `/api/v1/projects/${encodeURIComponent(projectId)}/inquiries`;

export function loadProjectInquiryCompanies(query: string, signal: AbortSignal) {
  return apiRequest<ProjectInquiryCompany[]>(`/api/v1/inquiries/project-company-options?query=${encodeURIComponent(query)}`, { signal });
}

export function loadProjectQuotes(projectId: string, signal: AbortSignal) {
  return apiRequest<ProjectCompanyQuote[]>(`${projectInquiriesPath(projectId)}/quotes`, { signal, cache: 'no-store' });
}

export function loadProjectInquiries(projectId: string, signal: AbortSignal) {
  return apiRequest<ProjectInquiryLink[]>(projectInquiriesPath(projectId), { signal });
}

export function previewProjectInquiry(projectId: string, selection: ProjectInquirySelection) {
  const params = new URLSearchParams({ ...selection });
  return apiRequest<ProjectInquiryPreview>(`${projectInquiriesPath(projectId)}/preview?${params}`);
}

export function sendProjectInquiry(projectId: string, input: ProjectInquirySelection & Omit<CreateInquiryInput, 'materialId'> & { previewFingerprint: string }, key: string) {
  return apiRequest<CompanyInquiry>(projectInquiriesPath(projectId), {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(input),
  });
}

export const inquiryReadUpdated = 'inquiry-read-updated';

export function loadInquiryUnreadCount(company: boolean) {
  const path = company ? '/api/v1/business/inquiries' : '/api/v1/inquiries';
  return apiRequest<{ unreadCount: number }>(`${path}/unread-count`);
}

export async function markInquiryRead(company: boolean, id: string, throughEventId: number) {
  const path = company ? '/api/v1/business/inquiries' : '/api/v1/inquiries';
  const saved = await apiRequest<CompanyInquiry>(`${path}/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
    body: JSON.stringify({ throughEventId }),
  });
  window.dispatchEvent(new Event(inquiryReadUpdated));
  return saved;
}

export function mergeInquiry(items: CompanyInquiry[], saved: CompanyInquiry, company: boolean) {
  return items.map((item) => {
    if (item.id !== saved.id) return item;
    const latest = saved.version >= item.version ? saved : item;
    const consumerReadThrough = Math.max(item.consumerReadThrough, saved.consumerReadThrough);
    const companyReadThrough = Math.max(item.companyReadThrough, saved.companyReadThrough);
    const unread = latest.events.some((event) => company
      ? event.actorType === 'CONSUMER' && event.id > companyReadThrough
      : event.actorType === 'COMPANY' && event.id > consumerReadThrough);
    return { ...latest, consumerReadThrough, companyReadThrough, unread };
  });
}

export function replyToInquiry(inquiryId: string, content: string): Promise<CompanyInquiry> {
  return apiRequest<CompanyInquiry>(`/api/v1/business/inquiries/${encodeURIComponent(inquiryId)}/replies`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
}

export function replyToCompanyInquiry(inquiryId: string, content: string): Promise<CompanyInquiry> {
  return apiRequest<CompanyInquiry>(`/api/v1/inquiries/${encodeURIComponent(inquiryId)}/replies`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
}

export function updateInquiryStatus(inquiry: CompanyInquiry, status: InquiryStatus): Promise<CompanyInquiry> {
  return apiRequest<CompanyInquiry>(`/api/v1/business/inquiries/${encodeURIComponent(inquiry.id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, version: inquiry.version }),
  });
}
