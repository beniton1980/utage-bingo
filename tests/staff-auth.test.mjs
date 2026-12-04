import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAFF_COOKIE, STAFF_SESSION_MS, LOGIN_WINDOW_MS, LOGIN_ATTEMPTS,
  getStaffConfig, validStaffPassword, createStaffToken, verifyStaffToken,
  readStaffSession, hasStaffSession, requireStaffSession, requireSameOrigin,
  staffCookie, consumeLoginAttempt,
} from '../lib/staff-auth.ts';

// Isolated fixtures, never deployment credentials.
const env = {
  BINGO_DEPLOYMENT_MODE: 'self-use',
  BINGO_STAFF_PASSWORD: 'staff-test-' + crypto.randomUUID(),
  BINGO_SESSION_SECRET: 'session-test-' + crypto.randomUUID(),
};
const config = getStaffConfig(env);
const now = 1_800_000_000_000;
const api = 'https://bingo.example.test/api/game';

test('staff configuration fails closed without real configuration or for a public bypass mode', () => {
  for (const invalid of [{}, { ...env, BINGO_STAFF_PASSWORD: 'short' }, { ...env, BINGO_SESSION_SECRET: '' }, { ...env, BINGO_DEPLOYMENT_MODE: 'public' }, { ...env, BINGO_SESSION_SECRET: env.BINGO_STAFF_PASSWORD }]) {
    assert.throws(() => getStaffConfig(invalid), error => error.status === 503 && error.code === 'STAFF_AUTH_UNAVAILABLE');
    assert.equal(hasStaffSession(new Request(api), now, invalid), false);
  }
  assert.equal(validStaffPassword(env.BINGO_STAFF_PASSWORD, config), true);
  for (const wrong of [undefined, '', 'wrong', env.BINGO_STAFF_PASSWORD + ' ', 'a'.repeat(513)]) assert.equal(validStaffPassword(wrong, config), false);
});

test('signed staff sessions expire and reject tampering, other keys and changed staff passwords', () => {
  const session = createStaffToken(config, now);
  assert.deepEqual(verifyStaffToken(session.token, config, now), { issuedAt: now, expiresAt: now + STAFF_SESSION_MS });
  assert.equal(verifyStaffToken(session.token, config, now + STAFF_SESSION_MS), null);
  assert.equal(verifyStaffToken(session.token, config, now - 60_001), null);
  const [body, signature] = session.token.split('.');
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), expiresAt: now + STAFF_SESSION_MS * 100 })).toString('base64url');
  assert.equal(verifyStaffToken(changed + '.' + signature, config, now), null);
  assert.equal(verifyStaffToken(session.token, { ...config, secret: crypto.randomUUID() }, now), null);
  assert.equal(verifyStaffToken(session.token, { ...config, password: crypto.randomUUID() }, now), null);
  assert.equal(verifyStaffToken('nonsense', config, now), null);
  assert.notEqual(createStaffToken(config, now).token, session.token, 'sessions receive separate nonces');
});

