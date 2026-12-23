import { useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

function destination(path: string) {
  if (path === '/') return 'home';
  if (/^\/(?:workspace|designer-plan)\/?$/.test(path)) return 'workspace';
  if (/^\/canvas(?:\/|$)/.test(path)) return 'canvas';
  return null;
}

// First paint is handled by index.html. Query changes and canvas project IDs stay in the same view.
export default function BrandTransition({ authenticated, role }: { authenticated: boolean; role: string }) {
  const { pathname } = useLocation();
  const previous = useRef({ pathname, authenticated });
  const loginPending = useRef(false);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { pathname, authenticated };
    if (!authenticated) loginPending.current = false;
    else if (!before.authenticated) loginPending.current = true;
    const to = destination(pathname);
    if (/\/login(?:\/|$)/.test(pathname) || (to && (authenticated ? role !== 'consumer' : to !== 'home'))) return;
    if (!loginPending.current && (!to || to === destination(before.pathname))) return;
    loginPending.current = false;
    const splash = document.getElementById('jyz-transition');
    if (!splash) return;
    // Coalesce an immediate redirect (e.g. cold demo login) with the intro already on screen.
    if (splash.getAnimations().some(a => a.playState === 'running')) return;
    splash.classList.remove('jyz-playing');
    void splash.offsetWidth;
    splash.classList.add('jyz-playing');
  }, [pathname, authenticated, role]);
  return null;
}
