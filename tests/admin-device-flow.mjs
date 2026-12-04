import assert from 'node:assert/strict';

// This test changes an administrator password. Run only against a local server
// explicitly configured with an isolated test database and an ephemeral password.
const base = process.argv[2] || 'http://127.0.0.1:5179';
assert.match(base, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/, 'Password acceptance tests are local-only');
assert.equal(process.env.BINGO_AUTH_TEST_DATABASE_ISOLATED, '1', 'Explicitly confirm the local server uses an isolated database');
const originalPassword = process.env.BINGO_STAFF_PASSWORD;
const strong = value => typeof value === 'string' && value.length >= 12 && value.length <= 128
  && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[!-/:-@[-`{-~]/.test(value);
assert.ok(strong(originalPassword), 'Set a strong ephemeral BINGO_STAFF_PASSWORD so the test can restore it');
const replacementPassword = 'Local-Test-' + crypto.randomUUID() + '-Aa7!';
const STAFF_COOKIE = '__Host-utage_staff', DEVICE_COOKIE = '__Host-utage_device';
const admin = new Map(), tablet = new Map();
let passwordChanged = false, registeredDevice = null, forgotten = false;

async function api(jar, path, { body, method = body ? 'POST' : 'GET', expected = 200, origin = base } = {}) {
  const response = await fetch(base + path, {
    method, redirect: 'error', headers: {
      ...(jar?.size ? { cookie: [...jar].map(([key, value]) => key + '=' + value).join('; ') } : {}),
      ...(method !== 'GET' ? { origin } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    }, body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  // Never include a request body, cookie, or returned credential in failure logs.
  assert.equal(response.status, expected, method + ' ' + path + ': ' + (result.code || 'unexpected status'));
  const cookies = response.headers.getSetCookie();
  for (const value of cookies) {
    const pair = value.split(';')[0], separator = pair.indexOf('=');
    if (/Max-Age=0(?:;|$)/.test(value)) jar?.delete(pair.slice(0, separator));
    else jar?.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  return { result, cookies };
}
const login = (jar, password, expected = 200) => api(jar, '/api/staff', { body: { password }, expected });
const status = async jar => (await api(jar, '/api/staff')).result;
const change = (jar, currentPassword, newPassword, options = {}) => api(jar, '/api/admin/password', {
  body: { currentPassword, newPassword, confirmPassword: newPassword }, ...options,
});

try {
  const anonymous = await status(new Map());
  assert.equal(anonymous.authenticated, false);
  assert.equal(anonymous.admin, false);
  const staleClient = await api(new Map(), '/api/devices', { body: { action: 'renew-self' }, expected: 409 });
  assert.equal(staleClient.result.code, 'CLIENT_UPDATE_REQUIRED');
  assert.match(staleClient.result.error, /利用日数制限はなくなりました/);
  assert.match(staleClient.result.error, /再読み込み/);
  assert.deepEqual(staleClient.cookies, [], 'Retired actions never change administrator or device cookies');
  await api(new Map(), '/api/devices', { expected: 401 });
  await login(admin, originalPassword);
  const originalSession = new Map(admin);
  assert.equal((await status(admin)).admin, true);
  assert.equal((await status(admin)).adminFresh, true);

  const invitation = (await api(admin, '/api/devices', { body: { action: 'invite', kind: 'company' } })).result;
  // Accepting a registration never inherits an administrator login from that browser.
  tablet.set(STAFF_COOKIE, admin.get(STAFF_COOKIE));
  const enrollment = await api(tablet, '/api/devices', { body: {
    action: 'accept', invite: invitation.token, name: '[検証] 管理者分離タブレット',
  } });
  registeredDevice = enrollment.result.device.id;
  assert.equal(enrollment.result.device.expiresAt, null);
  assert.equal(tablet.has(STAFF_COOKIE), false);
  assert.ok(tablet.has(DEVICE_COOKIE));
  assert.ok(enrollment.cookies.some(value => value.startsWith(DEVICE_COOKIE + '=') && /Max-Age=34560000(?:;|$)/.test(value)));
  const registered = await api(tablet, '/api/staff');
  assert.equal(registered.result.authenticated, true);
  assert.equal(registered.result.admin, false);
  assert.equal(registered.result.access.kind, 'company');
  assert.equal(registered.result.access.expiresAt, null);
  assert.ok(registered.cookies.some(value => value.startsWith(DEVICE_COOKIE + '=') && /Max-Age=34560000(?:;|$)/.test(value)));
  await api(tablet, '/api/devices?view=games');
  await api(tablet, '/api/devices', { expected: 401 });
  await api(tablet, '/api/devices', { body: { action: 'invite', kind: 'company' }, expected: 401 });
  await change(tablet, originalPassword, replacementPassword, { expected: 401 });

  // Ordinary administrator logout leaves the separately registered tablet usable.
  const combined = new Map([...admin, ...tablet]);
  await api(combined, '/api/staff', { method: 'DELETE' });
  assert.equal(combined.has(STAFF_COOKIE), false);
  assert.equal(combined.has(DEVICE_COOKIE), true);
  const loggedOut = await status(combined);
  assert.equal(loggedOut.admin, false);
  assert.equal(loggedOut.authenticated, true);
  assert.equal(loggedOut.access.id, registeredDevice);

  const crossOrigin = await change(admin, originalPassword, replacementPassword, { expected: 403, origin: 'https://other.example.test' });
  assert.ok(crossOrigin.result.code);
  assert.equal((await change(admin, originalPassword, 'abcdefghijklmnop', { expected: 400 })).result.code, 'PASSWORD_POLICY_REJECTED');
  assert.equal((await api(admin, '/api/admin/password', { expected: 400, body: {
    currentPassword: originalPassword, newPassword: replacementPassword, confirmPassword: replacementPassword + 'x',
  } })).result.code, 'PASSWORD_CONFIRMATION_MISMATCH');
  assert.equal((await change(admin, replacementPassword, replacementPassword, { expected: 401 })).result.code, 'CURRENT_PASSWORD_INCORRECT');

  const previousCookie = admin.get(STAFF_COOKIE);
  const changed = await change(admin, originalPassword, replacementPassword);
  passwordChanged = true;
  assert.equal(changed.result.changed, true);
  assert.notEqual(admin.get(STAFF_COOKIE), previousCookie);
  assert.equal((await status(admin)).admin, true);
  const obsolete = await status(originalSession);
  assert.equal(obsolete.admin, false);
  assert.equal(obsolete.authenticated, false);
  await api(originalSession, '/api/devices', { expected: 401 });
  await login(new Map(), originalPassword, 401);
  await login(admin, replacementPassword);
  const preserved = await status(tablet);
  assert.equal(preserved.admin, false);
  assert.equal(preserved.authenticated, true);
  assert.equal(preserved.access.id, registeredDevice);
  assert.equal(preserved.access.expiresAt, null);
  const listing = (await api(admin, '/api/devices')).result.devices.find(device => device.id === registeredDevice);
  assert.equal(listing.active, true);
  assert.equal(listing.expiresAt, null);

  const copiedTabletCookie = new Map(tablet);
  await api(tablet, '/api/devices', { body: { action: 'forget' } });
  forgotten = true;
  assert.equal(tablet.has(DEVICE_COOKIE), false);
  assert.equal((await status(copiedTabletCookie)).authenticated, false);
  await api(copiedTabletCookie, '/api/devices?view=games', { expected: 401 });
  console.log(JSON.stringify({ passed: true, administratorDeviceSeparation: true, passwordPolicy: true,
    oldSessionsInvalidated: true, companyRegistrationPreserved: true, noCompanyExpiry: true,
    rollingBrowserCookie: true, logoutPreservesRegistration: true, explicitUnregisterRevokesCopiedCookie: true }));
} finally {
  // Restore only this isolated fixture's password. Production URLs are rejected above.
  if (passwordChanged) {
    await login(admin, replacementPassword);
    await change(admin, replacementPassword, originalPassword);
  }
  if (registeredDevice && !forgotten) {
    await login(admin, originalPassword);
    await api(admin, '/api/devices', { body: { action: 'revoke', id: registeredDevice } });
  }
  console.log(JSON.stringify({ cleanup: 'Isolated password restored; fixture registration revoked; no records deleted' }));
}
