import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScreenCheck, screenCheckError } from '../lib/screen-check.ts';

export const report = {
  version: '1.7.7', outcome: 'unsupported', error: 'none', mode: 'standalone', platform: 'ipad',
  standalone: true, topLevel: true, standardMethod: false, webkitMethod: false,
  standardEnabled: null, webkitEnabled: null, standardActive: false, webkitActive: false,
  afterStandardActive: false, afterWebkitActive: false, policyAllowsFullscreen: null, userActivation: true,
  screenWidth: 1024, screenHeight: 768, innerWidth: 1024, innerHeight: 744,
  clientWidth: 1024, clientHeight: 744, visualWidth: 1024, visualHeight: 744,
  visualOffsetTop: 0, visualScale: 1, pixelRatio: 2, bodyPaddingTop: 24, bodyPaddingBottom: 0, safeTop: 24, safeBottom: 0,
};

test('diagnostics distinguish missing and disabled APIs without treating either as physical-device proof', () => {
  const absent = parseScreenCheck(report);
  const disabled = parseScreenCheck({ ...report, standardMethod: true, standardEnabled: false });
  assert.equal(absent.standardMethod, false); assert.equal(absent.standardEnabled, null);
  assert.equal(disabled.standardMethod, true); assert.equal(disabled.standardEnabled, false);
  assert.equal(absent.screenHeight - absent.innerHeight, 24);
  assert.equal(absent.bodyPaddingTop, 24);
  assert.equal(parseScreenCheck({ ...report, standardEnabled: true }).standardEnabled, true);
});

test('private or unbounded strings cannot enter a diagnostic log record', () => {
  for (const field of ['url', 'cookie', 'token', 'name', 'userAgent', 'errorMessage', '__proto__']) {
    assert.equal(parseScreenCheck({ ...report, [field]: 'do-not-log-secret' }), null, field);
  }
  for (const field of Object.keys(report)) {
    assert.equal(parseScreenCheck({ ...report, [field]: 'https://host/?token=secret' }), null, field);
  }
  assert.equal(screenCheckError(new Error('private URL or cookie')), 'other');
  assert.equal(screenCheckError(Object.assign(new Error('private URL'), {name:'NotAllowedError'})), 'NotAllowedError');
});

test('malformed and excessive measurements are rejected instead of stored', () => {
  for (const value of [null, [], 1, 'string', {}, { ...report, extra: true }]) assert.equal(parseScreenCheck(value), null);
  for (const value of [NaN, Infinity, -1, 32769, {}, []]) assert.equal(parseScreenCheck({ ...report, screenHeight: value }), null);
  const missing = { ...report }; delete missing.standardMethod; assert.equal(parseScreenCheck(missing), null);
  assert.equal(parseScreenCheck({ ...report, safeTop: null }).safeTop, null);
  assert.deepEqual(parseScreenCheck(report), report);
});
