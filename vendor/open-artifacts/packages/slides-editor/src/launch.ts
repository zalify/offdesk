/** Negotiate the session in parallel with downloading the editor. */
import '@openartifactsai/runtime/legacy-storage';
import { shellOrigin } from '@openartifactsai/runtime';
import { loadLanguage, uiText } from './i18n/locale.ts';
import { openingFiles } from './lib/opening.ts';
import { startSession } from './services/session.ts';

const normal = window.parent === window || shellOrigin();
const card = new URLSearchParams(location.search).has('open_artifacts_card');
if (normal && !card && !location.hash.startsWith('#view-') && !document.documentElement.hasAttribute('data-frame-capture')) {
  const end = () => {
    openingFiles.close();
    document.removeEventListener('visibilitychange', end);
    window.removeEventListener('pagehide', end);
  };
  document.addEventListener('visibilitychange', end);
  window.addEventListener('pagehide', end);
  void startSession().then(({ artifact }) => openingFiles.start(artifact)).catch(end);
}

void loadLanguage().then(() => import('./main.tsx')).catch(() => {
  const root = document.getElementById('root');
  if (!root) return;
  const retry = document.createElement('button');
  retry.textContent = uiText('Reload presentation');
  retry.onclick = () => location.reload();
  root.replaceChildren(retry);
});
