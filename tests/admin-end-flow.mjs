// Run only against an isolated local server with test-only credentials.
import assert from 'node:assert/strict';
const base = process.argv[2] || 'http://localhost:5184';
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const jar = () => ({ cookies: new Map(), tab: crypto.randomUUID() });
const admin = jar(), device = jar(), other = jar();
async function api(who, path, body, expected = 200, token = '') {
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: {
    ...(who ? { cookie: [...who.cookies].map(([k,v]) => k + '=' + v).join('; '), 'X-Bingo-Role': 'host', 'X-Bingo-Tab': who.tab } : {}),
    ...(token ? { authorization: 'Bearer ' + token } : {}),
    ...(body ? { origin: base, 'content-type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined });
  const result = response.status === 204 ? null : await response.json();
  assert.equal(response.status, expected, path + ': ' + (result?.error || ''));
  if (who) for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(';'), at = pair.indexOf('=');
    if (/Max-Age=0(?:;|$)/.test(cookie)) who.cookies.delete(pair.slice(0, at));
    else who.cookies.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return result;
}
const command = (who, state, type, extra = {}, expected = 200) => api(who, '/api/game', { type, code: state.code, expectedRound: state.round, expectedDrawCount: state.draws.length, requestId: crypto.randomUUID(), ...extra }, expected);
await api(admin, '/api/staff', { password: process.env.BINGO_STAFF_PASSWORD });
for (const [who, name] of [[device, '停止対象'], [other, '通常の登録端末']]) {
  const invite = await api(admin, '/api/devices', { action: 'invite', kind: 'company' });
  who.device = (await api(who, '/api/devices', { action: 'accept', invite: invite.token, name })).device;
}
async function prepare(title) {
  const game = await api(admin, '/api/game', { type: 'create', title }, 200, crypto.randomUUID().replaceAll('-', '').repeat(2));
  await api(null, '/api/game', { type: 'join', code: game.code, requestId: crypto.randomUUID(), name: '検証用参加者' }, 200, crypto.randomUUID().replaceAll('-', '').repeat(2));
  let state = await command(device, game, 'start');
  state = await command(device, state, 'set-draw-mode', { mode: 'manual' });
  return command(device, state, 'draw');
}
let state = await prepare('停止端末からの管理者強制終了');
const event = await prepare('停止端末からのイベント終了');
const browser = await prepare('画面確認：停止した端末のゲーム');
await command(other, state, 'end', { isAdmin: true, operator: { isAdmin: true } }, 409);
await api(admin, '/api/devices', { action: 'revoke', id: device.device.id });
await command(device, state, 'end', {}, 401);
const revokedWithAdmin = { ...device, cookies: new Map([...device.cookies, ...admin.cookies]) };
await command(revokedWithAdmin, state, 'end', {}, 401);
// A registered management device retains its legitimate administrator session.
await api(admin, '/api/devices', { action: 'register-self', name: '管理用端末' });
const status = await api(admin, '/api/staff'); assert.equal(status.access.kind, 'company'); assert.equal(status.admin, true);
const reqId = crypto.randomUUID();
state = await command(admin, state, 'end', { requestId: reqId });
assert.equal(state.status, 'ended'); assert.equal(state.draws.length, 1); assert.equal(state.controller, null); assert.equal(state.spin, null);
const retry = await command(admin, state, 'end', { requestId: reqId }); assert.equal(retry.version, state.version);
state = await command(admin, state, 'next-round'); assert.equal(state.round, 2); assert.equal(state.cards.length, 1);
const closed = await command(admin, event, 'close-event');
assert.equal(closed.closed, true); assert.equal(closed.history[0].draws.length, 1); assert.equal(closed.controller, null);
const persisted = await api(admin, '/api/game?code=' + closed.code + '&role=host'); assert.equal(persisted.closed, true);
const games = await api(admin, '/api/devices?view=games'); assert.ok(!games.games.some(g => g.code === closed.code));
console.log(JSON.stringify({ passed: true, realApiAndAuth: true, revokedDeviceRejected: true, revokedWithAdminRejected: true, spoofedAdminRejected: true, registeredAdminCanEnd: true, resultPreserved: true, nextRoundWorks: true, closedEventRemoved: true, browserUrl: base + '/?room=' + browser.code + '&role=host' }));
