import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { App } from './app';
import { TerminalSearchAddon } from './terminal-search-addon';
import './style.css';

function createTerminal() {
  const terminal = new Terminal({ scrollback: 10000, allowTransparency: false, convertEol: false });
  const fit = new FitAddon();
  const search = new TerminalSearchAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(search);
  return { terminal, fit, search };
}

// Connections are opened by user actions, never by render or effect setup.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App api={window.uterminal} createTerminal={createTerminal} />
  </StrictMode>
);
