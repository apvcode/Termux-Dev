import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ComputerUseOverlay } from './components/ComputerUseOverlay';
import { initDisplayPrefs } from './utils/displayPrefs';
import './styles/global.css';

initDisplayPrefs();

const isCuOverlay =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('cu-overlay');

// Suppress the native WebView "Back / Forward / Stop / Reload" context menu,
// while preserving Cut/Copy/Paste inside text inputs and custom React context menus.
document.addEventListener('contextmenu', (e) => {
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'TEXTAREA' ||
      target.isContentEditable ||
      (target.tagName === 'INPUT' &&
        /^(text|search|url|email|password|tel|number)$/i.test(
          (target as HTMLInputElement).type || 'text',
        )))
  ) {
    return;
  }
  e.preventDefault();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isCuOverlay ? <ComputerUseOverlay /> : <App />}</StrictMode>,
);
