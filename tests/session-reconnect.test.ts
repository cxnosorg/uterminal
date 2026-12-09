import test from 'node:test';
import assert from 'node:assert/strict';
import { reconnectTab, type ReconnectableTab } from '../ui/session-reconnect';
import type { SessionInfo, UTerminalApi } from '../shared/ipc';

function reconnectFixture(kind: SessionInfo['kind'] = 'ssh') {
  const output = ['existing output'];
  const tab: ReconnectableTab = {
    id: 'old', connectionId: 'saved', kind, title: 'Saved connection',
    launch: { type: 'connection', connectionId: 'saved' },
    ended: true, status: 'Disconnected', sftpAvailable: true,
    terminal: { write: (text) => { output.push(text); }, cols: 100, rows: 30 }
  };
  const tabs = new Map([['old', tab]]);
  const calls: string[] = [];
  let resolve: (info: SessionInfo) => void;
  let reject: (error: Error) => void;
  const pending = new Promise<SessionInfo>((done, fail) => { resolve = done; reject = fail; });
  const api = {
    openSession: (id: Parameters<UTerminalApi['openSession']>[0]) => { assert.equal(id, 'saved'); calls.push('open'); return pending; },
    closeSession: async (id: string) => { calls.push(`close:${id}`); },
    readySession: async (id: string) => { calls.push(`ready:${id}`); },
    resize: (id: string, cols: number, rows: number) => { calls.push(`resize:${id}:${cols}:${rows}`); }
  };
  const reopen = () => reconnectTab(tab, tabs, api, () => calls.push('replaced'), () => calls.push('failed'));
  const finish = () => resolve({ id: 'new', connectionId: 'saved', kind, title: 'Saved connection', launch: tab.launch });
  return { tab, tabs, calls, output, api, reopen, finish, reject: (error: Error) => reject(error) };
}

for (const kind of ['ssh', 'telnet', 'serial'] as const) {
  test(`${kind} Enter reconnect is single-flight and retains terminal, output and tab order`, async () => {
    const f = reconnectFixture(kind);
    const terminal = f.tab.terminal;
    f.tabs.set('other', { ...f.tab, id: 'other' });
    const first = f.reopen();
    await f.reopen();
    assert.deepEqual(f.calls, ['open']);
    f.finish();
    await first;
    assert.equal(f.tab.terminal, terminal);
    assert.deepEqual([...f.tabs.keys()], ['new', 'other']);
    assert.equal(f.output[0], 'existing output');
    assert.equal(f.tab.ended, false);
    assert.equal(f.tab.reconnecting, false);
    assert.equal(f.tab.sftpAvailable, false);
    assert.deepEqual(f.calls, ['open', 'replaced', 'ready:new', 'resize:new:100:30']);
  });
}

test('closing a tab while reopening closes the newly returned session without registering it', async () => {
  const f = reconnectFixture();
  const pending = f.reopen();
  f.tab.closing = true;
  f.tabs.delete('old');
  f.finish();
  await pending;
  assert.equal(f.tabs.size, 0);
  assert.deepEqual(f.calls, ['open', 'close:new']);
  assert.equal(f.tab.reconnecting, false);
});

test('reconnect launch rejection retains original tab and permits another Enter', async () => {
  const f = reconnectFixture();
  const pending = f.reopen();
  f.reject(new Error('IPC startup failed'));
  await pending;
  assert.equal(f.tabs.get('old'), f.tab);
  assert.equal(f.tab.ended, true);
  assert.equal(f.tab.reconnecting, false);
  assert.match(f.output.at(-1), /Press Enter/);
  assert.deepEqual(f.calls, ['open', 'failed']);
});

test('ready failure closes the replacement session and leaves the tab retryable', async () => {
  const f = reconnectFixture();
  f.api.readySession = async () => { throw new Error('ready failed'); };
  const pending = f.reopen();
  f.finish();
  await pending;
  assert.equal(f.tab.ended, true);
  assert.equal(f.tab.status, 'Connection failed');
  assert.equal(f.tab.reconnecting, false);
  assert.equal(f.tabs.get('new'), f.tab);
  assert.deepEqual(f.calls, ['open', 'replaced', 'close:new', 'failed']);
});
