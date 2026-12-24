import DesignerRun from './DesignerRun';
import {
  createDesignerProject,
  rememberedDesignerProject,
  forgetDesignerProject,
  rememberDesignerProject,
} from '../services/designerPlans';
import { useEffect, useRef, useState } from 'react';
import { templates } from '../features/styleLibrary/inspirationTemplates';
import { catalogDirections } from '../features/styleLibrary/catalogDirections';
import './DesignerPlanPage.css';

const styles = [
  ...templates.map((t) => ({
    id: t.id,
    name: t.style,
    image: t.thumbnail || t.image,
    note: t.prompt || t.analysis,
  })),
  ...Object.entries(catalogDirections)
    .filter(([key]) => !templates.some((t) => t.styleKey === key))
    .map(([id, [name, note]]) => ({ id, name, image: '', note })),
];
export default function DesignerPlanPage() {
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState(''),
    [error, setError] = useState('');
  const [styleId, setStyle] = useState(styles[0].id);
  const [liveId, setLiveId] = useState(rememberedDesignerProject),
    [starting, setStarting] = useState(false);
  const startLock = useRef(false);
  async function start() {
    if (!file || startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setError('');
    try {
      setLiveId(await createDesignerProject(file, style.name, style.note));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }
  const style = styles.find((s) => s.id === styleId)!;
  useEffect(() => {
    if (liveId) rememberDesignerProject(liveId);
  }, [liveId]);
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
