import test from 'node:test';
import assert from 'node:assert/strict';
import { StrictMode, act, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';
import { SessionStore, type TerminalFactory } from '../ui/session-store';
import { App } from '../ui/app';
import { ConnectionEditor } from '../ui/components/connection-editor';
import { SettingsApp } from '../ui/settings-app';
import type { SessionEvent, TelnetLaunch, UiConnection, UiSettings, UTerminalApi } from '../shared/ipc';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  innerWidth: 1000,
  innerHeight: 700,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  ResizeObserver: class {
    observe() { }
    disconnect() { }
  },
  IS_REACT_ACT_ENVIRONMENT: true,
  confirm: () => true
});
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
dom.window.HTMLElement.prototype.scrollIntoView = function () { };
dom.window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
dom.window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};

function fixture() {
  const connections = [
    {
      id: 'saved',
      kind: 'ssh',
      name: 'Server',
      group: 'Default',
      host: 'localhost',
      port: 22,
      username: 'test',
      hasPassword: false
    }
  ] as UiConnection[];
  let settings: UiSettings = {
    theme: 'system',
    terminalColorScheme: 'auto',
    terminalPalette: 'gnome',
    fontFamily: 'monospace',
    fontSize: 14,
    cursorStyle: 'block',
    cursorBlink: true,
    effectiveTheme: 'light',
    platform: 'darwin'
  };
  const sessions = new Set<(event: SessionEvent) => void>();
  const settingEvents = new Set<(value: UiSettings) => void>();
  const connectionEvents = new Set<(value: UiConnection[]) => void>();
  const auth = new Set<(value: { requestId: string; sessionId: string; prompt: string }) => void>();
  const authCancel = new Set<(id: string) => void>();
  const commands = new Set<(value: string) => void>();
  const consoleEvents = new Set<() => void>();
  const pendingConsoles: TelnetLaunch[] = [];
  const closed: string[] = [],
    ready: string[] = [],
    opened: Array<string | TelnetLaunch> = [],
    sent: string[][] = [];
  const answers: string[][] = [],
    patches: unknown[] = [],
    saved: unknown[] = [];
  const emit = (event: SessionEvent) => {
    for (const callback of sessions) callback(event);
  };
  const listen = <T,>(set: Set<(value: T) => void>, cb: (value: T) => void) => {
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  };
  const api: UTerminalApi = {
    readClipboard: async () => 'clipboard text',
    writeClipboard: async () => { },
    init: async () => ({ connections, settings, version: '1.0.0' }),
    openSession: async (connectionId) => {
      opened.push(connectionId);
      if (typeof connectionId !== 'string') {
        return {
          id: 'session-' + opened.length,
          connectionId: null,
          launch: connectionId,
          title: connectionId.title,
          kind: 'telnet'
        };
      }
      return {
        id: 'session-' + opened.length,
        connectionId,
        launch: { type: 'connection', connectionId },
        title: 'Server',
        kind: 'ssh'
      };
    },
    takeConsoleLaunches: async () => pendingConsoles.splice(0),
    closeSession: async (id) => {
      closed.push(id);
    },
    readySession: async (id) => {
      ready.push(id);
    },
    sendInput: (id, data) => {
      sent.push([id, data]);
    },
    resize: () => { },
    saveConnection: async (value) => {
      saved.push(value);
      return { ...connections[0], ...value };
    },
    deleteConnection: async () => { },
    updateSettings: async (value) => {
      patches.push(value);
      settings = { ...settings, ...value };
      for (const callback of settingEvents) callback(settings);
      return settings;
    },
    openSettings: async () => { },
    toggleMaximize: async () => { },
    chooseIdentityFile: async () => null,
    listSerial: async () => [{ path: '/dev/cu.test', manufacturer: 'Test' }],
    listRemote: async (_id, path) => ({
      path: !path || path === '.' ? '/home/test' : path,
      files: [{ name: 'file.txt', path: '/home/test/file.txt', isDirectory: false, isSymlink: false, size: 42 }]
    }),
    mkdirRemote: async () => { },
    deleteRemote: async () => { },
    uploadFile: async () => ({ path: '/', files: [] }),
    download: async () => '/local/file.txt',
    cancelTransfer: async () => { },
    respondAuth: (id, value) => {
      answers.push([id, value]);
    },
    onSessions: (cb) => listen(sessions, cb),
    onConsoleLaunch: (cb) => listen(consoleEvents, cb),
    onSettings: (cb) => listen(settingEvents, cb),
    onConnections: (cb) => listen(connectionEvents, cb),
    onAuth: (cb) => listen(auth, cb),
    onAuthCancel: (cb) => listen(authCancel, cb),
    onCommand: (cb) => listen(commands, cb)
  };
  const terminals: Array<{
    output: unknown[];
    disposed: number;
    openCount: number;
    options: Record<string, unknown>;
    input: (data: string) => void;
    element?: HTMLElement;
    key?: (event: KeyboardEvent) => boolean;
    searches: string[][];
  }> = [];
  const createTerminal: TerminalFactory = () => {
    const state = {
      output: [] as unknown[],
      disposed: 0,
      openCount: 0,
      options: {},
      input: (_data: string) => { },
      element: undefined as HTMLElement | undefined,
      key: undefined as ((event: KeyboardEvent) => boolean) | undefined,
      searches: [] as string[][]
    };
    terminals.push(state);
    return {
      terminal: {
        options: state.options,
        parser: { registerOscHandler: () => ({ dispose() { } }) },
        cols: 80,
        rows: 24,
        get element() {
          return state.element;
        },
        open: (element: HTMLElement) => {
          state.openCount++;
          state.element = document.createElement('div');
          state.element.className = 'xterm';
          state.element.tabIndex = -1;
          element.append(state.element);
        },
        onData: (cb: (data: string) => void) => {
          state.input = cb;
          return { dispose() { } };
        },
        write: (data: unknown) => {
          state.output.push(data);
        },
        dispose: () => {
          state.disposed++;
        },
        attachCustomKeyEventHandler: (cb: (event: KeyboardEvent) => boolean) => {
          state.key = cb;
        },
        focus: () => state.element?.focus(),
        hasSelection: () => false,
        getSelection: () => '',
        clearSelection() { },
        selectAll() { },
        paste() { },
        clear() { },
        reset() { }
      } as unknown as ReturnType<TerminalFactory>['terminal'],
      fit: { fit() { } } as ReturnType<TerminalFactory>['fit'],
      search: {
        find: (pattern, direction, showResult) => {
          state.searches.push([direction, pattern.source, pattern.flags]);
          showResult(pattern.test('match'));
        },
        clear: () => { state.searches.push(['clear']); }
      }
    };
  };
  return {
    api,
    createTerminal,
    terminals,
    connections,
    emit,
    sessions,
    settingEvents,
    connectionEvents,
    auth,
    authCancel,
    commands,
    pendingConsoles,
    emitConsole: (...launches: TelnetLaunch[]) => {
      pendingConsoles.push(...launches);
      for (const callback of consoleEvents) callback();
    },
    closed,
    ready,
    opened,
    sent,
    answers,
    patches,
    saved,
    settingsApi: { initSettings: async () => settings, updateSettings: api.updateSettings, onSettings: api.onSettings }
  };
}

