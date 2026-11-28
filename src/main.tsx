import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// PWA service worker — registered only over http(s), skipped on file://
if (import.meta.env.PROD && import.meta.env.VITE_LUNA_DESKTOP !== 'true' && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service worker registration skipped:', err.message);
    });
  });
}
