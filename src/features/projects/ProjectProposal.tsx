import { useProjectAssetReader, readProjectVersion } from '../../services/projectAssetReader';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SavedBudget } from '../../services/budgetApi';
import type { MaterialRecord, Project } from '../../services/dataContracts';
import './projectProposal.css';

type Props = {
  project: Project;
  initialVersionId: string;
  materials: MaterialRecord[];
  materialsLoading: boolean;
  materialsUnavailable: boolean;
  budgets: SavedBudget[];
  budgetLoading: boolean;
  budgetUnavailable: boolean;
  styleNames: Record<string, string>;
  close: () => void;
};

type Details = { client: string; company: string; designer: string; contact: string };
type MaterialEntry = { id: string; record?: MaterialRecord };
type Proposal = {
  project: Project;
  versions: Project['versions'];
  details: Details;
  logo: string;
  budget?: { estimates: SavedBudget[]; unavailable: boolean };
  materials?: { entries: MaterialEntry[]; unavailable: boolean };
  date: string;
};

const proposalFields = [
  ['client', '客户名称', '如：陈女士'],
  ['company', '公司名称', '如：某某装饰设计'],
  ['designer', '设计师', '填写项目设计师姓名'],
  ['contact', '联系方式', '手机号、微信号或邮箱'],
] as const;
const cnDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const budgetSources: Record<string, string> = {
  REFERENCE: '行业参考', PARTIAL: '部分企业报价', QUOTED: '企业报价', PACKAGE: '套餐计价',
};

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? cnDate.format(date) : '日期未记录';
}

function versionName(version: Project['versions'][number]) {
  return version.name || (version.mode === 'photo' ? '现场效果图' : '全屋方案');
}

function ProposalImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <div className="proposal-missing-image">{alt}暂时无法加载</div>
    : <img src={src} alt={alt} onError={() => setFailed(true)} />;
}

