import DesignerRun from './DesignerRun';
import {
  createDesignerProject,
  rememberedDesignerProject,
  forgetDesignerProject,
  rememberDesignerProject,
} from '../services/designerPlans';
import { takeInspirationPlan } from '../services/inspirationPlan';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { templates } from '../features/styleLibrary/inspirationTemplates';
import { catalogDirections } from '../features/styleLibrary/catalogDirections';
import './DesignerPlanPage.css';

const styles = [
  ...templates.map((t) => ({
    id: t.id,
    key: t.styleKey,
    name: t.style,
    image: t.thumbnail || t.image,
    note: t.prompt || t.analysis,
  })),
  ...Object.entries(catalogDirections)
    .filter(([key]) => !templates.some((t) => t.styleKey === key))
    .map(([id, [name, note]]) => ({ id, key: id, name, image: '', note })),
];
function fileFromDataUrl(data: string, name: string) {
  const comma = data.indexOf(',');
  const header = comma >= 0 ? data.slice(0, comma) : '';
  const type = /^data:([^;]+)/.exec(header)?.[1] || 'image/jpeg';
  const binary = atob(comma >= 0 ? data.slice(comma + 1) : data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new File([bytes], name || '户型图.jpg', { type });
}
export default function DesignerPlanPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const initialParams = new URLSearchParams(location.search);
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState(''),
    [error, setError] = useState('');
  const [brief, setBrief] = useState('');
  const [styleId, setStyle] = useState(styles[0].id);
  const [liveId, setLiveId] = useState(() => (initialParams.has('upload') ? null : rememberedDesignerProject())),
    [starting, setStarting] = useState(false);
  const startLock = useRef(false);
  const consumedUpload = useRef('');
  async function start() {
    if (!file || startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setError('');
    try {
      const styleNote = [style.note, brief ? `灵感作品参考：${brief}` : ''].filter(Boolean).join('\n');
      setLiveId(await createDesignerProject(file, style.name, styleNote));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }
  const style = styles.find((s) => s.id === styleId) ?? styles[0];
  useEffect(() => {
    if (liveId) rememberDesignerProject(liveId);
  }, [liveId]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const token = params.get('upload');
    if (!token || consumedUpload.current === token) return;
    consumedUpload.current = token;
    const prepared = takeInspirationPlan(token);
    if (!prepared) {
      setError('图纸已失效，请重新从灵感广场选择作品。');
      return;
    }
    const templateId = params.get('template');
    const styleKey = params.get('styleKey');
    const styleName = params.get('styleName');
    const matched = styles.find((s) => s.id === templateId)
      ?? styles.find((s) => s.key === styleKey)
      ?? styles.find((s) => s.id === styleKey)
      ?? styles.find((s) => s.name === styleName);
    if (matched) setStyle(matched.id);
    setBrief(params.get('brief') || '');
    try {
      choose(fileFromDataUrl(prepared.data, prepared.name || '户型图.jpg'));
      navigate('/designer-plan', { replace: true });
    } catch {
      setError('灵感图纸读取失败，请重新选择。');
    }
  }, [location.search, navigate]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  function choose(f?: File) {
    if (!f) return;
    if (!['image/png', 'image/jpeg'].includes(f.type) || f.size > 24 * 1024 * 1024) {
      setError('请选择 24 MB 以内的 JPG 或 PNG 图片。');
      return;
    }
    setError('');
    setUrl(URL.createObjectURL(f));
    setFile(f);
  }
  function reset() {
    forgetDesignerProject();
    setLiveId(null);
    setUrl('');
    setFile(null);
    setBrief('');
    setError('');
  }
  return (
    <DesignerRun
      key={liveId || 'upload'}
      id={liveId}
      reset={reset}
      desk={{
        file,
        preview: url,
        error,
        busy: starting,
        styles,
        style,
        choose,
        select: setStyle,
        start: () => void start(),
        invalid: () => {
          setUrl('');
          setFile(null);
          setError('无法读取这张图片，请重新导出 PNG 或 JPG。');
        },
      }}
    />
  );
}
