import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { initPWAListeners } from './lib/pwa';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  initPWAListeners();
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(<App />);