function ProposalDocument({ proposal, styleNames }: { proposal: Proposal; styleNames: Props['styleNames'] }) {
  const { project, versions, details, logo, budget, materials, date } = proposal;
  const coverOptions = versions.flatMap((version) => [version.coverImageUrl, ...version.images.map((image) => image.imageUrl)]).filter(Boolean);
  const cover = project.thumbnail && coverOptions.includes(project.thumbnail) ? project.thumbnail : coverOptions[0];
  return (
    <article className="project-proposal-print" aria-label="项目方案打印内容">
      <section className="proposal-cover">
        <header className="proposal-brand">
          {logo && <img src={logo} alt="公司 Logo" />}
          <div><strong>{details.company || '云速佳'}</strong><span>装修设计提案</span></div>
        </header>
        <h1>{project.name}</h1>
        <p className="proposal-meta">{[project.spaceType, styleNames[project.style] || project.style, `方案版本 ${versions.length} 个`].filter(Boolean).join(' · ')}</p>
        <dl className="proposal-details">
          {proposalFields.filter(([key]) => key !== 'company' && details[key]).map(([key, label]) => (
            <div key={key}><dt>{label}</dt><dd>{details[key]}</dd></div>
          ))}
          <div><dt>提案日期</dt><dd>{date}</dd></div>
        </dl>
        {cover && <div className="proposal-cover-picture"><ProposalImage src={cover} alt="项目封面" /></div>}
        <footer>效果图用于方案沟通，施工前请复核现场条件。</footer>
      </section>

      {(budget || materials) && (
        <section className="proposal-section">
          <h2>预算与选材</h2>
          {budget && (
            <>
              <h3>项目预算</h3>
              {project.budget != null && <p>项目目标预算 <strong>¥{number.format(project.budget)} 万元</strong></p>}
              {budget.estimates.length ? (
                <>
                  <table>
                    <thead><tr><th scope="col">试算日期</th><th scope="col">试算方案</th><th scope="col">金额区间（万元）</th></tr></thead>
                    <tbody>{budget.estimates.map((estimate) => (
                      <tr key={estimate.id}>
                        <td>{formatDate(estimate.createdAt)}</td>
                        <td>{estimate.result?.styleName || '装修预算'}{budgetSources[estimate.dataQuality] && <small>{budgetSources[estimate.dataQuality]}</small>}</td>
                        <td>¥{number.format(estimate.totalLow / 10000)} 至 {number.format(estimate.totalHigh / 10000)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                  <p className="proposal-note">预算试算仅供参考，以最终报价为准。</p>
                </>
              ) : budget.unavailable ? <p>预算试算记录暂时无法读取。</p> : project.budget == null && <p>项目暂无预算记录。</p>}
            </>
          )}
          {materials && (
            <>
              <h3>关联材料</h3>
              {materials.unavailable ? <p>材料资料暂时无法读取。</p> : materials.entries.length ? (
                <>
                  <table>
                    <thead><tr><th scope="col">材料</th><th scope="col">品牌与规格</th><th scope="col">参考单价</th></tr></thead>
                    <tbody>{materials.entries.map(({ id, record }) => record ? (
                      <tr key={id}>
                        <td>{record.name}{record.companyName && <small>{record.companyName}</small>}</td>
                        <td>{[record.brand, record.spec].filter(Boolean).join(' · ') || '—'}</td>
                        <td>{record.price?.trim() ? [`¥${record.price}`, record.unit].filter(Boolean).join(' / ') : '待确认'}</td>
                      </tr>
                    ) : <tr key={id}><td colSpan={3}>一条关联材料暂不可用</td></tr>)}</tbody>
                  </table>
                  <p className="proposal-note">材料单价仅供参考，供货及价格以供应商确认为准。</p>
                </>
              ) : <p>项目暂无关联材料。</p>}
            </>
          )}
        </section>
      )}

      {versions.map((version) => {
        const index = project.versions.findIndex((item) => item.id === version.id) + 1;
        const images = version.images.filter((image) => image.imageUrl);
        return (
          <section key={version.id} className="proposal-section">
            <h2>方案 {index} · {versionName(version)}</h2>
            <p className="proposal-meta">{styleNames[version.style] || version.style} · {formatDate(version.createdAt)}</p>
            <h3>设计要求</h3>
            <p>{version.prompt || '未填写设计要求。'}</p>
            {version.analysis && <><h3>方案说明</h3><p>{version.analysis}</p></>}
            {images.map((image) => (
              <figure key={image.id}>
                <ProposalImage src={image.imageUrl} alt={image.title} />
                <figcaption>{image.title}{image.description && <span>{image.description}</span>}</figcaption>
              </figure>
            ))}
            {!images.length && version.coverImageUrl && (
              <figure><ProposalImage src={version.coverImageUrl} alt="方案效果图" /></figure>
            )}
          </section>
        );
      })}
    </article>
  );
}

async function readLogo(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
    throw new Error('请选择不超过 2 MB 的 PNG、JPG 或 WebP 图片。');
  }
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取 Logo，请重新选择图片。'));
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error('Logo 图片无法打开，请换一张试试。'); });
  return url;
}

async function printWhenReady(root: HTMLElement, signal: AbortSignal) {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(images.map((image) => image.decode().catch(() => undefined)));
  await document.fonts.ready;
  // Give React time to replace unavailable images before the print snapshot.
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => resolve());
  }));
  if (!signal.aborted) window.print();
}

