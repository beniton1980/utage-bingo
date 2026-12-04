import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Run against a local server with an isolated database and an ephemeral password.
// The only persistent fixture is one event, which is closed in finally, never deleted.
const base = process.argv[2] || 'http://127.0.0.1:5179';
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/, 'This acceptance test is local-only');
assert.equal(process.env.BINGO_AUTH_TEST_DATABASE_ISOLATED, '1', 'Confirm the local server uses an isolated test database');
assert.ok(process.env.BINGO_STAFF_PASSWORD, 'Set an ephemeral test administrator password');
const admin = new Map();
const tabA = crypto.randomUUID(), tabB = crypto.randomUUID();
const bearer = () => crypto.randomUUID().replaceAll('-', '').repeat(2);
const participantToken = bearer();
const leaseMs = 15_000;
let code = '', displayToken = '';

async function api(path, { jar = admin, token = '', body, tab, runId, expected = 200, headers = {} } = {}) {
  const outgoingHeaders = new Headers({
      ...(jar?.size ? { cookie: [...jar].map(([key, value]) => key + '=' + value).join('; ') } : {}),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(tab ? { 'X-Bingo-Tab': tab } : {}),
      ...(body && tab ? { 'X-Bingo-Role': 'host' } : {}),
      ...(body ? { origin: base, 'content-type': 'application/json' } : {}),
      ...(runId ? { 'X-Bingo-Heartbeat': '1', 'X-Bingo-Run': runId, 'X-Bingo-Origin': base } : {}),
  });
  for (const [key, value] of Object.entries(headers)) {
    if (value === null) outgoingHeaders.delete(key);
    else outgoingHeaders.set(key, value);
  }
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', headers: outgoingHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = response.status === 204 ? null : await response.json();
  assert.equal(response.status, expected, path.split('?')[0] + ' ' + (body?.type || 'read') + ': ' + (result?.code || result?.error || 'unexpected status'));
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(';')[0], separator = pair.indexOf('=');
    if (/Max-Age=0(?:;|$)/.test(value)) jar?.delete(pair.slice(0, separator));
    else jar?.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  return result;
}

const host = (tab, options = {}) => {
  const { previous, ...rest } = options;
  const query = previous ? '&sinceVersion=' + previous.version + '&sinceRole=host' : '';
  return api('/api/game?code=' + code + '&role=host' + query, { tab, ...rest });
};
const participant = () => api('/api/game?code=' + code, { jar: null, token: participantToken });
const display = () => api('/api/game?code=' + code + '&role=display', { jar: null, token: displayToken });
const command = (tab, state, type, extra = {}, expected = 200) => api('/api/game', { tab, expected, body: {
  type, code, requestId: crypto.randomUUID(), expectedRound: state.round, expectedDrawCount: state.draws.length,
  ...(type === 'take-control' ? { expectedControllerClaimId: state.controller?.claimId ?? null } : {}), ...extra,
} });
const until = timestamp => delay(Math.max(0, Number(timestamp) - Date.now()) + 100);
function unchangedNumbers(actual, expected) {
  assert.deepEqual(actual.draws, expected.draws);
  assert.equal(actual.spin, null);
}
function noInternalMetadata(state) {
  assert.equal('tabId' in (state.controller || {}), false);
  assert.equal('tabId' in (state.continuous || {}), false);
  assert.equal('controllerId' in (state.continuous || {}), false);
  assert.ok(!JSON.stringify(state).includes(tabA));
  assert.ok(!JSON.stringify(state).includes(tabB));
}