test('same connection opens independent sessions; output does not notify React', async () => {
  const f = fixture();
  const errors: unknown[] = [];
  const store = new SessionStore(f.api, f.createTerminal, (e) => errors.push(e));
  try {
    const first = await store.open('saved'),
      second = await store.open('saved');
    assert.notEqual(first.id, second.id);
    assert.notEqual(first.terminal, second.terminal);
    assert.equal(store.getSnapshot().tabs.length, 2);
    let renders = 0;
    store.subscribe(() => renders++);
    store.event({ id: first.id, event: 'data', value: 'first output' });
    assert.deepEqual(f.terminals[0].output, ['first output']);
    assert.deepEqual(f.terminals[1].output, []);
    assert.equal(renders, 0);
    await store.ready(first);
    await store.ready(first);
    assert.deepEqual(f.ready, [first.id]);
    await store.close(first);
    store.event({ id: second.id, event: 'status', value: 'Connected' });
    f.terminals[1].input('ls\r');
    assert.deepEqual(f.sent, [[second.id, 'ls\r']]);
    assert.equal(f.terminals[0].disposed, 1);
    assert.equal(f.terminals[1].disposed, 0);
    assert.deepEqual(errors, []);
  } finally {
    store.dispose();
  }
});

test('React snapshots are cached, immutable and detached from session handles', async () => {
  const f = fixture();
  const store = new SessionStore(f.api, f.createTerminal, (error) => {
    throw error;
  });
  try {
    const runtime = await store.open('saved');
    const before = store.getSnapshot();
    assert.equal(store.getSnapshot(), before);
    assert.ok(Object.isFrozen(before));
    assert.ok(Object.isFrozen(before.tabs));
    assert.ok(Object.isFrozen(before.tabs[0]));
    assert.equal('terminal' in before.tabs[0], false);
    store.event({ id: runtime.id, event: 'status', value: 'Connected' });
    assert.equal(before.tabs[0].status, 'Connecting');
    assert.equal(store.getSnapshot().tabs[0].status, 'Connected');
    store.event({
      id: runtime.id,
      event: 'progress',
      value: { direction: 'upload', name: 'file', done: 1, total: 10 }
    });
    const progress = store.getSnapshot().tabs[0].transfer!;
    assert.ok(Object.isFrozen(progress));
    store.event({
      id: runtime.id,
      event: 'progress',
      value: { direction: 'upload', name: 'file', done: 5, total: 10 }
    });
    assert.equal(progress.done, 1);
    const latest = store.getSnapshot();
    store.select('does-not-exist');
    assert.equal(store.getSnapshot(), latest);
  } finally {
    store.dispose();
  }
});

