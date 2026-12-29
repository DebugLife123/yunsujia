import { useEffect, useState } from 'react';
import { apiRequest } from './authSession';

export interface ProvincePartner { resellerId: string; code: string; name: string }

interface ProvinceAffiliationPreview {
  province: string;
  city: string;
  effectiveFrom: string;
  provinceTerritoryId: string | null;
  provincePartner: ProvincePartner | null;
}

export interface CityAffiliation {
  cityTerritoryId: string;
  recordedAt: string | null;
  provinceAtRegistration: ProvincePartner | null;
  periods: { effectiveFrom: string; effectiveUntil: string | null; provincePartner: ProvincePartner | null }[];
}

export function useProvinceAffiliation(province: string, city: string, effectiveFrom: string) {
  const [attempt, setAttempt] = useState(0);
  const query = province.trim() && city.trim() && /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)
    ? new URLSearchParams({ province: province.trim(), city: city.trim(), effectiveFrom }).toString() : '';
  const [response, setResponse] = useState<{ query: string; attempt: number; data?: ProvinceAffiliationPreview; error?: string }>();
  const current = response?.query === query && response.attempt === attempt ? response : undefined;

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiRequest<ProvinceAffiliationPreview>('/api/v1/admin/resellers/city-affiliation-preview?' + query, {
        signal: controller.signal, cache: 'no-store',
      }).then((data) => {
        if (!controller.signal.aborted) setResponse({ query, attempt, data });
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) setResponse({ query, attempt,
          error: reason instanceof Error ? reason.message : '暂时无法查询省代归属。' });
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, attempt]);

  return {
    data: current?.data,
    error: current?.error,
    loading: Boolean(query && !current),
    refresh: () => setAttempt((value) => value + 1),
  };
}
