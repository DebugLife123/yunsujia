import type { ReactNode } from 'react';
import heroImage from '../assets/generated/hero-home.png';
import '../pages/LoginPage.css';

export default function AuthPageLayout({ children }: { children: ReactNode }) {
  const platformName = '云速佳';
  return (
    <div className="auth-page">
      <section className="auth-visual" aria-label="云速佳空间灵感">
        <img src={heroImage} alt="明亮自然的家居空间" />
        <div className="auth-visual-shade" />
        <div className="auth-visual-copy">
          <span className="auth-kicker">YUN SU JIA · HOME STUDIO</span>
          <h1>把想象，落成一处好住的家。</h1>
        </div>
      </section>
      <section className="auth-panel">
        <div className="auth-brand"><span className="auth-brand-mark">{platformName.slice(0, 1)}</span><span><strong>{platformName}</strong><small>DESIGN WITH EASE</small></span></div>
        {children}
      </section>
    </div>
  );
}
