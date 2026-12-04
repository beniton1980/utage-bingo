import test from 'node:test';
import assert from 'node:assert/strict';
import { fullscreenHelp, getFullscreenMode, isHomeScreenApp, toggleFullscreen } from '../lib/fullscreen.ts';

test('Home Screen launch is detected by Apple standalone or display mode', () => {
  const context = (standalone, mode) => ({ navigator: { standalone }, matchMedia: query => ({ matches: query === `(display-mode: ${mode})` }) });
  assert.equal(isHomeScreenApp(context(true, 'browser')), true);
  assert.equal(isHomeScreenApp(context(undefined, 'standalone')), true);
  assert.equal(isHomeScreenApp(context(false, 'fullscreen')), true);
  assert.equal(isHomeScreenApp(context(undefined, 'browser')), false);
});

test('installed display never pretends the Fullscreen API has been entered', async () => {
  const doc = { documentElement: {} };
  assert.equal(getFullscreenMode(doc, true), 'app');
  assert.equal(getFullscreenMode(doc, false), 'unavailable');
  assert.equal(await toggleFullscreen(doc), 'unsupported');
  doc.documentElement.requestFullscreen = async () => {};
  assert.equal(getFullscreenMode(doc, true), 'available');
});

test('standard entry is invoked immediately with its element receiver and waits for real state', async () => {
  let called = false, finish;
  const doc = { documentElement: { requestFullscreen() {
    assert.equal(this, doc.documentElement); called = true;
    return new Promise(resolve => { finish = resolve; });
  } } };
  const action = toggleFullscreen(doc);
  assert.equal(called, true, 'request must retain the click user activation');
  assert.equal(getFullscreenMode(doc, false), 'available');
  finish(); assert.equal(await action, 'requested');
  assert.equal(getFullscreenMode(doc, false), 'available', 'resolved request alone is not fullscreen');
  doc.fullscreenElement = doc.documentElement;
  assert.equal(getFullscreenMode(doc, false), 'fullscreen');
  doc.fullscreenElement = null; // Escape / browser gesture
  assert.equal(getFullscreenMode(doc, false), 'available');
});

test('standard exit uses the document receiver and reflects the browser state', async () => {
  let exits = 0;
  const doc = { documentElement: {}, fullscreenElement: {}, async exitFullscreen() {
    assert.equal(this, doc); exits++; this.fullscreenElement = null;
  } };
  assert.equal(await toggleFullscreen(doc), 'requested');
  assert.equal(exits, 1); assert.equal(getFullscreenMode(doc, true), 'app');
});

test('WebKit-only entry and exit work without assuming promise return values', async () => {
  const doc = { documentElement: { webkitRequestFullscreen() {
    assert.equal(this, doc.documentElement); doc.webkitFullscreenElement = this;
  } }, webkitExitFullscreen() { assert.equal(this, doc); this.webkitFullscreenElement = null; } };
  assert.equal(getFullscreenMode(doc, true), 'available');
  await toggleFullscreen(doc); assert.equal(getFullscreenMode(doc, true), 'fullscreen');
  await toggleFullscreen(doc); assert.equal(getFullscreenMode(doc, true), 'available');
});

test('disabled standard API can fall back to enabled WebKit API, but not disabled APIs', async () => {
  let calls = 0;
  const doc = { fullscreenEnabled: false, webkitFullscreenEnabled: true, documentElement: {
    requestFullscreen() { throw new Error('disabled standard API was called'); },
    webkitRequestFullscreen() { calls++; },
  } };
  await toggleFullscreen(doc); assert.equal(calls, 1);
  doc.webkitFullscreenEnabled = false;
  assert.equal(getFullscreenMode(doc, true), 'app');
  assert.equal(await toggleFullscreen(doc), 'unsupported'); assert.equal(calls, 1);
});

test('rejected requests do not fake fullscreen or retry outside the user gesture', async () => {
  let calls = 0;
  const doc = { documentElement: { async requestFullscreen() { calls++; throw new Error('denied'); } } };
  await assert.rejects(toggleFullscreen(doc), /denied/);
  assert.equal(calls, 1); assert.equal(getFullscreenMode(doc, true), 'available');
});

test('installed-app guidance never asks the user to install again', () => {
  for (const failed of [false, true]) {
    const help = fullscreenHelp(true, failed);
    assert.match(help, /ホーム画面アプリで開いています/);
    assert.match(help, /時刻・電池/);
    assert.doesNotMatch(help, /ホーム画面に追加|共有メニュー/);
  }
  assert.match(fullscreenHelp(false), /アドレスバーのない表示/);
  assert.doesNotMatch(fullscreenHelp(false, true), /ホーム画面に追加/);
});