try {
  await api('/api/staff', { body: { password: process.env.BINGO_STAFF_PASSWORD } });
  let state = await api('/api/game', { tab: tabA, token: bearer(), body: {
    type: 'create', title: '[検証用] 担当画面の通信断', requestId: crypto.randomUUID(),
  } });
  code = state.code; displayToken = state.displayToken;
  await api('/api/game', { jar: null, token: participantToken, body: {
    type: 'join', code, name: '通信断検証の参加者', requestId: crypto.randomUUID(),
  } });
  state = await host(tabA);
  state = await command(tabA, state, 'take-control', { expectedControllerId: null });
  assert.equal(state.controller.isCurrent, true);
  assert.equal((await host(tabB)).controller.isCurrent, false);
  state = await command(tabA, state, 'set-draw-mode', { mode: 'auto', durationMs: 700 });
  state = await command(tabA, state, 'set-continuous-interval', { intervalMs: 3000 });
  state = await command(tabA, state, 'set-bingo-auto-stop', { autoStopOnBingo: false });
  state = await command(tabA, state, 'start');
  state = await command(tabA, state, 'start-continuous');
  const firstRun = state.continuous.id;
  assert.ok(state.spin);
  noInternalMetadata(state);

  await host(tabA, { runId: firstRun, expected: 403, headers: { Origin: 'https://other.example.test' } });
  await host(tabA, { runId: firstRun, expected: 403, headers: { 'X-Bingo-Origin': 'https://other.example.test' } });
  await host(tabA, { runId: firstRun, expected: 403, headers: { 'X-Bingo-Origin': null } });
  await host(tabA, { runId: firstRun, expected: 403, headers: { 'X-Bingo-Origin': base + ', ' + base } });
  await host(tabA, { runId: firstRun, expected: 403, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  await host(tabA, { jar: null, runId: firstRun, expected: 401 });
  await api('/api/game?code=' + code, { jar: null, token: participantToken, tab: tabA, runId: firstRun, expected: 403 });
  await host(tabA, { runId: firstRun, headers: { Origin: base } });

  await delay(900);
  const firstNumber = await participant();
  assert.equal(firstNumber.draws.length, 1);
  unchangedNumbers(await participant(), firstNumber);
  await until(firstNumber.continuous.nextDrawAt);
  unchangedNumbers(await participant(), firstNumber);
  unchangedNumbers(await display(), firstNumber);
  unchangedNumbers(await host(tabA), firstNumber); // An observation poll has no heartbeat intent.
  unchangedNumbers(await host(tabB, { runId: firstRun }), firstNumber); // Same cookie, different document.
  state = await host(tabA, { runId: firstRun });
  assert.equal(state.draws.length, 1);
  assert.ok(state.spin, 'Only the controlling document selects the next number');
  const beforeDisconnection = [...state.draws];
  console.log(JSON.stringify({ phase: 'controller-only-progression', originChecks: true, sameCookieTabsSeparated: true }));

  // No browser sends a heartbeat. The first returning controller must expire the
  // old lease before processing its request, even with a matching sinceVersion.
  await delay(leaseMs + 400);
  state = await host(tabA, { runId: firstRun, previous: state });
  assert.equal(state.status, 'playing');
  assert.equal(state.continuous, null);
  assert.equal(state.spin, null);
  assert.equal(state.controllerPause.reason, 'controller-disconnected');
  assert.deepEqual(state.draws.slice(0, beforeDisconnection.length), beforeDisconnection);
  assert.equal(state.draws.length, beforeDisconnection.length + 1, 'The pending number is committed exactly once');
  const paused = state;
  unchangedNumbers(await host(tabA, { runId: firstRun }), paused);
  unchangedNumbers(await participant(), paused);
  unchangedNumbers(await display(), paused);
  await host(tabA, { runId: firstRun, previous: paused, expected: 204 });
  console.log(JSON.stringify({ phase: 'disconnect-and-return', noAutomaticResume: true, pendingCommittedOnce: true }));

  state = await command(tabA, state, 'start-continuous'); // Explicit user operation creates a new run.
  const secondRun = state.continuous.id;
  assert.notEqual(secondRun, firstRun);
  assert.equal(state.controllerPause, null);
  await delay(900);
  state = await host(tabA);
  await until(state.continuous.nextDrawAt);
  unchangedNumbers(await host(tabA, { runId: firstRun }), state); // Delayed requests from the old run cannot drive the new one.
  unchangedNumbers(await host(tabB, { runId: secondRun }), state);
  state = await host(tabA, { runId: secondRun });
  assert.ok(state.spin);
  const beforeManualStop = state.draws.length;
  state = await command(tabB, state, 'stop-continuous', { continuousId: secondRun });
  assert.equal(state.draws.length, beforeManualStop + 1);
  assert.equal(state.continuous, null);
  assert.equal(state.spin, null);
  unchangedNumbers(await host(tabA, { runId: secondRun }), state);

  const oldClaimId = state.controller.claimId;
  state = await command(tabB, state, 'take-control', { expectedControllerId: state.controller.id });
  assert.equal(state.controller.isCurrent, true);
  assert.notEqual(state.controller.claimId, oldClaimId);
  await command(tabA, state, 'take-control', { expectedControllerId: state.controller.id, expectedControllerClaimId: oldClaimId }, 409);
  assert.equal((await host(tabA)).controller.isCurrent, false);
  await delay(800);
  state = await command(tabB, state, 'start-continuous');
  const thirdRun = state.continuous.id;
  const started = Date.now();
  await delay(900);
  state = await host(tabB);
  await until(state.continuous.nextDrawAt);
  unchangedNumbers(await host(tabA, { runId: thirdRun }), state);
  await until(started + 5500);
  state = await host(tabB, { runId: thirdRun }); // Crosses the conditional heartbeat-write interval.
  assert.ok(state.spin);
  await delay(10_000);
  state = await host(tabB, { runId: thirdRun });
  assert.ok(Date.now() - started > leaseMs);
  assert.ok(state.continuous, 'A legitimate heartbeat extends the lease beyond the original start time');
  assert.equal(state.controllerPause, null);
  noInternalMetadata(state);
  console.log(JSON.stringify({ passed: true, sameCookieTabsSeparated: true, observerCannotAdvance: true,
    pendingCommittedOnce: true, explicitResumeRequired: true, staleRunIgnored: true,
    crossOriginRejected: true, getOriginFallbackChecked: true, staleClaimRejected: true,
    handoverRevokesPreviousTab: true, heartbeatKeepsLeaseAlive: true, fixtureGame: code }));
} finally {
  if (code) {
    let state = await host(tabA);
    if (!state.closed) {
      if (state.continuous) state = await command(tabA, state, 'stop-continuous', { continuousId: state.continuous.id });
      if (state.spin) state = await command(tabA, state, 'stop');
      if (!state.controller?.isCurrent) state = await command(tabA, state, 'take-control', { expectedControllerId: state.controller?.id ?? null });
      await command(tabA, state, 'close-event');
    }
    console.log(JSON.stringify({ cleanup: 'Dedicated test event closed; no records deleted' }));
  }
}