test('reconnect preserves React key, terminal and ordering while replacing session id', async () => {
  const f = fixture();
  const store = new SessionStore(f.api, f.createTerminal, (e) => {
    throw e;
  });
  try {
    const first = await store.open('saved'),
      second = await store.open('saved');
    const key = first.key,
      terminal = first.terminal,
      oldId = first.id;
    store.select(key);
    store.event({ id: oldId, event: 'status', value: 'Disconnected' });
    await store.reconnect(first);
    assert.notEqual(first.id, oldId);
    assert.equal(first.key, key);
    assert.equal(first.terminal, terminal);
    assert.equal(store.getSnapshot().selected, key);
    assert.deepEqual(
      store.getSnapshot().tabs.map((t) => t.key),
      [key, second.key]
    );
    store.event({ id: oldId, event: 'data', value: 'stale' });
    store.event({ id: first.id, event: 'data', value: 'new' });
    assert.equal(f.terminals[0].output.includes('stale'), false);
    assert.equal(f.terminals[0].output.at(-1), 'new');
  } finally {
    store.dispose();
  }
});

test('tabs can be reordered without changing selection', async () => {
  const f = fixture();
  const store = new SessionStore(f.api, f.createTerminal, (error) => {
    throw error;
  });
  try {
    const first = await store.open('saved'),
      second = await store.open('saved'),
      third = await store.open('saved');
    store.select(second.key);
    store.reorder(third.key, first.key, 'before');
    assert.deepEqual(
      store.getSnapshot().tabs.map((tab) => tab.key),
      [third.key, first.key, second.key]
    );
    assert.equal(store.getSnapshot().selected, second.key);
    store.reorder(first.key, second.key, 'after');
    assert.deepEqual(
      store.getSnapshot().tabs.map((tab) => tab.key),
      [third.key, second.key, first.key]
    );
  } finally {
    store.dispose();
  }
});

test('effect replay retains sessions, genuine unmount closes them', async () => {
  const f = fixture();
  const store = new SessionStore(f.api, f.createTerminal, (e) => {
    throw e;
  });
  const release = store.retain();
  const tab = await store.open('saved');
  release();
  const releaseAgain = store.retain();
  await Promise.resolve();
  assert.equal(f.terminals[0].disposed, 0);
  assert.equal(store.getRuntime(tab.key), tab);
  assert.equal(store.getSnapshot().tabs[0].key, tab.key);
  releaseAgain();
  await Promise.resolve();
  assert.equal(f.terminals[0].disposed, 1);
  assert.deepEqual(f.closed, [tab.id]);
});

test('session returned after disposal is closed without creating a terminal', async () => {
  const f = fixture();
  let resolve!: (value: Awaited<ReturnType<UTerminalApi['openSession']>>) => void;
  const info = await f.api.openSession('saved');
  f.api.openSession = () =>
    new Promise((done) => {
      resolve = done;
    });
  const store = new SessionStore(f.api, f.createTerminal, (e) => {
    throw e;
  });
  const opening = store.open('saved');
  store.dispose();
  resolve(info);
  await opening;
  assert.equal(f.terminals.length, 0);
  assert.deepEqual(f.closed, [info.id]);
});

async function mount(node: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<StrictMode>{node}</StrictMode>);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    }
  };
}

