import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { judge } from '../lib/bingo-engine.ts';

const base = process.argv[2] || 'http://localhost:5179';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base)) throw Error('This acceptance test is local-only');
if (!process.env.BINGO_STAFF_PASSWORD) throw Error('Set an ephemeral BINGO_STAFF_PASSWORD for this isolated test');
const token = () => crypto.randomUUID().replaceAll('-', '').repeat(2);
const requestId = () => crypto.randomUUID();
let cookie = '';

async function staff(method = 'GET', body, expected = 200, origin = base) {
  const response = await fetch(base + '/api/staff', {
    method, headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method !== 'GET' ? { Origin: origin } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    }, body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(response.status, expected, 'staff ' + method + ': unexpected HTTP status');
  const value = await response.json();
  return { value, setCookie: response.headers.get('set-cookie') || '' };
}

async function api(auth, code, body, { expected = 200, asStaff = false, prior, origin = base } = {}) {
  const query = '?code=' + code + (prior ? '&sinceVersion=' + prior.version + '&sinceRole=' + prior.role : '');
  const response = await fetch(base + '/api/game' + (body ? '' : query), {
    method: body ? 'POST' : 'GET', headers: {
      ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
      ...(asStaff ? { Cookie: cookie, 'X-Bingo-Tab': 'verification-http-main-tab' } : {}),
      ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}),
    }, body: body ? JSON.stringify({ ...body, code }) : undefined,
  });
  const text = await response.text();
  assert.equal(response.status, expected, 'game ' + (body?.type || 'read') + ': unexpected HTTP status');
  if (expected === 204) assert.equal(text, '', 'unchanged responses have no body');
  return text ? JSON.parse(text) : null;
}

const startedAt = performance.now();
assert.equal((await fetch(base)).status, 200);
assert.equal((await staff()).value.authenticated, false);
await staff('POST', { password: 'invalid-test-password' }, 403, 'https://other.example.test');
await staff('POST', { password: 'invalid-test-password' }, 401);
const login = await staff('POST', { password: process.env.BINGO_STAFF_PASSWORD });
assert.equal(login.value.authenticated, true);
for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(login.setCookie.includes(flag));
cookie = login.setCookie.split(';')[0];
assert.equal((await staff()).value.authenticated, true);

const host = token();
const makeBody = { type: 'create', title: '[検証用] 自社版・70人' };
assert.equal((await api(host, '', makeBody, { expected: 401 })).code, 'STAFF_AUTH_REQUIRED');
await api(host, '', makeBody, { expected: 403, asStaff: true, origin: 'https://other.example.test' });
let state = await api(host, '', makeBody, { asStaff: true });
const code = state.code;
const display = state.displayToken;
assert.equal(state.round, 1);
assert.ok(display);
const hostRead = prior => api(host, code, undefined, { asStaff: true, prior });
const hostCommand = (type, extra = {}, options = {}) => api(host, code, {
  type, requestId: requestId(), expectedRound: state.round, ...extra,
}, { asStaff: true, ...options });

const denied = await api(host, code, undefined, { expected: 401, prior: state });
assert.equal(denied.code, 'STAFF_AUTH_REQUIRED', 'host authorization precedes unchanged responses');
const displayView = await api(display, code);
assert.equal(displayView.role, 'display');
assert.equal(displayView.cards.length, 0);
assert.ok(!('displayToken' in displayView));
assert.ok(!('ownerHash' in displayView));

const auths = Array.from({ length: 70 }, token);
const joinedAt = performance.now();
const joined = await Promise.all(auths.map((auth, i) => api(auth, code, { type: 'join', requestId: requestId(), name: '検証参加者' + (i + 1) })));
const originalCards = joined.map(view => view.cards[0]);
state = await hostRead();
assert.equal(state.counts.total, 70);
await api(token(), code, { type: 'join', requestId: requestId() }, { expected: 409 });
await api(auths[0], code, { type: 'start', expectedRound: 1, requestId: requestId() }, { asStaff: true, expected: 403 });
await api(display, code, { type: 'start', expectedRound: 1, requestId: requestId() }, { asStaff: true, expected: 403 });
await api(display, code, { type: 'join', requestId: requestId() }, { expected: 403 });
await Promise.all(auths.map(auth => api(auth, code, undefined, { expected: 204, prior: { version: state.version, role: 'player' } })));
await api(host, code, undefined, { asStaff: true, expected: 204, prior: state });
await api(display, code, undefined, { expected: 204, prior: { version: state.version, role: 'display' } });
await api(token(), code, undefined, { expected: 401, prior: state });
const visitor = await api('', code);
assert.equal(visitor.cards.length, 0);
assert.equal(visitor.draws.length, 0);
console.log(JSON.stringify({ phase: 'capacity-and-permissions', participants: 70, unchanged204: 72, joinMs: Math.round(performance.now() - joinedAt) }));

