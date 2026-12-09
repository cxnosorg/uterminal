import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SettingsApp } from './settings-app';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SettingsApp api={window.uterminalSettings} />
  </StrictMode>
);
