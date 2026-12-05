import {cloudEnabled,setupCloudReader} from './api/cloud';
import {CloudLogin} from './components/CloudLogin';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

if ('serviceWorker' in navigator) {
  if (cloudEnabled) setupCloudReader();
  void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'local-media-worker.js').catch(console.error)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {cloudEnabled && <CloudLogin/>}
  </StrictMode>,
)