test('staff authentication requires the exact signed cookie, never a browser flag or host token', () => {
  const { token } = createStaffToken(config, now);
  const request = new Request(api, { headers: { Cookie: STAFF_COOKIE + '=' + token } });
  assert.equal(readStaffSession(request, config, now).expiresAt, now + STAFF_SESSION_MS);
  assert.equal(hasStaffSession(request, now, env), true);
  assert.equal(requireStaffSession(request, now, env).issuedAt, now);
  const forged = new Request(api, { headers: { Cookie: 'staff=true; isAdmin=true', Authorization: 'Bearer ' + crypto.randomUUID() } });
  assert.throws(() => requireStaffSession(forged, now, env), error => error.status === 401 && error.code === 'STAFF_AUTH_REQUIRED');
  const duplicate = new Request(api, { headers: { Cookie: STAFF_COOKIE + '=' + token + '; ' + STAFF_COOKIE + '=' + token } });
  assert.equal(readStaffSession(duplicate, config, now), null);
  const header = staffCookie(token);
  for (const option of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=43200']) assert.ok(header.includes(option));
  assert.ok(!header.includes('Domain='));
  assert.ok(staffCookie('', 0).endsWith('Max-Age=0'));
});

test('state-changing staff requests require an exact Origin and reject forged forwarded origins', () => {
  assert.doesNotThrow(() => requireSameOrigin(new Request(api, { headers: { Origin: 'https://bingo.example.test' } }), {}));
  for (const headers of [{}, { Origin: 'null' }, { Origin: 'https://evil.example.test' }, { Origin: 'https://bingo.example.test', 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://evil.example.test', 'X-Forwarded-Host': 'evil.example.test' }]) {
    assert.throws(() => requireSameOrigin(new Request(api, { headers }), {}), error => error.status === 403);
  }
});

test('explicit application origin remains exact behind a proxy and invalid configuration fails closed', () => {
  const request = new Request('http://0.0.0.0:4173/api/staff', { headers: { Origin: 'https://bingo.example.test' } });
  const hosted = { NODE_ENV: 'production', VERCEL: '1', BINGO_APP_ORIGIN: 'https://bingo.example.test' };
  assert.doesNotThrow(() => requireSameOrigin(request, hosted));
  assert.throws(() => requireSameOrigin(new Request(request.url, { headers: { Origin: 'https://attacker.example.test', Host: 'attacker.example.test', 'X-Forwarded-Host': 'attacker.example.test', 'X-Forwarded-Proto': 'https' } }), hosted), error => error.status === 403);
  for (const origin of ['https://bingo.example.test/', 'https://bingo.example.test/path', 'https://bingo.example.test?query=1', 'https://bingo.example.test#fragment', 'https://user:pass@bingo.example.test', ' https://bingo.example.test', 'https://bingo.example.test,https://other.example.test', 'http://bingo.example.test', 'not-a-url']) {
    assert.throws(() => requireSameOrigin(request, { ...hosted, BINGO_APP_ORIGIN: origin }), error => error.status === 503 && error.code === 'ORIGIN_CONFIGURATION_INVALID');
  }
});

test('HTTP app origins are restricted to development loopback and an explicit non-Vercel local preview', () => {
  for (const origin of ['http://localhost:4173', 'http://127.0.0.1:4173']) {
    const request = new Request('http://0.0.0.0:4173/api/staff', { headers: { Origin: origin } });
    assert.doesNotThrow(() => requireSameOrigin(request, { NODE_ENV: 'development', BINGO_APP_ORIGIN: origin }));
    assert.throws(() => requireSameOrigin(request, { NODE_ENV: 'production', BINGO_APP_ORIGIN: origin }), error => error.status === 503);
    assert.doesNotThrow(() => requireSameOrigin(request, { NODE_ENV: 'production', BINGO_LOCAL_PREVIEW: '1', BINGO_APP_ORIGIN: origin }));
    assert.throws(() => requireSameOrigin(request, { NODE_ENV: 'production', VERCEL: '1', BINGO_LOCAL_PREVIEW: '1', BINGO_APP_ORIGIN: origin }), error => error.status === 503);
  }
  const external = 'http://bingo.example.test';
  assert.throws(() => requireSameOrigin(new Request(external + '/api/staff', { headers: { Origin: external } }), { NODE_ENV: 'development', BINGO_LOCAL_PREVIEW: '1', BINGO_APP_ORIGIN: external }), error => error.status === 503);
});

test('Postgres login limit is atomic across concurrent attempts and resets after its fixed window', { timeout: 30_000 }, async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE bingo_staff_login_limits (bucket text PRIMARY KEY, window_started bigint NOT NULL, attempts integer NOT NULL)');
    const attempts = await Promise.allSettled(Array.from({ length: LOGIN_ATTEMPTS + 7 }, () => consumeLoginAttempt(db, now)));
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, LOGIN_ATTEMPTS);
    const blocked = attempts.filter(result => result.status === 'rejected');
    assert.equal(blocked.length, 7);
    for (const result of blocked) {
      assert.equal(result.reason.status, 429);
      assert.equal(result.reason.retryAfter, LOGIN_WINDOW_MS / 1000);
    }
    await assert.rejects(() => consumeLoginAttempt(db, now + LOGIN_WINDOW_MS - 1), error => error.status === 429 && error.retryAfter === 1);
    await consumeLoginAttempt(db, now + LOGIN_WINDOW_MS);
    const { rows } = await db.query('SELECT attempts, window_started FROM bingo_staff_login_limits');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].attempts, 1);
    assert.equal(Number(rows[0].window_started), now + LOGIN_WINDOW_MS);
  } finally { await db.close(); }
});
