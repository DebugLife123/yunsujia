export const recommendationStatuses = {
  PENDING: '待总部审批',
  APPROVED: '已通过 · 待开通',
  REJECTED: '已驳回',
  ACTIVATED: '已开通',
} as const;

export type RecommendationStatus = keyof typeof recommendationStatuses;

export interface CityResellerRecommendation {
  id: string;
  recommenderName: string;
  province: string;
  city: string;
  candidateName: string;
  contactName: string;
  contactInfo: string;
  note: string | null;
  status: RecommendationStatus;
  submittedAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  activatedResellerId: string | null;
  activatedAt: string | null;
}

export interface RecommendationPage { items: CityResellerRecommendation[]; hasNext: boolean }
export interface PortalRecommendations { provinces: string[]; provinceCodes: string[]; recommendations: RecommendationPage }
export const portalRecommendationPath = '/api/v1/reseller/city-recommendations';
export const adminRecommendationPath = '/api/v1/admin/saas/city-recommendations';