test('GNS3 consoles pick up startup requests, focus matching nodes, and reconnect in place', async () => {
  const f = fixture();
  const first: TelnetLaunch = {
    type: 'telnet', host: 'localhost', port: 5001, title: 'R1', projectId: 'project-a', nodeId: 'node-1'
  };
  const second = { ...first, port: 5002, projectId: 'project-b' };
  f.pendingConsoles.push(first);
  const app = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    assert.deepEqual(f.opened, [first]);
    const tabSelector = '.tab-bar [role="tab"]';
    const firstTab = app.container.querySelector(tabSelector);
    assert.ok(firstTab);

    await act(async () => f.emitConsole(second, second));
    assert.deepEqual(f.opened, [first, second]);
    assert.equal(firstTab.getAttribute('aria-selected'), 'false');

    await act(async () => f.emitConsole(first));
    assert.deepEqual(f.opened, [first, second]);
    assert.equal(firstTab.getAttribute('aria-selected'), 'true');

    await act(async () => f.emit({ id: 'session-1', event: 'status', value: 'Connected' }));
    const moved = { ...first, port: 5010, title: 'Core Router' };
    await act(async () => f.emitConsole(moved));
    assert.deepEqual(f.opened, [first, second, moved]);
    assert.deepEqual(f.closed, ['session-1']);
    assert.equal(app.container.querySelector(tabSelector), firstTab);
    assert.match(firstTab.textContent, /Core Router/);

    await act(async () => f.emit({ id: 'session-3', event: 'status', value: 'Disconnected' }));
    await act(async () => f.emitConsole(moved));
    assert.deepEqual(f.opened, [first, second, moved, moved]);
    assert.equal(f.terminals.length, 2);
    assert.equal(f.terminals[0].openCount, 1);
    assert.equal(app.container.querySelectorAll(tabSelector).length, 2);
    assert.deepEqual(f.saved, []);
  } finally {
    await app.unmount();
  }
});

async function click(element: Element | null) {
  assert.ok(element, 'click target exists');
  await act(async () => {
    element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  });
}
async function choose(element: HTMLSelectElement, value: string) {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
}

async function typeInto(element: HTMLInputElement, value: string) {
  assert.ok(element);
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}

test('dragging tabs onto either neighbor or the empty end reorders the tab strip', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  const data = new Map<string, string>();
  const dataTransfer = { setData: data.set.bind(data), getData: data.get.bind(data) };
  const drag = async (target: Element, type: string, clientX: number) => {
    const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    await act(async () => target.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const order = () => [...view.container.querySelectorAll('.tab-select')].map((tab) => tab.id);
  try {
    const connection = view.container.querySelector('.connection-item');
    await click(connection);
    await click(connection);
    await click(connection);
    const bar = view.container.querySelector('.tab-bar')!;
    const [first, second, third] = Array.from(bar.children);
    for (const tab of [first, second, third]) {
      tab.getBoundingClientRect = () =>
        new dom.window.DOMRect(8 + 104 * Array.from(bar.children).indexOf(tab), 0, 100, 38);
    }
    const [firstId, secondId, thirdId] = order();

    await drag(first, 'dragstart', 70);
    assert.equal(await drag(second, 'dragover', 125), true);
    await drag(second, 'drop', 125);
    assert.deepEqual(order(), [secondId, firstId, thirdId]);

    await drag(first, 'dragstart', 150);
    assert.equal(await drag(second, 'dragover', 90), true);
    await drag(second, 'drop', 90);
    assert.deepEqual(order(), [firstId, secondId, thirdId]);

    await drag(first, 'dragstart', 70);
    assert.equal(await drag(bar, 'dragover', 350), true);
    assert.ok(third.classList.contains('drop-after'));
    await drag(bar, 'drop', 350);
    assert.deepEqual(order(), [secondId, thirdId, firstId]);
    assert.equal(bar.querySelector('[aria-selected="true"]')?.id, thirdId);
    assert.equal(bar.querySelector('.dragging, .drop-before, .drop-after'), null);
  } finally {
    await view.unmount();
  }
});

test('terminal search shortcuts intercept input and route searches to the active session', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  const press = async (target: Element, key: string, modifiers: KeyboardEventInit = {}) => {
    const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers });
    await act(async () => target.dispatchEvent(event));
    return event.defaultPrevented;
  };
  const searchInput = () => view.container.querySelector<HTMLInputElement>('.terminal-search input');
  try {
    await click(view.container.querySelector('.connection-item'));
    await click(view.container.querySelector('.connection-item'));
    const [first, second] = f.terminals;
    let terminalKeydowns = 0;
    second.element!.addEventListener('keydown', () => terminalKeydowns++);
    assert.equal(await press(second.element!, 'f', { ctrlKey: true }), false);
    assert.equal(await press(second.element!, 'f', { metaKey: true }), true);
    assert.equal(terminalKeydowns, 1);
    const input = searchInput()!;
    assert.equal(document.activeElement, input);
    await typeInto(input, 'missing');
    assert.equal(view.container.querySelector('.terminal-search [role="status"]')?.textContent, 'No matches');
    await typeInto(input, 'match');
    await press(input, 'Enter');
    await press(input, 'Enter', { shiftKey: true });
    assert.deepEqual(first.searches, []);
    assert.deepEqual(second.searches, [
      ['query', 'missing', 'giu'],
      ['query', 'match', 'giu'],
      ['next', 'match', 'giu'],
      ['previous', 'match', 'giu']
    ]);
    const matchCase = view.container.querySelector('[aria-label="Match case"]');
    const regex = view.container.querySelector('[aria-label="Use regular expression"]');
    await click(matchCase);
    assert.equal(matchCase?.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(second.searches.at(-1), ['query', 'match', 'gu']);
    await typeInto(input, '^m.*h$');
    assert.deepEqual(second.searches.at(-1), ['query', '\\^m\\.\\*h\\$', 'gu']);
    await click(regex);
    assert.equal(regex?.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(second.searches.at(-1), ['query', '^m.*h$', 'gu']);
    await typeInto(input, '[');
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(view.container.querySelector('.terminal-search [role="status"]')?.textContent, 'Invalid regular expression');
    assert.deepEqual(second.searches.at(-1), ['clear']);
    await typeInto(input, '^match$');
    assert.equal(input.getAttribute('aria-invalid'), null);
    assert.deepEqual(second.searches.at(-1), ['query', '^match$', 'gu']);
    assert.equal(await press(input, 'Escape'), true);
    assert.equal(searchInput(), null);
    assert.equal(document.activeElement, second.element);
    assert.deepEqual(second.searches.at(-1), ['clear']);

    await click(view.container.querySelector('.tab-select'));
    for (const platform of ['win32', 'linux'] as const) {
      await act(async () => {
        const settings = await f.settingsApi.initSettings();
        for (const onSettings of f.settingEvents) onSettings({ ...settings, platform });
      });
      assert.equal(await press(first.element!, 'F', { ctrlKey: true, shiftKey: true }), false);
      assert.equal(searchInput(), null);
      assert.equal(await press(first.element!, 'f', { ctrlKey: true }), true);
      assert.equal(document.activeElement, searchInput());
      await press(searchInput()!, 'Escape');
    }
  } finally {
    await view.unmount();
  }
});

