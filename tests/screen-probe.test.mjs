import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parseScreenProbe } from '../lib/screen-probe.ts';

const html = await readFile(new URL('../public/fullscreen-check.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);

async function runProbe({ method = null, targetName = 'root', reject = false, enter = true } = {}) {
  const listeners = new Map();
  const nodes = Object.fromEntries(['try', 'exit', 'result', 'delivery', 'details'].map(id => [id, { textContent: '', hidden: true, addEventListener(name, callback) { this[name] = callback; } }]));
  class Element {}
  const root = new Element(), body = new Element();
  const sent = [], called = [];
  const document = {
    documentElement: root, body,
    getElementById: id => nodes[id], createElement: () => new Element(),
    addEventListener(name, callback) { const callbacks = listeners.get(name) || new Set(); callbacks.add(callback); listeners.set(name, callbacks); },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
  };
  if (method) (targetName === 'root' ? root : body)[method] = function (options) {
    assert.equal(this, targetName === 'root' ? root : body);
    assert.equal(sent.length, 0, 'No network request may precede the native call');
    called.push({ method, options });
    if (reject) return Promise.reject(Object.assign(new Error('private error details'), { name: 'NotAllowedError' }));
    if (enter) {
      document[method === 'requestFullscreen' ? 'fullscreenElement' : 'webkitCurrentFullScreenElement'] = this;
      for (const callback of listeners.get(method === 'requestFullscreen' ? 'fullscreenchange' : 'webkitfullscreenchange') || []) callback();
    }
    return method === 'requestFullscreen' ? Promise.resolve() : undefined;
  };
  let tick = 100;
  const sandbox = {
    document, Element, navigator: { userAgent: 'Mozilla/5.0 (Macintosh) Version/27.2 Safari/605.1.15', maxTouchPoints: 5, userActivation: { isActive: true } },
    screen: { width: 820, height: 1180 }, innerWidth: 1180, innerHeight: 724, devicePixelRatio: 2,
    visualViewport: { width: 1180, height: 724, offsetTop: 0, scale: 1 }, isSecureContext: true,
    performance: { now: () => tick }, matchMedia: () => ({ matches: false }),
    setTimeout: (callback, delay) => delay >= 60000 ? null : setTimeout(callback, 0), clearTimeout,
    AbortSignal,
    fetch: async (url, options) => { sent.push({ url, options, report: JSON.parse(options.body) }); return { ok: true, status: 204 }; }
  };
  sandbox.window = sandbox; sandbox.top = sandbox;
  vm.createContext(sandbox);
  scripts.forEach(script => vm.runInContext(script, sandbox));
  await nodes.try.click();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/api/screen-check');
  assert.equal(sent[0].options.credentials, 'same-origin');
  assert.ok(parseScreenProbe(sent[0].report), 'The actual HTML payload must pass the production allowlist');
  assert.ok(Buffer.byteLength(sent[0].options.body) < 4096);
  await nodes.try.click();
  assert.equal(sent.length, 1, 'Rapid clicks must not generate extra reports');
  tick += 60001;
  return { report: sent[0].report, nodes, called };
}

test('plain page diagnoses absent native APIs and keeps diagnostic data bounded', async () => {
  const { report, nodes, called } = await runProbe();
  assert.equal(report.outcome, 'unsupported'); assert.equal(report.method, 'none'); assert.equal(report.target, 'none');
  assert.equal(report.earlyStandard, false); assert.equal(report.prototypeStandard, false);
  assert.equal(report.rootLegacy, false); assert.equal(report.bodyLegacy, false); assert.equal(report.freshLegacy, false);
  assert.equal(report.browser, 'safari'); assert.equal(report.browserMajor, 27); assert.equal(report.uaFamily, 'mac');
  assert.equal(report.userActivation, true); assert.equal(called.length, 0);
  assert.match(nodes.delivery.textContent, /送信しました/);
  for (const key of ['cookie', 'token', 'userAgent', 'url', 'name', '__proto__']) assert.equal(parseScreenProbe({ ...report, [key]: 'private' }), null);
  for (const key of Object.keys(report)) assert.equal(parseScreenProbe({ ...report, [key]: 'unbounded private text' }), null, key);
  for (const value of [null, [], {}, { ...report, afterHeight: -1 }, { ...report, afterHeight: Infinity }, { ...report, afterHeight: 32769 }]) assert.equal(parseScreenProbe(value), null);
});

test('standard request is synchronous and requests hidden browser navigation', async () => {
  const { report, called, nodes } = await runProbe({ method: 'requestFullscreen' });
  assert.equal(called[0].options.navigationUI, 'hide');
  assert.equal(report.method, 'standard'); assert.equal(report.outcome, 'entered'); assert.equal(report.standardActive, true);
  assert.equal(report.changeEvent, true); assert.equal(nodes.exit.hidden, false);
  assert.match(nodes.result.textContent, /時刻や電池も消えたか/);
});

test('legacy body-only API is measured separately and invoked with the correct receiver', async () => {
  const { report } = await runProbe({ method: 'webkitRequestFullScreen', targetName: 'body' });
  assert.equal(report.rootLegacy, false); assert.equal(report.bodyLegacy, true);
  assert.equal(report.method, 'legacy'); assert.equal(report.target, 'body');
  assert.equal(report.outcome, 'entered'); assert.equal(report.legacyActive, true);
});

test('fulfilled calls without actual fullscreen and rejected calls are not reported as success', async () => {
  const unchanged = await runProbe({ method: 'requestFullscreen', enter: false });
  assert.equal(unchanged.report.outcome, 'no-change'); assert.equal(unchanged.nodes.exit.hidden, true);
  const rejected = await runProbe({ method: 'requestFullscreen', reject: true });
  assert.equal(rejected.report.outcome, 'rejected'); assert.equal(rejected.report.error, 'NotAllowedError');
  assert.ok(!JSON.stringify(rejected.report).includes('private error'));
});
