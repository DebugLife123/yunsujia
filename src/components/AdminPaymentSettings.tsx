import { useEffect, useState, type FormEvent } from 'react';
import {
  loadAdminPaymentSettings, rechargePaymentLabels, saveAdminPaymentSettings,
  type PaymentChannelEdit, type PaymentSettings, type PaymentSettingsEdit,
} from '../services/creditRecharge';

const channels = [
  { key: 'wechat', title: rechargePaymentLabels.WECHAT, identifiers: [
    ['app-id', '微信 AppID'], ['merchant-id', '微信商户号'], ['merchant-serial', '商户证书序列号'], ['public-key-id', '微信支付公钥 ID'],
  ], credentials: [
    ['private-key', '微信商户私钥'], ['public-key', '微信支付公钥'], ['api-v3-key', 'API v3 密钥'],
  ] },
  { key: 'alipay', title: rechargePaymentLabels.ALIPAY, identifiers: [
    ['app-id', '支付宝 AppID'], ['seller-id', '支付宝商家 PID'],
  ], credentials: [
    ['private-key', '支付宝应用私钥'], ['public-key', '支付宝公钥'],
  ] },
] as const;

function toDraft(settings: PaymentSettings): PaymentSettingsEdit {
  const channelDraft = ({ enabled, identifiers }: PaymentSettings['wechat']): PaymentChannelEdit =>
    ({ enabled, identifiers, credentials: {} });
  return {
    revision: settings.revision, callbackBaseUrl: settings.callbackBaseUrl, returnUrl: settings.returnUrl,
    wechat: channelDraft(settings.wechat), alipay: channelDraft(settings.alipay),
  };
}

export default function AdminPaymentSettings() {
  const [saved, setSaved] = useState<PaymentSettings | null>(null);
  const [draft, setDraft] = useState<PaymentSettingsEdit | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void loadAdminPaymentSettings().then((settings) => {
      if (active) { setSaved(settings); setDraft(toDraft(settings)); }
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : '付款方式读取失败，请刷新后重试。');
    });
    return () => { active = false; };
  }, []);

  function updateChannel(channel: 'wechat' | 'alipay', update: Partial<PaymentChannelEdit>) {
    setDraft((value) => value && { ...value, [channel]: { ...value[channel], ...update } });
    setNotice('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const settings = await saveAdminPaymentSettings(draft);
      setSaved(settings);
      setDraft(toDraft(settings));
      setNotice('付款方式已保存。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '付款方式保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return <section className="admin-contact-panel admin-payment-settings" aria-labelledby="admin-payment-heading">
    <header><h2 id="admin-payment-heading">积分充值付款方式</h2></header>
    {!draft || !saved ? !error && <p role="status">正在读取付款方式…</p> : <form onSubmit={(event) => void save(event)} autoComplete="off">
      <fieldset disabled={saving} className="admin-payment-fields">
        {channels.map(({ key, title, identifiers, credentials }) => <details className="admin-payment-channel" key={key}>
          <summary><strong>{title}</strong><span className={saved[key].available ? 'is-enabled' : ''}>
            {saved[key].available ? '已启用' : saved[key].enabled ? '配置不完整' : '已停用'}
          </span></summary>
          <label className="admin-payment-toggle">
            <input type="checkbox" checked={draft[key].enabled} onChange={(event) => updateChannel(key, { enabled: event.target.checked })} />
            启用{title}
          </label>
          <div className="admin-contact-form admin-payment-inputs">
            {identifiers.map(([field, label]) => <label key={field}>{label}
              <input maxLength={160} value={draft[key].identifiers[field] ?? ''} onChange={(event) =>
                updateChannel(key, { identifiers: { ...draft[key].identifiers, [field]: event.target.value } })} />
            </label>)}
            {credentials.map(([field, label]) => <label key={field}>{label}
              <input type="password" autoComplete="new-password" spellCheck={false} maxLength={field === 'api-v3-key' ? 32 : 8192}
                placeholder={saved[key].configuredCredentials[field] ? '已配置，留空保留' : '未配置'}
                disabled={!saved.credentialStorageReady} value={draft[key].credentials[field] ?? ''}
                onChange={(event) => updateChannel(key, { credentials: { ...draft[key].credentials, [field]: event.target.value } })} />
            </label>)}
          </div>
        </details>)}
        <details className="admin-payment-channel">
          <summary><strong>回调和返回地址</strong></summary>
          <div className="admin-contact-form admin-payment-inputs admin-payment-urls">
            <label>支付回调域名<input type="url" maxLength={1024} placeholder="https://api.example.com" value={draft.callbackBaseUrl}
              onChange={(event) => { setDraft({ ...draft, callbackBaseUrl: event.target.value }); setNotice(''); }} /></label>
            <label>支付宝支付返回地址<input type="url" maxLength={1024} placeholder="https://example.com/credits" value={draft.returnUrl}
              onChange={(event) => { setDraft({ ...draft, returnUrl: event.target.value }); setNotice(''); }} /></label>
          </div>
        </details>
      </fieldset>
      <footer>
        <div>
          {!saved.credentialStorageReady && <p>配置后端加密密钥后可更新商户密钥。</p>}
          {notice && <p role="status">{notice}</p>}
        </div>
        <button type="submit" disabled={saving || JSON.stringify(draft) === JSON.stringify(toDraft(saved))}>
          {saving ? '保存中…' : '保存付款方式'}
        </button>
      </footer>
    </form>}
    {error && <p className="admin-generation-error" role="alert">{error}</p>}
  </section>;
}
