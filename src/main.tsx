import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { resolveSignageRouteDc } from './config/appConfig';
import { registerServiceWorker } from './pwa/registerServiceWorker';
import { SignagePlayerApp } from './signage/SignagePlayerApp';
import './index.css';

registerServiceWorker();

const signageDcId = resolveSignageRouteDc(window.location.pathname);
if (signageDcId) {
  document.title = `TM Spotlight Signage — DC ${signageDcId}`;
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    {signageDcId ? <SignagePlayerApp dcId={signageDcId} /> : <App />}
  </StrictMode>,
);
