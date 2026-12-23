import { useRef, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Upload } from 'lucide-react';
import { templates } from '../features/styleLibrary/inspirationTemplates';
import { compressImageFile, reviewShowcaseImage } from '../services/showcases';
import { uploadSubmission } from '../services/inspirationSubmissions';
import { useAppStore } from '../stores/appStore';
import './HomePage.css';

// Keep the original image pre-review and authenticated submission flow.
export function PublishDesign(){
  const navigate=useNavigate(); const authenticated=useAppStore(s=>Boolean(s.authSession));
  const requireLogin=()=>{if(authenticated)return true;navigate('/login?next='+encodeURIComponent('/inspiration?publish=1'));return false;};
  const publishStyleOptions=[...new Set(templates.map(t=>t.style))];
  const [publishOpen, setPublishOpen] = useState(authenticated && new URLSearchParams(window.location.search).get('publish') === '1');
  const [publishTitle, setPublishTitle] = useState('');
  const [publishStyle, setPublishStyle] = useState('现代简约');
  const [publishDescription, setPublishDescription] = useState('');
  const [publishImage, setPublishImage] = useState('');
  const [publishError, setPublishError] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const publishFileRef = useRef<HTMLInputElement>(null);
  const resetPublish = () => { setPublishOpen(false); setPublishTitle(''); setPublishDescription(''); setPublishImage(''); setPublishError(''); setPublishing(false); setReviewing(false); };
  const pickPublishImage = async (file?: File) => {
    if (!file) return;
    setPublishing(true); setPublishError(''); setPublishImage(''); setReviewing(false);
    let image = '';
    try { image = await compressImageFile(file); setPublishImage(image); } catch (error) { setPublishError(error instanceof Error ? error.message : '图片处理失败'); setPublishing(false); return; }
    setPublishing(false); setReviewing(true);
    try {
      const review = await reviewShowcaseImage(image);
      if (review.category === 'floorplan') setPublishError(''); // 户型图与实景图均允许
    } catch (error) {
      setPublishImage('');
      setPublishError(error instanceof Error ? error.message : '图片审查失败，请稍后重试。');
    } finally { setReviewing(false); }
  };
  const submitPublish = async () => {
    if (!requireLogin()) return;
    if (reviewing || publishing) { setPublishError('图片审查中，请稍候。'); return; }
    if (!publishTitle.trim()) { setPublishError('请填写方案标题。'); return; }
    if (!publishImage) { setPublishError('请上传一张方案效果图。'); return; }
    setPublishing(true);
    try {
      const blob = await (await fetch(publishImage)).blob();
      const image = new File([blob], 'design.jpg', { type: blob.type });
      await uploadSubmission({ title: publishTitle.trim(), style: publishStyle, description: publishDescription, area: '', images: [image] });
      navigate('/inspiration/submissions');
      resetPublish();
    } catch (error) {
      setPublishing(false); setPublishError(error instanceof Error ? error.message : '投稿失败，请稍后重试。');
    }
  };
  useEffect(()=>{if(!publishOpen)return;const old=document.body.style.overflow;document.body.style.overflow='hidden';const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setPublishOpen(false)};window.addEventListener('keydown',key);return()=>{document.body.style.overflow=old;window.removeEventListener('keydown',key)};},[publishOpen]);
  return <><button type="button" className="ig-publish" onClick={()=>{if(requireLogin())setPublishOpen(true);}}><Upload size={15}/> 发布我的方案</button>
{publishOpen && <div className="home-modal-backdrop" role="presentation" onMouseDown={resetPublish}><section className="inspiration-modal config-modal publish-modal" role="dialog" aria-modal="true" aria-labelledby="publish-title" onMouseDown={(event) => event.stopPropagation()}><button type="button" className="modal-close" onClick={resetPublish} aria-label="关闭发布窗口"><X size={18}/></button><div className="config-heading"><span className="eyebrow">SHARE YOUR DESIGN</span><h2 id="publish-title">发布我的装修方案</h2><p>仅支持家居实景、装修效果图或户型图。上传后 AI 会自动初审，无关图片将被拒绝。</p></div>{publishError && <p className="publish-error" role="alert">{publishError}</p>}<div className="publish-form"><label className="publish-field">方案标题<input value={publishTitle} onChange={(event) => setPublishTitle(event.target.value)} maxLength={30} placeholder="例如：89㎡ 奶油风两居" /></label><label className="publish-field">风格分类<select value={publishStyle} onChange={(event) => setPublishStyle(event.target.value)}>{publishStyleOptions.map((style) => <option key={style} value={style}>{style}</option>)}</select></label><label className="publish-field">方案说明<textarea value={publishDescription} onChange={(event) => setPublishDescription(event.target.value)} rows={3} maxLength={200} placeholder="面积、户型亮点、使用材料等（选填）" /></label><div className="publish-image-area">{publishImage ? <img src={publishImage} alt="方案效果图预览" /> : <button type="button" className="publish-upload-button" disabled={publishing || reviewing} onClick={() => publishFileRef.current?.click()}>{publishing ? '图片处理中…' : reviewing ? 'AI 审查中…' : <><Upload size={16}/>上传效果图</>}</button>}{reviewing && publishImage && <span className="publish-reviewing">AI 正在识别图片内容…</span>}<input ref={publishFileRef} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void pickPublishImage(file); }} /></div><div className="modal-actions"><button type="button" className="modal-primary-button" disabled={publishing || reviewing || !publishTitle.trim() || !publishImage} onClick={submitPublish}>{reviewing ? '审查中…' : '发布到灵感广场'}</button></div></div></section></div>}
  </>;
}
