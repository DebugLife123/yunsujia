import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Box, FolderOpen, Layers3 } from 'lucide-react';
import { templates } from '../features/styleLibrary/inspirationTemplates';
import './LandingPage.css';

const asset = (name: string) => `/reference-design/${name}.webp`;
const fields = [
  { label: '户型图设计', title: '手上只有户型图，也能先看清整个家。', image: 'hero-interior', thumbs: ['bedroom', 'bathroom'], route: '/designer-plan', action: '从户型图开始' },
  { label: '无限画布', title: '参考图很多，先把它们放进同一个画面。', image: 'material-board', thumbs: ['hall', 'bedroom'], route: '/canvas', action: '进入画布' },
  { label: '风格灵感', title: '还没确定风格，先看看别人怎么住。', image: 'bedroom', thumbs: ['bathroom', 'hero-interior'], route: '/inspiration', action: '浏览灵感' },
];
const resources = [
  { title: '真实案例', image: 'consultation', route: '/cases' },
  { title: '材料与质感', image: 'material-board', route: '/materials' },
  { title: '预算试算', image: 'hall', route: '/budget' },
];

function Comparison() {
  const [position, setPosition] = useState(45);
  return <div className="ld-compare-panel">
    <div className="ld-compare-stage" style={{ '--compare-position': `${position}%` } as CSSProperties}>
      <img src={asset('floorplan-original')} alt="原始户型图" loading="lazy" decoding="async" />
      <div className="ld-compare-after"><img src={asset('floorplan-ai-render-aligned')} alt="户型材质渲染示例" loading="lazy" decoding="async" /></div>
      <span className="ld-compare-tag ld-tag-before">原始户型图</span>
      <span className="ld-compare-tag ld-tag-after">材质渲染</span>
      <div className="ld-compare-line" />
    </div>
    <input className="ld-compare-slider" type="range" min={10} max={90} value={position} aria-label="查看户型渲染前后对比" onChange={(event) => setPosition(Number(event.target.value))} />
  </div>;
}

