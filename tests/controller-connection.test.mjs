import test from 'node:test';
import assert from 'node:assert/strict';
import { createControllerConnection, subscribeControllerLifecycle } from '../lib/controller-connection.ts';

function start(connection) {
  const generation = connection.getGeneration();
  connection.acceptResponse();
  assert.equal(connection.confirmExplicitStart(generation, true), true);
  assert.equal(connection.canHeartbeat(), true);
}

function lifecycle() {
  const connection = createControllerConnection();
  const window = new EventTarget(), document = new EventTarget();
  let visible = true, reconnects = 0, offlines = 0;
  const unsubscribe = subscribeControllerLifecycle({ window, document,
    isVisible: () => visible,
    onInterrupt: () => connection.interrupt(),
    onReconnect: () => { reconnects++; connection.reconnect(); },
    onOffline: () => { offlines++; },
  });
  return { connection, window, document, unsubscribe,
    setVisible(value) { visible = value; document.dispatchEvent(new Event('visibilitychange')); },
    counts: () => ({ reconnects, offlines }),
  };
}

function pageshow(persisted) {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: persisted });
  return event;
}

test('opening or reloading a document only observes until explicit continuous start succeeds', () => {
  const connection = createControllerConnection();
  assert.equal(connection.canHeartbeat(), false);
  connection.acceptResponse();
  assert.equal(connection.canHeartbeat(), false);
  start(connection);
  // Routine responses, including after a draw/console view switch, keep the run active.
  connection.acceptResponse();
  assert.equal(connection.canHeartbeat(), true);
});

test('a short hidden/visible round trip remains paused even within the server lease', () => {
  const screen = lifecycle(); start(screen.connection);
  screen.setVisible(false); screen.setVisible(true);
  assert.equal(screen.counts().reconnects, 1);
  screen.connection.acceptResponse();
  assert.equal(screen.connection.canHeartbeat(), false);
  start(screen.connection); screen.unsubscribe();
});

test('offline/online and a successful reconnect cannot resume without a new explicit start', () => {
  const screen = lifecycle(); start(screen.connection);
  screen.window.dispatchEvent(new Event('offline'));
  screen.window.dispatchEvent(new Event('online'));
  assert.deepEqual(screen.counts(), { reconnects: 1, offlines: 1 });
  screen.connection.acceptResponse();
  assert.equal(screen.connection.canHeartbeat(), false);
  start(screen.connection); screen.unsubscribe();
});

test('a late successful in-flight poll cannot rearm an interrupted run', () => {
  const connection = createControllerConnection(); start(connection);
  connection.interrupt();
  connection.acceptResponse();
  assert.equal(connection.canHeartbeat(), false);
});

test('an in-flight start acknowledged after interruption stays blocked even if visible and online again', () => {
  const connection = createControllerConnection();
  const startedGeneration = connection.getGeneration();
  connection.interrupt(); connection.reconnect(); connection.acceptResponse();
  assert.equal(connection.confirmExplicitStart(startedGeneration, true), false);
  assert.equal(connection.canHeartbeat(), false);
  start(connection);
});

test('a start acknowledged while hidden or offline does not arm heartbeats', () => {
  const connection = createControllerConnection();
  const generation = connection.getGeneration();
  connection.acceptResponse();
  assert.equal(connection.confirmExplicitStart(generation, false), false);
  assert.equal(connection.canHeartbeat(), false);
});

test('pagehide pauses even when the browser has not delivered visibilitychange', () => {
  const screen = lifecycle(); start(screen.connection);
  screen.window.dispatchEvent(new Event('pagehide'));
  screen.window.dispatchEvent(pageshow(true));
  screen.connection.acceptResponse();
  assert.equal(screen.connection.canHeartbeat(), false);
  assert.equal(screen.counts().reconnects, 1);
  start(screen.connection); screen.unsubscribe();
});

test('a persisted pageshow alone blocks an old run and rejects its pending start acknowledgement', () => {
  const screen = lifecycle(); start(screen.connection);
  const generation = screen.connection.getGeneration();
  screen.window.dispatchEvent(pageshow(true));
  screen.connection.acceptResponse();
  assert.equal(screen.connection.confirmExplicitStart(generation, true), false);
  assert.equal(screen.connection.canHeartbeat(), false);
  screen.unsubscribe();
});

test('normal pageshow and history changes do not interrupt an active document', () => {
  const screen = lifecycle(); start(screen.connection);
  screen.window.dispatchEvent(pageshow(false));
  screen.window.dispatchEvent(new Event('popstate'));
  assert.equal(screen.connection.canHeartbeat(), true);
  assert.deepEqual(screen.counts(), { reconnects: 0, offlines: 0 });
  screen.unsubscribe();
});

test('lifecycle cleanup removes every listener', () => {
  const screen = lifecycle(); start(screen.connection); screen.unsubscribe();
  const generation = screen.connection.getGeneration();
  for (const event of ['online', 'offline', 'pagehide']) screen.window.dispatchEvent(new Event(event));
  screen.window.dispatchEvent(pageshow(true)); screen.setVisible(false);
  assert.equal(screen.connection.getGeneration(), generation);
  assert.equal(screen.connection.canHeartbeat(), true);
  assert.deepEqual(screen.counts(), { reconnects: 0, offlines: 0 });
});
