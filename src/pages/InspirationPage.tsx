import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Camera, ArrowUpRight, Search, X, Layers, Building2 } from 'lucide-react';
import { useAppStore } from '../stores/appStore';
import { prepareInspirationPlan } from '../services/inspirationPlan';
import { listPublicSubmissions } from '../services/inspirationSubmissions';
import { loadStyleDirectory } from '../services/styleDirectory';
import { featuredWorks, submittedWork, type Work } from '../features/styleLibrary/galleryWorks';
import { PublishDesign } from './HomePage';
import './InspirationPage.css';

function WorkDetail({work, close, choose, busy, error}: {work:Work; close:()=>void; choose:(w:Work)=>void; busy:boolean; error:string}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [index,setIndex] = useState(0);
  useEffect(() => {const el=modal.current!; el.showModal(); return () => el.close();},[]);
  return <dialog ref={modal} className="ig-detail" aria-labelledby="ig-title" onCancel={close} onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <div className="ig-detail-body"><button className="ig-close" aria-label="关闭作品详情" onClick={close}><X/></button>
      <div className="ig-film"><img className="ig-main-img" src={work.images[index]} alt={`${work.title}，第 ${index+1} 张参考图`}/>
      {work.images.length>1 && <nav aria-label="作品图片" className="ig-reel">{work.images.map((src,i)=><button key={src} aria-label={`查看第 ${i+1} 张图`} aria-pressed={i===index} onClick={()=>setIndex(i)}><img alt="" src={src}/></button>)}</nav>}</div>
      <section className="ig-detail-info"><small>{work.source} / {work.style}</small><h2 id="ig-title">{work.title}</h2><p>{work.description || '参考这组图片的家具、配色与材质，探索适合自己户型的设计。'}</p><p>{work.images.length===1 ? '单张风格参考' : `${work.images.length} 张作品参考图`} · 生成时保留你的户型结构</p>
      {work.companyId && <Link to={`/companies/${work.companyId}`}><Building2 size={16}/> {work.company || '查看企业主页'} ↗</Link>}
      {!!work.materialLinks.length && <section className="ig-materials"><h3>同款在架材料</h3>{work.materialLinks.map(m=><Link key={m.id} to={`/materials?materialId=${m.id}`}>{m.name} <span>¥{m.price}/{m.unit} ↗</span></Link>)}</section>}
      <button className="ig-primary" disabled={!work.key || busy} onClick={()=>choose(work)}>{busy?'准备图纸中…':work.key?'上传户型图，生同款':'此风格暂不支持生成'}</button><small>上传后直接识别并生成，按识别与出图结果计费。</small>{error && <p role="alert">{error}</p>}</section></div></dialog>;
}

export default function InspirationPage(){
  const [posts,setPosts]=useState<Work[]>([]),[detail,setDetail]=useState<Work|null>(null),[style,setStyle]=useState('全部'),[source,setSource]=useState('全部'),[query,setQuery]=useState('');
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const input=useRef<HTMLInputElement>(null), target=useRef<Work|null>(null);
  const authenticated=useAppStore(s=>Boolean(s.authSession)), navigate=useNavigate(),loc=useLocation();
  useEffect(()=>{let live=true;setLoading(true);setFailed(false);
    Promise.all([listPublicSubmissions(),loadStyleDirectory().catch(()=>[])]).then(([items,dir])=>{if(live)setPosts(items.filter(x=>x.images.length).map(x=>submittedWork(x,dir)));}).catch(()=>{if(live)setFailed(true);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[attempt]);
  const works=useMemo(()=>[...featuredWorks.slice(0,2),...posts,...featuredWorks.slice(2)],[posts]);
  const styles=[...new Set(works.map(w=>w.style))], sources=[...new Set(works.map(w=>w.source))];
  const result=works.filter(w=>(style==='全部'||w.style===style)&&(source==='全部'||w.source===source)&&[w.title,w.style,w.company,...w.tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  function choose(w:Work){ if(!w.key || busy)return; if(!authenticated){navigate('/login?next='+encodeURIComponent(loc.pathname+'?work='+encodeURIComponent(w.id)));return;}target.current=w;setError('');input.current?.click(); }
  const resumed=useRef('');useEffect(()=>{const id=new URLSearchParams(loc.search).get('work');if(!id||resumed.current===id)return;const w=works.find(x=>x.id===id);if(w){resumed.current=id;setDetail(w);}},[loc.search,works]);
  async function upload(file?:File){ const w=target.current;if(!file||!w?.key||busy)return;setBusy(true);setError('');try{const token=await prepareInspirationPlan(file,w.builtinReference?undefined:w.images[0]);const params=new URLSearchParams({upload:token,source:'floorplan',style:w.key,template:w.id});if(w.source!=='平台精选')params.set('brief',`${w.title}。${w.description}`.slice(0,420));navigate('/workspace?'+params);}catch(e){setError(e instanceof Error?e.message:'图纸准备失败，请重新选择。');}finally{setBusy(false);} }
  return <main className="ig"><header className="ig-head"><div><small className="ig-kicker">云速佳 &nbsp; / &nbsp; DESIGN ARCHIVE</small><h1>家装灵感<span>集</span></h1><p>找到喜欢的家，上传户型图，生成你的全屋方案。</p></div><PublishDesign/></header>
    <section className="ig-tools" aria-label="筛选家装作品"><div className="ig-tools-top"><label className="ig-search"><Search size={16}/><input type="search" aria-label="搜索家装作品" placeholder="搜索作品、风格或企业" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <label className="ig-source">来源 <select value={source} onChange={e=>setSource(e.target.value)}>{['全部',...sources].map(s=><option key={s}>{s}</option>)}</select></label></div>
    <div className="ig-chips" aria-label="装修风格">{['全部',...styles].map(s=><button aria-pressed={s===style} key={s} onClick={()=>setStyle(s)}>{s==='全部'?'全部风格':s}</button>)}</div></section>
    <div className="ig-count" aria-live="polite">{result.length} 件作品{loading?' · 正在加载投稿':''}</div>
    {failed && <p role="status">公开投稿暂未加载。 <button onClick={()=>setAttempt(x=>x+1)}>重新加载</button></p>}{error && !detail && <p role="alert">{error}</p>}
    <div className="ig-wall">{result.map((w,i)=><article className="ig-card" key={w.id}><button className="ig-photo" onClick={()=>{setError('');setDetail(w);}} aria-label={'查看作品：'+w.title}><img src={w.cover} alt={w.title} loading={i<4?'eager':'lazy'} decoding="async"/>{w.images.length>1&&<span><Layers size={13}/> {w.images.length}</span>}</button><div className="ig-caption"><small>{w.style}</small><h2><button onClick={()=>{setError('');setDetail(w);}}>{w.title}</button></h2><div className="ig-byline"><span title={w.company}>{w.source}{w.company?' · '+w.company:''}</span><button className="ig-make" disabled={!w.key||busy} onClick={()=>choose(w)}>{w.key?'生同款':'仅浏览'}<ArrowUpRight size={13}/></button></div></div></article>)}</div>
    {!loading && !result.length && <div className="ig-empty"><Camera/><h2>没有匹配的作品</h2><button onClick={()=>{setStyle('全部');setSource('全部');setQuery('');}}>清除筛选</button></div>}
    <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];e.target.value='';void upload(f);}}/>
    {detail && <WorkDetail key={detail.id} work={detail} close={()=>setDetail(null)} choose={choose} error={error} busy={busy}/>}</main>;
}
