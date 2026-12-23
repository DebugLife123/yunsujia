import { useState, type CSSProperties, type SyntheticEvent } from 'react';

type Props = {
  src: string;
  alt: string;
  className?: string;
  style?: CSSProperties;
  onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void;
};

export function StudioImage({ src, alt, className, style, onLoad }: Props) {
  const [failedSrc, setFailedSrc] = useState('');
  if (failedSrc === src) {
    return <span className="ais-image-failed" role="img" aria-label={`${alt}，图片加载失败`} style={style}>
      <strong>图片暂时无法加载</strong>
      <small>请检查网络或稍后重新生成</small>
    </span>;
  }
  return <img className={className} style={style} src={src} alt={alt} onLoad={onLoad} onError={() => setFailedSrc(src)} />;
}