test('the search button beside the theme switch opens and focuses search for the selected terminal', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    const button = view.container.querySelector<HTMLButtonElement>('.sidebar-footer #terminal-search-button')!;
    const searchInput = () => view.container.querySelector<HTMLInputElement>('.terminal-search input');
    assert.equal(button.previousElementSibling?.id, 'theme-button');
    assert.equal(button.disabled, true);
    await click(view.container.querySelector('.connection-item'));
    await click(view.container.querySelector('.connection-item'));
    assert.equal(button.disabled, false);

    await click(button);
    const input = searchInput()!;
    assert.equal(document.activeElement, input);
    await typeInto(input, 'match');
    assert.deepEqual(f.terminals[0].searches, []);
    assert.deepEqual(f.terminals[1].searches, [['query', 'match', 'giu']]);
    button.focus();
    await click(button);
    assert.equal(document.activeElement, input);
    assert.equal(input.selectionStart, 0);
    assert.equal(input.selectionEnd, input.value.length);

    await click(view.container.querySelector('.tab-select'));
    assert.equal(searchInput(), null);
    await click(button);
    await typeInto(searchInput()!, 'active');
    assert.deepEqual(f.terminals[0].searches, [['query', 'active', 'giu']]);
    assert.deepEqual(f.terminals[1].searches.at(-1), ['clear']);
  } finally {
    await view.unmount();
  }
});

