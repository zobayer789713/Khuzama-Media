import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { initPWAListeners, markSWReady } from './lib/pwa';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  initPWAListeners();
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration?.active || registration?.waiting || registration?.installing) {
        markSWReady();
      }
    },
    onOfflineReady() {
      markSWReady();
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
