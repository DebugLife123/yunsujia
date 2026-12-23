import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import './CanvasPage.css';

// Keep the CAD runtime and its CSS isolated from the main SPA. One live editor owns
// the project snapshot; switching projects inside it must not remount the iframe.
export default function CanvasPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const active = useRef(id);
  const url = (project?: string) => '/canvas-workbench/index.html' + (project ? '?projectId=' + encodeURIComponent(project) : '');
  const [src, setSrc] = useState(() => url(id));
  useEffect(() => {
    if (active.current !== id) { active.current = id; setSrc(url(id)); }
  }, [id]);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'ysj:canvas-exit') { navigate('/'); return; }
      const projectId = event.data?.projectId;
      if (event.data?.type !== 'ysj:canvas-project' || typeof projectId !== 'string' || !/^[\w-]{1,128}$/.test(projectId)) return;
      active.current = projectId;
      if (id !== projectId) navigate('/canvas/' + projectId + location.search, { replace: !id });
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [id, location.search, navigate]);
  return <div className="canvas-project-page"><iframe title="全屋设计画布工作台" ref={frame} src={src} style={{width:'100%',height:'100%',border:0,display:'block'}} /></div>;
}