export default function LandingPage() {
  const [activeField, setActiveField] = useState(0);
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const field = fields[activeField];
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % fields.length;
    else if (event.key === 'ArrowLeft') next = (index + fields.length - 1) % fields.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = fields.length - 1;
    else return;
    event.preventDefault();
    setActiveField(next);
    tabsRef.current[next]?.focus();
  };
  return <div className="landing-design">
    <section className="ld-hero" id="landing-top" aria-labelledby="ld-title">
      <div className="ld-shell ld-hero-content">
        <div className="ld-hero-copy-block">
          <h1 id="ld-title" className="ld-title">先看清空间，<br />再决定怎么住。</h1>
          <p className="ld-hero-line">上传户型图，核清布局，再逐房生成效果图。</p>
          <div className="ld-hero-actions">
            <Link className="ld-button ld-button-primary" to="/designer-plan">从户型图开始 <ArrowRight size={18} /></Link>
            <Link className="ld-button ld-button-glass" to="/cases">先看真实案例</Link>
          </div>
        </div>
        <figure className="ld-hero-demo">
          <div className="ld-demo-media"><img src={asset('hall')} alt="自然光下的住宅室内空间" fetchPriority="high" /></div>
        </figure>
      </div>
    </section>

    <nav className="ld-launchpad ld-shell" aria-label="设计快捷入口">
      {[{ icon: Layers3, title: '户型图设计', route: '/designer-plan' }, { icon: Box, title: '材料库', route: '/materials' }, { icon: FolderOpen, title: '我的项目', route: '/projects' }].map(({ icon: Icon, title, route }) => <Link key={route} to={route}><Icon size={22} strokeWidth={1.5} /><strong>{title}</strong><ArrowRight className="ld-launch-arrow" size={17} /></Link>)}
    </nav>

    <section className="ld-section ld-muted" id="landing-workflow" aria-labelledby="ld-fields-title">
      <div className="ld-shell">
        <div className="ld-heading"><h2 id="ld-fields-title">从一张图开始</h2></div>
        <div className="ld-tabs" role="tablist" aria-label="设计工作流">{fields.map((item, index) => <button key={item.label} id={`ld-field-tab-${index}`} ref={(node) => { tabsRef.current[index] = node; }} type="button" role="tab" aria-selected={activeField === index} aria-controls="ld-field-panel" tabIndex={activeField === index ? 0 : -1} onClick={() => setActiveField(index)} onKeyDown={(event) => onTabKey(event, index)}>{item.label}</button>)}</div>
        <div className="ld-field-layout" id="ld-field-panel" role="tabpanel" aria-labelledby={`ld-field-tab-${activeField}`} tabIndex={0}>
          <div className="ld-field-gallery" key={field.image}><img src={asset(field.image)} alt={field.label} loading="lazy" decoding="async" /><div className="ld-field-thumbs" aria-hidden="true">{field.thumbs.map((image) => <img key={image} src={asset(image)} alt="" loading="lazy" decoding="async" />)}</div></div>
          <div className="ld-field-copy"><h3>{field.title}</h3><Link className="ld-button ld-button-primary" to={field.route}>{field.action}<ArrowRight size={17} /></Link></div>
        </div>
      </div>
    </section>

    <section className="ld-section" aria-labelledby="ld-inspiration-title">
      <div className="ld-shell">
        <div className="ld-heading ld-heading-row"><h2 id="ld-inspiration-title">不同风格，同样热爱生活</h2><Link className="ld-text-link" to="/inspiration">浏览灵感 <ArrowRight size={17} /></Link></div>
        <div className="ld-scene-grid">{templates.slice(0, 3).map((template) => <Link className="ld-scene-card" to="/inspiration" key={template.id}><img src={template.thumbnail || template.image} alt={template.title} loading="lazy" decoding="async" /><div className="ld-scene-copy"><h3>{template.style}</h3></div><span className="ld-scene-arrow"><ArrowRight size={20} /></span></Link>)}</div>
      </div>
    </section>

    <section className="ld-section ld-dark" aria-labelledby="ld-compare-title">
      <div className="ld-shell">
        <div className="ld-heading"><h2 id="ld-compare-title">同一套房子，两种结果</h2></div>
        <Comparison />
        <div className="ld-compare-action"><Link className="ld-button ld-button-primary" to="/designer-plan">试试我的户型图 <ArrowRight size={17} /></Link></div>
      </div>
    </section>

    <section className="ld-section" aria-labelledby="ld-resources-title">
      <div className="ld-shell">
        <div className="ld-heading ld-heading-row"><h2 id="ld-resources-title">装修前，先把这些看清楚</h2></div>
        <div className="ld-resource-grid">{resources.map((item) => <Link className="ld-resource-card" to={item.route} key={item.title}><div className="ld-resource-image"><img src={asset(item.image)} alt={item.title} loading="lazy" decoding="async" /></div><div className="ld-resource-copy"><h3>{item.title}</h3><ArrowRight size={19} /></div></Link>)}</div>
      </div>
    </section>

    <footer className="ld-footer ld-shell">
      <div className="ld-footer-top">
        <div className="ld-footer-brand"><strong>云速佳</strong></div>
        <a href="#landing-top" className="ld-back-top">返回顶部 ↑</a>
      </div>
      <div className="ld-footer-columns">
        <nav className="ld-footer-col" aria-label="快速导航">
          <h3>快速导航</h3>
          <Link to="/projects">我的项目</Link>
          <Link to="/inspiration">风格灵感</Link>
          <Link to="/materials">材料库</Link>
          <Link to="/budget">装修预算</Link>
        </nav>
        <nav className="ld-footer-col" aria-label="法律政策">
          <h3>法律政策</h3>
          <Link to="/legal/user-agreement">用户服务协议</Link>
          <Link to="/legal/privacy-policy">隐私政策</Link>
          <Link to="/legal/refunds">退款与售后政策</Link>
        </nav>
        <section className="ld-footer-col ld-footer-contact" aria-label="联系我们">
          <h3>联系我们</h3>
          <a href="tel:15273469534">电话：15273469534</a>
          <a href="mailto:3140244005@qq.com">邮箱：3140244005@qq.com</a>
          <span>地址：衡阳市蒸湘区光辉街9号安发御温泉度假中心E栋1701-06室</span>
        </section>
      </div>
      <div className="ld-footer-legal">
        <span>© 2026 湖南省易装盟匠信息科技有限公司</span>
        <nav className="ld-footer-filings" aria-label="备案信息">
          <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">湘ICP备2026061493号-1</a>
          <a href="https://beian.mps.gov.cn/#/query/webSearch?code=43040802000261" target="_blank" rel="noopener noreferrer">湘公网安备43040802000261号</a>
        </nav>
      </div>
    </footer>
  </div>;
}
