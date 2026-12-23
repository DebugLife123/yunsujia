import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { contactHref, listPublicCompanies, loadPublicCompanyAsset, type PublicCompany } from '../services/companyCatalog';
import './CompanyDirectoryPage.css';

function CompanyCard({ company }: { company: PublicCompany }) {
  const assetId = company.storefrontAssetId || company.logoAssetId;
  const [image, setImage] = useState('');
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    if (assetId) void loadPublicCompanyAsset(company.companyId, assetId).then(blob => {
      if (active) { url = URL.createObjectURL(blob); setImage(url); }
    }).catch(() => {});
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [assetId, company.companyId]);
  const contact = company.publicContactInfo?.trim() || '';
  const href = contactHref(contact);
  return <article className="studio-card">
    <div className="studio-cover">
      {company.directorySample && !assetId ? <img src={`/studios/studio-${Number(company.companyId.slice(-1))}.webp`} alt="AI 生成的空间宣传图" /> : image ? <img src={image} className={company.storefrontAssetId ? '' : 'studio-logo'} alt="" /> : <span className="studio-initial" aria-hidden="true">{company.name.slice(0, 1)}</span>}
      <span className="studio-certified">{company.directorySample ? '演示企业 · AI 宣传图' : '✓ 已认证企业'}</span>
    </div>
    <div className="studio-body">
      <h2><Link to={`/companies/${company.companyId}`}>{company.name}</Link></h2>
      <p className="studio-place">{[company.city, ...company.serviceAreas.filter(area => area !== company.city)].filter(Boolean).join(' · ') || '服务地区待补充'}</p>
      {company.services && <strong>{company.services}</strong>}
      {company.intro && <p>{company.intro}</p>}
      <div className="studio-contact"><small>业务联系{company.publicContactName && ` · ${company.publicContactName}`}</small>
        {href ? <a href={href}>{contact}</a> : <span>{contact || (company.directorySample ? '演示名片 · 仅供浏览' : '企业暂未公开联系方式')}</span>}
      </div>
      <Link className="studio-detail" to={`/companies/${company.companyId}`}>查看企业主页 <span aria-hidden="true">↗</span></Link>
    </div>
  </article>;
}

export default function CompanyDirectoryPage() {
  const [input, setInput] = useState('');
  const [request, setRequest] = useState({ query: '', page: 1 });
  const [result, setResult] = useState<{ items: PublicCompany[]; hasNext: boolean }>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void listPublicCompanies(request.query, request.page).then(data => { if (active) setResult(data); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [request]);
  function load(query: string, page: number) {
    setError(false); setResult(undefined); setRequest({ query, page });
  }
  function search(event: FormEvent) { event.preventDefault(); load(input.trim(), 1); }
  return <main className="studio-directory">
    <header><div><h1>认证企业名录</h1><p>按服务地区和主营业务寻找装修企业，直接联系企业公开的业务联系人。</p></div><Link to="/cases/projects">浏览装修案例 ↗</Link></header>
    <form className="studio-search" onSubmit={search} role="search"><input type="search" aria-label="企业、地区或服务" placeholder="搜索企业、地区或服务" maxLength={120} value={input} onChange={e => setInput(e.target.value)} /><button>搜索</button></form>
    {error ? <div className="studio-state" role="alert"><h2>企业名录暂时无法加载</h2><button onClick={() => load(request.query, request.page)}>重新加载</button></div>
      : !result ? <p className="studio-state" role="status">正在加载企业名片…</p>
      : result.items.length ? <div className="studio-grid">{result.items.map(company => <CompanyCard key={company.companyId} company={company} />)}</div>
      : <section className="studio-state"><h2>{request.query ? '没有找到匹配的企业' : '暂无已认证企业'}</h2><p>{request.query ? '试试企业简称、服务城市或主营业务。' : '企业通过平台审核后，公开资料和业务联系方式将展示在这里。'}</p></section>}
    {result && (request.page > 1 || result.hasNext) && <nav className="studio-pager" aria-label="企业名录分页"><button disabled={request.page === 1} onClick={() => load(request.query, request.page - 1)}>上一页</button><span>第 {request.page} 页</span><button disabled={!result.hasNext} onClick={() => load(request.query, request.page + 1)}>下一页</button></nav>}
  </main>;
}