// 1.7.15: prize display was removed; no view carries prize data.
const playerNoPrize = await api(auths[0], code);
assert.ok(!('prizes' in playerNoPrize) && !('featuredPrize' in playerNoPrize), 'player payload has no prize data');
const displayNoPrize = await api(display, code);
assert.ok(!('prizes' in displayNoPrize) && !('featuredPrize' in displayNoPrize), 'display payload has no prize data');
state = await hostCommand('start');
const deliveryDelays = [];

function hiddenPending(view, expectedCount) {
  assert.equal(view.draws.length, expectedCount);
  assert.ok(view.spin);
  assert.ok(!('number' in view.spin));
  assert.ok(!('pending' in view));
  assert.ok(!('ownerHash' in view));
  for (const card of view.cards) assert.ok(!('tokenHash' in card));
}

async function fanout(count) {
  const tick = performance.now();
  const views = await Promise.all(auths.map(async auth => {
    const view = await api(auth, code);
    deliveryDelays.push(performance.now() - tick);
    return view;
  }));
  for (let i = 0; i < views.length; i++) {
    const view = views[i];
    assert.equal(view.draws.length, count);
    assert.deepEqual(view.draws, state.draws);
    assert.equal(view.cards.length, 1);
    assert.equal(view.cards[0].id, originalCards[i].id);
    assert.deepEqual(view.cards[0].cells, originalCards[i].cells);
    assert.equal(view.reachCount, state.reachCount);
  }
  const expectedReach = state.cards.filter(card => card.status === 'active' && judge(card.cells, state.draws).reach).length;
  assert.equal(state.reachCount, expectedReach);
  const projection = await api(display, code);
  assert.deepEqual(projection.draws, state.draws);
  assert.equal(projection.reachCount, expectedReach);
}

// Automatic draw completes from a player read, without a host timer or callback.
const autoId = requestId();
state = await hostCommand('draw', { requestId: autoId, expectedDrawCount: 0 });
hiddenPending(state, 0);
assert.equal(state.spin.mode, 'auto');
assert.equal(state.spin.revealAt - state.spin.startedAt, 2000);
hiddenPending(await api(auths[0], code), 0);
hiddenPending(await api(display, code), 0);
await delay(Math.max(0, state.spin.revealAt - Date.now() + 30));
assert.equal((await api(auths[0], code)).draws.length, 1);
state = await hostRead();
assert.equal(state.spin, null);
state = await hostCommand('draw', { requestId: autoId, expectedDrawCount: 0 });
assert.equal(state.draws.length, 1);
assert.equal(state.spin, null, 'replayed draw does not start another spin');
await fanout(1);

// Hold cancels an automatic stop; the selected value stays private past its due time.
await delay(Math.max(0, state.drawAt + 730 - Date.now()));
state = await hostCommand('draw', { expectedDrawCount: 1 });
const originalRevealAt = state.spin.revealAt;
state = await hostCommand('hold', { expectedDrawCount: 1 });
assert.equal(state.spin.mode, 'manual');
assert.equal(state.spin.revealAt, null);
await delay(Math.max(0, originalRevealAt - Date.now() + 30));
hiddenPending(await api(auths[0], code), 1);
hiddenPending(await api(display, code), 1);
const stopId = requestId();
state = await hostCommand('stop', { expectedDrawCount: 1, requestId: stopId });
assert.equal(state.draws.length, 2);
state = await hostCommand('stop', { expectedDrawCount: 1, requestId: stopId });
assert.equal(state.draws.length, 2);
await fanout(2);