test('React app opens multiple tabs, toggles sidebar, retains inactive terminals and cleans subscriptions', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    assert.equal(f.sessions.size, 1);
    assert.equal(f.auth.size, 1);
    await click(view.container.querySelector('.connection-item'));
    await click(view.container.querySelector('.connection-item'));
    assert.equal(view.container.querySelectorAll('.tab').length, 2);
    assert.equal(view.container.querySelectorAll('.terminal-pane').length, 2);
    assert.equal(view.container.querySelector('button button'), null);
    assert.deepEqual(f.ready, ['session-1', 'session-2']);
    assert.deepEqual(
      f.terminals.map((t) => t.openCount),
      [1, 1]
    );
    const nodes = [...view.container.querySelectorAll('.xterm')];
    await click(view.container.querySelector('.tab-select'));
    assert.deepEqual([...view.container.querySelectorAll('.xterm')], nodes);
    await click(view.container.querySelector('#sidebar-toggle'));
    assert.equal(view.container.querySelector('#sidebar-toggle')?.getAttribute('aria-expanded'), 'false');
    assert.ok(view.container.querySelector('.sidebar.collapsed'));
    await click(view.container.querySelector('#sidebar-toggle'));
    await act(async () => {
      f.emit({ id: 'session-1', event: 'status', value: 'Connected' });
      f.emit({ id: 'session-1', event: 'sftp', value: true });
    });
    await click(view.container.querySelector('[aria-controls="sftp-panel"]'));
    assert.match(view.container.querySelector('#sftp-panel')!.textContent!, /file.txt/);
    await click(view.container.querySelector('.tab .close'));
    assert.equal(view.container.querySelectorAll('.tab').length, 1);
    assert.deepEqual(f.closed, ['session-1']);
    assert.equal(f.terminals[1].disposed, 0);
  } finally {
    await view.unmount();
  }
  assert.deepEqual(f.closed, ['session-1', 'session-2']);
  assert.equal(
    f.sessions.size +
    f.auth.size +
    f.authCancel.size +
    f.settingEvents.size +
    f.connectionEvents.size +
    f.commands.size,
    0
  );
});

test('React settings updates cursor controls and restores defaults through IPC', async () => {
  const f = fixture();
  const view = await mount(<SettingsApp api={f.settingsApi} />);
  try {
    const selects = view.container.querySelectorAll('select');
    await choose(selects[3], 'underline');
    await choose(selects[4], 'false');
    assert.deepEqual(f.patches.slice(-2), [{ cursorStyle: 'underline' }, { cursorBlink: false }]);
    assert.equal(selects[3].value, 'underline');
    assert.equal(selects[4].value, 'false');
    await click(view.container.querySelector('.reset'));
    assert.equal(selects[3].value, 'block');
    assert.equal(selects[4].value, 'true');
  } finally {
    await view.unmount();
  }
  assert.equal(f.settingEvents.size, 0);
});

test('settings system font picker applies the selected family and size only on confirmation', async (context) => {
  const f = fixture();
  Object.defineProperty(window, 'queryLocalFonts', {
    configurable: true,
    value: async () => [{ family: '等距字体' }, { family: '等距字体' }, { family: 'M+ 1 Code' }]
  });
  context.after(() => Reflect.deleteProperty(window, 'queryLocalFonts'));
  const view = await mount(<SettingsApp api={f.settingsApi} />);
  try {
    const open = () => click(view.container.querySelector('.font-picker-button'));
    await open();
    let picker = document.querySelector('#font-picker-dialog')!;
    let families = picker.querySelector('select')!;
    assert.equal(families.value, 'monospace');
    assert.equal([...families.options].filter((option) => option.value === '等距字体').length, 1);
    await choose(families, '"M+ 1 Code"');
    await click(picker.querySelector('button[type="button"]'));
    assert.deepEqual(f.patches, []);

    await open();
    picker = document.querySelector('#font-picker-dialog')!;
    families = picker.querySelector('select')!;
    assert.equal(families.value, 'monospace');
    await choose(families, '等距字体');
    await typeInto(picker.querySelector('input[type="range"]')!, '18');
    assert.deepEqual(f.patches, []);
    await click(picker.querySelector('button[type="submit"]'));
    assert.deepEqual(f.patches, [{ fontFamily: '等距字体', fontSize: 18 }]);
    assert.equal(document.querySelector('#font-picker-dialog'), null);
  } finally {
    await view.unmount();
  }
});

test('settings still accepts manual font input when system fonts cannot be listed', async (context) => {
  const f = fixture();
  Object.defineProperty(window, 'queryLocalFonts', {
    configurable: true,
    value: async () => {
      throw new Error('Local fonts unavailable');
    }
  });
  context.after(() => Reflect.deleteProperty(window, 'queryLocalFonts'));
  const view = await mount(<SettingsApp api={f.settingsApi} />);
  try {
    await click(view.container.querySelector('.font-picker-button'));
    assert.match(view.container.querySelector('[role="alert"]')!.textContent!, /Enter a font family manually/);
    const input = view.container.querySelector<HTMLInputElement>('.font-field input')!;
    await act(async () => {
      input.focus();
      input.value = 'JetBrains Mono';
      input.blur();
    });
    assert.deepEqual(f.patches, [{ fontFamily: 'JetBrains Mono' }]);
  } finally {
    await view.unmount();
  }
});

