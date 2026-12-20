import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Disable right-click context menu and common DevTools shortcuts
const blockContextMenu = (e: MouseEvent) => {
  e.preventDefault();
};

const blockDevToolsShortcuts = (e: KeyboardEvent) => {
  const key = (e.key || '').toLowerCase();
  const isF12 = e.key === 'F12' || e.code === 'F12' || e.keyCode === 123;
  const isWinDevTools = e.ctrlKey && e.shiftKey && ['i', 'j', 'c', 'k'].includes(key);
  const isMacDevTools = e.metaKey && e.altKey && ['i', 'j', 'c', 'k', 'u'].includes(key);
  const isViewSource = (e.ctrlKey || e.metaKey) && !e.shiftKey && key === 'u';

  if (isF12 || isWinDevTools || isMacDevTools || isViewSource) {
    e.preventDefault();
    e.stopPropagation();
  }
};

document.addEventListener('contextmenu', blockContextMenu, true);
window.addEventListener('keydown', blockDevToolsShortcuts, true);

createRoot(document.getElementById('root')!).render(<App />);

