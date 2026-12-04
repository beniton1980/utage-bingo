import test from 'node:test';
import assert from 'node:assert/strict';
import { createScreenWakeLock } from '../lib/screen-wake-lock.ts';

function sentinel() {
  const listeners = new Set();
  return {
    released: false, releases: 0,
    async release() { this.releases++; this.released = true; for (const listener of listeners) listener(); },
    addEventListener(type, listener) { listeners.add(listener); },
    removeEventListener(type, listener) { listeners.delete(listener); },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('lock releases at game end and does not request again while disabled', async () => {
  const token = sentinel(); let requests = 0;
  const lock = createScreenWakeLock({ supported: () => true, request: async () => { requests++; return token; } });
  lock.setEnabled(true); await settle(); assert.equal(lock.getSnapshot(), 'active');
  lock.setEnabled(false); lock.retry(); await settle();
  assert.equal(token.releases, 1); assert.equal(requests, 1); assert.equal(lock.getSnapshot(), 'inactive');
});

test('hidden screen releases and becoming visible requests a fresh token', async () => {
  const tokens = [sentinel(), sentinel()]; let requests = 0;
  const lock = createScreenWakeLock({ supported: () => true, request: async () => tokens[requests++] });
  lock.setEnabled(true); await settle(); lock.setVisible(false);
  assert.equal(tokens[0].releases, 1); assert.equal(lock.getSnapshot(), 'inactive');
  lock.setVisible(true); await settle(); assert.equal(requests, 2); assert.equal(lock.getSnapshot(), 'active');
});

test('a delayed response after end is released without announcing active', async () => {
  let finish; const token = sentinel(); const states = [];
  const lock = createScreenWakeLock({ supported: () => true, request: () => new Promise(resolve => { finish = resolve; }) });
  lock.subscribe(() => states.push(lock.getSnapshot()));
  lock.setEnabled(true); await settle(); lock.setEnabled(false); finish(token); await settle();
  assert.equal(token.releases, 1); assert.deepEqual(states, ['requesting', 'inactive']);
});

test('old visibility request cannot replace the new visible lock', async () => {
  const finish = []; const tokens = [sentinel(), sentinel()];
  const lock = createScreenWakeLock({ supported: () => true, request: () => new Promise(resolve => finish.push(resolve)) });
  lock.setEnabled(true); await settle(); lock.setVisible(false); lock.setVisible(true); await settle();
  finish[1](tokens[1]); await settle(); finish[0](tokens[0]); await settle();
  assert.equal(tokens[0].releases, 1); assert.equal(tokens[1].releases, 0); assert.equal(lock.getSnapshot(), 'active');
});

test('browser release reports the real state and only manual retry reacquires', async () => {
  const tokens = [sentinel(), sentinel()]; let requests = 0;
  const lock = createScreenWakeLock({ supported: () => true, request: async () => tokens[requests++] });
  lock.setEnabled(true); await settle(); await tokens[0].release(); await settle();
  assert.equal(lock.getSnapshot(), 'released'); assert.equal(requests, 1);
  lock.retry(); lock.retry(); await settle(); assert.equal(requests, 2); assert.equal(lock.getSnapshot(), 'active');
});

test('unsupported and request rejection remain honest and never busy-loop', async () => {
  let requests = 0;
  const unsupported = createScreenWakeLock({ supported: () => false, request: async () => { requests++; return sentinel(); } });
  unsupported.setEnabled(true); await settle(); assert.equal(unsupported.getSnapshot(), 'unsupported'); assert.equal(requests, 0);
  const denied = createScreenWakeLock({ supported: () => true, request: async () => { requests++; throw new Error('denied'); } });
  denied.setEnabled(true); await settle(); assert.equal(denied.getSnapshot(), 'unavailable'); assert.equal(requests, 1);
  denied.retry(); await settle(); assert.equal(requests, 2); assert.equal(denied.getSnapshot(), 'unavailable');
});