test('settings ignores out-of-order save responses and rolls back a failed change', async () => {
  const f = fixture();
  const initial = await f.settingsApi.initSettings();
  const pending: Array<{ resolve: (settings: UiSettings) => void; reject: (error: Error) => void }> = [];
  f.settingsApi.updateSettings = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const view = await mount(<SettingsApp api={f.settingsApi} />);
  try {
    const cursor = view.container.querySelectorAll('select')[3];
    await choose(cursor, 'underline');
    await choose(cursor, 'bar');
    await act(async () => {
      pending[1].resolve({ ...initial, cursorStyle: 'bar' });
    });
    await act(async () => {
      pending[0].resolve({ ...initial, cursorStyle: 'underline' });
    });
    assert.equal(cursor.value, 'bar');
    await choose(cursor, 'block');
    await act(async () => {
      pending[2].reject(new Error('Save failed'));
    });
    assert.equal(cursor.value, 'bar');
    assert.match(view.container.querySelector('[role="alert"]')!.textContent!, /Save failed/);
  } finally {
    await view.unmount();
  }
});

test('React authentication queues requests and handles cancellation without stale prompts', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    await act(async () => {
      for (const callback of f.auth) {
        callback({ requestId: 'a', sessionId: '1', prompt: 'First password' });
        callback({ requestId: 'b', sessionId: '2', prompt: 'Second password' });
      }
    });
    assert.match(document.querySelector('#auth-dialog')!.textContent!, /First password/);
    await act(async () => {
      for (const callback of f.authCancel) callback('a');
    });
    assert.match(document.querySelector('#auth-dialog')!.textContent!, /Second password/);
    await click(document.querySelector('#auth-dialog button[type="button"]'));
    assert.deepEqual(f.answers, [['b', '']]);
    assert.equal(document.querySelector('#auth-dialog'), null);
  } finally {
    await view.unmount();
  }
});

test('React connection editor switches protocols and saves serial configuration', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    await click(view.container.querySelector('#new-connection'));
    await click([...document.querySelectorAll('.kind-picker button')].find((b) => b.textContent === 'SERIAL')!);
    const device = document.querySelector<HTMLSelectElement>('#serial-device')!;
    await choose(device, '/dev/cu.test');
    const form = document.querySelector<HTMLFormElement>('#editor-form')!;
    const baud = form.querySelector<HTMLSelectElement>('select[name="baud"]')!;
    assert.equal(form.querySelector('input[name="baud"]'), null);
    assert.deepEqual(
      [...baud.options].map((option) => Number(option.value)),
      [
        9600, 14400, 19200, 28800, 33600, 38400, 57600, 76800, 115200, 153600, 230400, 307200, 460800, 500000, 576000,
        614400, 921600, 1000000, 1152000, 1500000, 2000000, 2500000, 3000000
      ]
    );
    assert.equal(baud.value, '115200');
    await choose(baud, '1500000');
    await act(async () => form.requestSubmit());
    assert.equal((f.saved[0] as { kind: string }).kind, 'serial');
    assert.equal((f.saved[0] as { device: string }).device, '/dev/cu.test');
    assert.equal((f.saved[0] as { baud: number }).baud, 1500000);
    assert.equal(document.querySelector('#editor-dialog'), null);
  } finally {
    await view.unmount();
  }
});

test('editing a serial connection with a removed baud rate requires an explicit choice', async () => {
  const f = fixture();
  const view = await mount(
    <ConnectionEditor
      connection={{ id: 'saved-serial', kind: 'serial', device: '/dev/cu.test', baud: 4800 }}
      api={f.api}
      onClose={() => { }}
      onConnect={() => { }}
    />
  );
  try {
    const form = document.querySelector<HTMLFormElement>('#editor-form')!;
    const baud = form.querySelector<HTMLSelectElement>('select[name="baud"]')!;
    assert.equal(baud.value, '');
    await act(async () => form.requestSubmit());
    assert.equal(f.saved.length, 0);
    await choose(baud, '9600');
    await act(async () => form.requestSubmit());
    assert.equal((f.saved[0] as { baud: number }).baud, 9600);
  } finally {
    await view.unmount();
  }
});

test('settings broadcasts update every terminal without replacing instances', async () => {
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    await click(view.container.querySelector('.connection-item'));
    await click(view.container.querySelector('.connection-item'));
    await act(async () => {
      await f.api.updateSettings({ cursorStyle: 'bar', cursorBlink: false, fontSize: 20 });
    });
    assert.equal(f.terminals.length, 2);
    for (const terminal of f.terminals) {
      assert.equal(terminal.options.cursorStyle, 'bar');
      assert.equal(terminal.options.cursorBlink, false);
      assert.equal(terminal.options.fontSize, 20);
      assert.equal(terminal.openCount, 1);
      assert.equal(terminal.disposed, 0);
    }
  } finally {
    await view.unmount();
  }
});

