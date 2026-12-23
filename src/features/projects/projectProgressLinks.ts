const chinaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

export const projectQuoteExpired = (validUntil: string) => validUntil < chinaDate.format();

export function consultationUrl(id: string, message?: 'quote' | 'visit') {
  const params = new URLSearchParams({ focus: id });
  if (message) params.set('message', message);
  return `/inquiries?${params}`;
}
