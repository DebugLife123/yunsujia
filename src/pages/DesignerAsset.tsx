import { useEffect, useState } from 'react';
import { readDesignerImage } from '../services/designerImages';
import { endpoint } from '../services/designerPlans';

export default function Asset({
  path,
  alt,
  download,
  children,
}: {
  path: string;
  alt: string;
  download?: string;
  children?: (src: string) => React.ReactNode;
}) {
  const [src, setSrc] = useState(''),
    [failed, setFailed] = useState(false), [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    async function load() {
      try {
        const blob = await readDesignerImage(endpoint + path);
        if (!controller.signal.aborted) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    setSrc(''); setFailed(false);
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, attempt]);
  if (!src || failed)
    return (
      <small>
        {alt} · {failed ? (alt ? <button type="button" onClick={() => retry(n => n + 1)}>读取失败，重试</button> : '读取失败') : '读取中'}
      </small>
    );
  return (
    <>
      {children ? children(src) : <img className="dp-result" src={src} alt={alt} onError={() => setFailed(true)} />}
      {download && (
        <a className="dp-download" href={src} download={download}>
          下载当前图
        </a>
      )}
    </>
  );
}