test('React tabs switch on click, ignore navigation keys and expose linked tab panels', async (t) => {
  const scrolled = t.mock.method(dom.window.HTMLElement.prototype, 'scrollIntoView', function () { });
  const f = fixture();
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    await click(view.container.querySelector('.connection-item'));
    await click(view.container.querySelector('.connection-item'));
    const tabs = [...view.container.querySelectorAll<HTMLButtonElement>('.tab-select')];
    assert.equal(tabs[0].tabIndex, -1);
    assert.equal(tabs[1].tabIndex, 0);
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      await act(async () => {
        tabs[1].focus();
        tabs[1].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true }));
      });
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
      assert.equal(document.activeElement, tabs[1]);
    }
    await click(tabs[0]);
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    const panel = document.getElementById(tabs[0].getAttribute('aria-controls')!)!;
    assert.equal(panel.getAttribute('aria-labelledby'), tabs[0].id);
    assert.equal(scrolled.mock.calls.at(-1)?.this, tabs[0].closest('.tab'));
    assert.deepEqual(scrolled.mock.calls.at(-1)?.arguments, [{ block: 'nearest', inline: 'nearest' }]);
  } finally {
    await view.unmount();
  }
});

test('React SFTP creates, downloads, deletes and uploads against the selected session', async () => {
  const f = fixture();
  const calls: Array<[string, string, string]> = [];
  f.api.mkdirRemote = async (id, path) => {
    calls.push(['mkdir', id, path]);
  };
  f.api.deleteRemote = async (id, path) => {
    calls.push(['delete', id, path]);
  };
  f.api.download = async (id, path) => {
    calls.push(['download', id, path]);
    return '/local/file.txt';
  };
  f.api.uploadFile = async (id, path, file) => {
    calls.push(['upload', id, path + '/' + file.name]);
    return { path, files: [] };
  };
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    await click(view.container.querySelector('.connection-item'));
    await act(async () => {
      f.emit({ id: 'session-1', event: 'status', value: 'Connected' });
      f.emit({ id: 'session-1', event: 'sftp', value: true });
    });
    await click(view.container.querySelector('[aria-controls="sftp-panel"]'));
    await click(view.container.querySelector('[aria-label="New folder"]'));
    await typeInto(document.querySelector('#name-dialog input')!, 'new-folder');
    await act(async () => {
      document
        .querySelector('#name-dialog form')!
        .dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(calls[0], ['mkdir', 'session-1', '/home/test/new-folder']);
    const fileRow = () =>
      [...view.container.querySelectorAll('.file-row')].find((row) => row.textContent?.includes('file.txt'))!;
    await act(async () => {
      fileRow().dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
    });
    await click(
      [...document.querySelectorAll('.context-menu button')].find((button) => button.textContent === 'Download')!
    );
    await click(fileRow());
    await click(view.container.querySelector('[aria-label="Delete selected item"]'));
    const upload = new dom.window.File(['contents'], 'new.txt');
    const drop = new dom.window.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [upload] } });
    await act(async () => {
      view.container.querySelector('.sftp-files')!.dispatchEvent(drop);
    });
    assert.deepEqual(calls, [
      ['mkdir', 'session-1', '/home/test/new-folder'],
      ['download', 'session-1', '/home/test/file.txt'],
      ['delete', 'session-1', '/home/test/file.txt'],
      ['upload', 'session-1', '/home/test/new.txt']
    ]);
  } finally {
    await view.unmount();
  }
});

test('stale SFTP list responses cannot replace a newer directory', async () => {
  const f = fixture();
  const pending: Array<(value: { path: string; files: [] }) => void> = [];
  f.api.listRemote = () => new Promise((resolve) => pending.push(resolve));
  const view = await mount(<App api={f.api} createTerminal={f.createTerminal} />);
  try {
    await click(view.container.querySelector('.connection-item'));
    await act(async () => {
      f.emit({ id: 'session-1', event: 'status', value: 'Connected' });
      f.emit({ id: 'session-1', event: 'sftp', value: true });
    });
    await click(view.container.querySelector('[aria-controls="sftp-panel"]'));
    await click(view.container.querySelector('[aria-label="Refresh files"]'));
    assert.equal(pending.length, 2);
    await act(async () => {
      pending[1]({ path: '/new', files: [] });
    });
    await act(async () => {
      pending[0]({ path: '/old', files: [] });
    });
    assert.equal(view.container.querySelector<HTMLInputElement>('[aria-label="Remote path"]')!.value, '/new');
  } finally {
    await view.unmount();
  }
});