// Manual mode never supplies a reveal deadline; only a stop publishes the number.
state = await hostCommand('set-draw-mode', { mode: 'manual' });
await delay(Math.max(0, state.drawAt + 730 - Date.now()));
state = await hostCommand('draw', { expectedDrawCount: 2 });
assert.equal(state.spin.revealAt, null);
hiddenPending(await api(auths[0], code), 2);
await hostCommand('draw', { expectedDrawCount: 2 }, { expected: 409 });
state = await hostCommand('stop', { expectedDrawCount: 2 });
assert.equal(state.draws.length, 3);
assert.equal(new Set(state.draws).size, 3);
await fanout(3);

const managedWinners = state.winners;
state = await hostCommand('paper-celebrate', { name: '検証用・紙のお客様' });
assert.equal(state.celebration.kind, 'paper');
assert.equal(state.counts.total, 70);
assert.equal(state.winners, managedWinners);
assert.equal((await api(display, code)).celebration.kind, 'paper');
state = await hostCommand('end');
assert.equal(state.status, 'ended');
state = await hostCommand('next-round');
assert.equal(state.code, code);
assert.equal(state.round, 2);
assert.equal(state.status, 'lobby');
assert.equal(state.counts.digital, 70);
assert.equal(state.draws.length, 0);
assert.equal(state.history.length, 1);
assert.equal(state.history[0].draws.length, 3);
const restored = await Promise.all(auths.map(auth => api(auth, code)));
for (let i = 0; i < restored.length; i++) {
  assert.equal(restored[i].round, 2);
  assert.equal(restored[i].cards[0].name, originalCards[i].name);
  assert.notEqual(restored[i].cards[0].id, originalCards[i].id);
  assert.notDeepEqual(restored[i].cards[0].cells, originalCards[i].cells);
}
await hostCommand('start', { expectedRound: 1 }, { expected: 409 });
await hostCommand('draw', { expectedRound: 1, expectedDrawCount: 0 }, { expected: 409 });
state = await hostCommand('close-event');
assert.equal(state.closed, true);
assert.equal(state.status, 'ended');
await hostCommand('start', {}, { expected: 409 });
await api(host, code, undefined, { expected: 401, prior: state });
assert.equal((await api(display, code)).closed, true);

// Optional app-printed cards remain distinct from unregistered commercial paper.
const printHost = token();
let printed = await api(printHost, '', { type: 'create', title: '[検証用] 任意の印刷カード' }, { asStaff: true });
const printCommand = (type, extra = {}) => api(printHost, printed.code, { type, expectedRound: printed.round, requestId: requestId(), ...extra }, { asStaff: true });
printed = await printCommand('paper', { count: 3 });
const paperIds = printed.cards.map(card => card.id);
printed = await printCommand('paper-status', { cardId: paperIds[0], status: 'active' });
printed = await printCommand('paper-status', { cardId: paperIds[1], status: 'void' });
const printPlayer = token();
await api(printPlayer, printed.code, { type: 'join', name: '印刷検証スマホ', requestId: requestId() });
printed = await printCommand('start');
assert.equal(printed.counts.paper, 1);
assert.equal(printed.counts.digital, 1);
assert.equal(printed.cards.find(card => card.id === paperIds[2]).status, 'void');
printed = await printCommand('end');
printed = await printCommand('next-round');
assert.equal(printed.counts.paper, 0);
assert.equal(printed.counts.digital, 1);
assert.equal((await api(printPlayer, printed.code)).cards.length, 1);
printed = await printCommand('close-event');
assert.equal(printed.closed, true);

await staff('DELETE', undefined, 403, 'https://other.example.test');
assert.ok((await staff('DELETE')).setCookie.includes('Max-Age=0'));
cookie = '';
assert.equal((await staff()).value.authenticated, false);
await api(host, code, undefined, { expected: 401 });

const sorted = deliveryDelays.toSorted((a, b) => a - b);
const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
assert.ok(p95 < 3000, 'local 70-client read p95 exceeds 3 seconds');
console.log(JSON.stringify({
  passed: true, participants: 70, draws: 3, deliveries: sorted.length, unchanged204: 72,
  staffAuth: true, displayReadOnly: true, automaticDraw: true, holdPastDeadline: true, manualStop: true,
  hiddenPending: true, replaySafe: true, reachAggregate: true, paperIndependent: true,
  sameParticipantsNextRound: true, staleRoundRejected: true, optionalPrintedCards: true,
  apiP95ms: Math.round(p95), elapsedMs: Math.round(performance.now() - startedAt),
}));

