import { useState } from 'react';
import { apiDownload, currentAccessToken } from '../services/authSession';
import { apiUrl } from '../services/apiBase';
import './AdminSaasSettlementsPage.css';

export default function SettlementReceiptAction({ resellerId, month, reference, fileName, onDone }: {
  resellerId: string; month: string; reference: string; fileName?: string | null; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function upload(file: File) {
    if (!window.confirm(`确认将「${file.name}」上传到流水 ${reference}？该代理可以下载原文件，上传后不能覆盖。`)) return;
    setBusy(true); setError('');
    try {
      const body = new FormData(); body.append('reference', reference); body.append('file', file);
      const response = await fetch(apiUrl(`/api/v1/admin/resellers/${encodeURIComponent(resellerId)}/settlement-bills/${encodeURIComponent(month)}/payment-receipt`), {
        method: 'POST', headers: { Authorization: `Bearer ${currentAccessToken()}` }, body,
      });
      if (!response.ok) { const payload = await response.json() as { message?: string }; throw new Error(payload.message || '电子回单上传失败'); }
      onDone();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '电子回单上传失败'); }
    finally { setBusy(false); }
  }
  async function download() {
    setBusy(true); setError('');
    try {
      const blob = await apiDownload(`/api/v1/admin/resellers/${encodeURIComponent(resellerId)}/settlement-bills/${encodeURIComponent(month)}/payment-receipt?reference=${encodeURIComponent(reference)}`);
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = fileName || '银行回单'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '电子回单下载失败'); }
    finally { setBusy(false); }
  }
  return <span className="settlement-receipt-action">{fileName ? <button type="button" disabled={busy} onClick={() => void download()}>{busy ? '读取中…' : '下载电子回单'}</button> : <label>{busy ? '上传中…' : '上传电子回单'}<input type="file" accept="application/pdf,image/jpeg,image/png" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file); }} /></label>}{error && <small role="alert">{error}</small>}</span>;
}