export default function ProjectProposal({
  project, initialVersionId, materials, materialsLoading, materialsUnavailable, budgets, budgetLoading, budgetUnavailable, styleNames, close,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const printRoot = useRef<HTMLDivElement>(null);
  const [details, setDetails] = useState<Details>({ client: '', company: '', designer: '', contact: '' });
  const [versions, setVersions] = useState(() => [initialVersionId]);
  const [logo, setLogo] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState('');
  const [includeBudget, setIncludeBudget] = useState(true);
  const [includeMaterials, setIncludeMaterials] = useState(true);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [printError, setPrintError] = useState('');
  const selectedVersions = project.versions.filter((version) => versions.includes(version.id));
  const contentLoading = (includeBudget && budgetLoading)
    || (includeMaterials && project.materialIds.length > 0 && materialsLoading);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!proposal || !printRoot.current) return;
    const controller = new AbortController();
    const title = document.title;
    document.title = `${proposal.project.name}-装修设计提案`;
    const end = () => setProposal(null);
    window.addEventListener('afterprint', end, { once: true });
    const root = printRoot.current;
    const timeout = window.setTimeout(() => {
      controller.abort();
      setPrintError('图片准备超时，请检查网络后重试。');
      end();
    }, 10000);
    void printWhenReady(root, controller.signal).catch(() => {
      if (controller.signal.aborted) return;
      setPrintError('无法打开打印窗口，请重试。');
      end();
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      window.removeEventListener('afterprint', end);
      document.title = title;
    };
  }, [proposal]);

  const read = useProjectAssetReader();
  const [preparing, setPreparing] = useState(false);
  const prepare = async () => {
    if (!selectedVersions.length || contentLoading || logoBusy || preparing || proposal) return;
    const estimates = budgets
      .filter((item) => Number.isFinite(item.totalLow) && Number.isFinite(item.totalHigh))
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
    const byId = new Map(materials.map((material) => [material.id, material]));
    setPrintError('');
    setPreparing(true);
    let printable;
    try { printable = await Promise.all(selectedVersions.map(v => readProjectVersion(v, read, false))); }
    catch { setPrintError('无法读取方案图片，请重试。'); return; }
    finally { setPreparing(false); }
    setProposal({
      project,
      versions: printable,
      details: {
        client: details.client.trim(), company: details.company.trim(),
        designer: details.designer.trim(), contact: details.contact.trim(),
      },
      logo,
      budget: includeBudget ? { estimates, unavailable: budgetUnavailable } : undefined,
      materials: includeMaterials ? {
        entries: [...new Set(project.materialIds)].map((id) => ({ id, record: byId.get(id) })),
        unavailable: materialsUnavailable && project.materialIds.length > 0,
      } : undefined,
      date: formatDate(new Date().toISOString()),
    });
  };

  return (
    <>
      <dialog ref={dialog} className="project-export-dialog" aria-labelledby="project-export-title" onCancel={close}>
        <header>
          <div>
            <h2 id="project-export-title">导出方案 PDF</h2>
            <p>填写要展示给客户的资料，选择方案版本，再在打印窗口中选择“另存为 PDF”。</p>
          </div>
          <button type="button" className="dialog-close" aria-label="关闭导出窗口" onClick={close}>×</button>
        </header>
        <div className="project-export-body">
          <fieldset className="project-export-fields">
            <legend>提案资料（选填）</legend>
            <div className="project-export-contact">
              {proposalFields.map(([key, label, placeholder]) => (
                <label key={key}>{label}
                  <input type="text" maxLength={key === 'contact' ? 120 : 80} value={details[key]} placeholder={placeholder}
                    onChange={(event) => setDetails({ ...details, [key]: event.target.value })} />
                </label>
              ))}
            </div>
            <div className="project-export-logo">
              <label>公司 Logo（PNG、JPG、WebP，最大 2 MB）
                <input type="file" accept="image/png,image/jpeg,image/webp" disabled={logoBusy}
                  onChange={async (event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (!file) return;
                    setLogoBusy(true);
                    setLogoError('');
                    try {
                      setLogo(await readLogo(file));
                    } catch (error) {
                      setLogoError(error instanceof Error ? error.message : '无法读取 Logo。');
                    } finally {
                      setLogoBusy(false);
                    }
                  }} />
              </label>
              {logo && <div><img src={logo} alt="公司 Logo 预览" /><button className="detail-button" type="button" disabled={logoBusy} onClick={() => { setLogo(''); setLogoError(''); }}>移除 Logo</button></div>}
              {logoError && <p role="alert" className="project-export-error">{logoError}</p>}
            </div>
          </fieldset>
          <fieldset className="project-export-fields">
            <legend>提案内容</legend>
            <div className="project-export-options">
              <label><input type="checkbox" checked={includeBudget} onChange={(event) => setIncludeBudget(event.target.checked)} />项目预算</label>
              <label><input type="checkbox" checked={includeMaterials} onChange={(event) => setIncludeMaterials(event.target.checked)} />关联材料</label>
            </div>
            <div className="project-export-choices" role="group" aria-label="方案版本">
              {project.versions.map((version, index) => ({ version, index })).reverse().map(({ version, index }) => (
                <label key={version.id}>
                  <input type="checkbox" checked={versions.includes(version.id)} onChange={(event) => {
                    const checked = event.target.checked;
                    setVersions((current) => checked ? [...current, version.id] : current.filter((id) => id !== version.id));
                  }} />
                  <span><strong>方案 {index + 1} · {versionName(version)}</strong><small>{formatDate(version.createdAt)}{version.prompt && ` · ${version.prompt}`}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        {printError && <p className="project-export-error" role="alert">{printError}</p>}
        <div className="project-export-actions">
          {contentLoading && <span role="status">正在读取预算或材料…</span>}
          {(preparing || proposal) && <span role="status">正在准备打印…</span>}
          <button type="button" className="detail-button" onClick={close}>取消</button>
          <button type="button" className="detail-button primary" disabled={!selectedVersions.length || contentLoading || logoBusy || preparing || !!proposal} onClick={prepare}>
            打印 {selectedVersions.length} 个版本
          </button>
        </div>
      </dialog>
      {proposal && createPortal(
        <div ref={printRoot} className="project-proposal-print-root">
          <ProposalDocument proposal={proposal} styleNames={styleNames} />
        </div>,
        document.body,
      )}
    </>
  );
}
