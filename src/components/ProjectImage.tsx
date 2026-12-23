import { useEffect, useRef, useState } from 'react';
import { readProjectImage } from '../services/designerImages';

export default function ProjectImage({ src, alt }: { src: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [resolved, setResolved] = useState<{ path: string; url: string }>();
  const secured = src.startsWith('/api/v1/projects/');
  useEffect(() => {
    if (!secured || !ref.current) return;
    let active = true, url = '';
    const load = () => void readProjectImage(src).then(blob => {
      if (active) { url = URL.createObjectURL(blob); setResolved({ path: src, url }); }
    }).catch(() => { /* The accessible image label remains visible. */ });
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); load(); }
    }, { rootMargin: '180px' });
    if (observer) observer.observe(ref.current); else load();
    return () => { active = false; observer?.disconnect(); if (url) URL.revokeObjectURL(url); };
  }, [secured, src]);
  return <img ref={ref} src={secured ? (resolved?.path === src ? resolved.url : undefined) : src} alt={alt} loading="lazy" decoding="async" />;
}
