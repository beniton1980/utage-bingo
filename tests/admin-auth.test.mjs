import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { loadEffectiveStaffConfig, verifyAdminPassword, validateNewAdminPassword, changeAdminPassword } from '../lib/admin-auth.ts';
import { createStaffToken, verifyStaffToken, validStaffPassword, staffCookie } from '../lib/staff-auth.ts';
import { DEVICE_COOKIE, enrollDevice, readAccess } from '../lib/device-auth.ts';

// Isolated in-memory Postgres and invented credentials only. Never load an env file.
const bootstrap = { password: 'Bootstrap-Only-' + crypto.randomUUID(), secret: crypto.randomUUID().repeat(2) };
const newPassword = 'Aa1!abcdefgh';
const nextPassword = 'Bb2@ijklmnop';
const now = Date.now();
const actor = { id: 'admin:isolated-test', name: 'Test admin', kind: 'admin', gameCode: null, expiresAt: now + 100000 };
const input = (currentPassword = bootstrap.password, password = newPassword) => ({ currentPassword, newPassword: password, confirmPassword: password });
const request = cookie => new Request('https://bingo.example.test/api/game', { headers: { cookie } });
let db;

before(async () => {
  db = new PGlite();
  const journal = JSON.parse(await readFile(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
  for (const migration of journal.entries) await db.exec(await readFile(new URL('../drizzle/' + migration.tag + '.sql', import.meta.url), 'utf8'));
});
beforeEach(async () => { await db.exec('DELETE FROM bingo_admin_credentials; DELETE FROM bingo_device_audit'); });
after(async () => db?.close());

test('initial configuration retains the existing bootstrap login and legacy signed session', async () => {
  const effective = await loadEffectiveStaffConfig(db, bootstrap);
  assert.deepEqual(effective, bootstrap);
  assert.equal(await verifyAdminPassword(bootstrap.password, effective), true);
  for (const password of [undefined, '', 'wrong', 'a'.repeat(513)]) assert.equal(await verifyAdminPassword(password, effective), false);
  const token = createStaffToken(bootstrap, now).token;
  assert.ok(verifyStaffToken(token, effective, now));
  assert.equal((await readAccess(db, request(staffCookie(token).split(';')[0]), bootstrap, now)).kind, 'admin');
});

test('new passwords require all four ASCII classes, minimum length, confirmation and a bounded length', async () => {
  assert.doesNotThrow(() => validateNewAdminPassword(newPassword));
  assert.doesNotThrow(() => validateNewAdminPassword('Aa1!' + 'x'.repeat(124)));
  for (const invalid of [null, '', 'Aa1!abcdefg', 'aa1!abcdefgh', 'AA1!ABCDEFGH', 'Aab!abcdefgh', 'Aa12abcdefgh', 'Aa12漢字漢字漢字漢字', 'Aa1!abc\ndefgh', 'Aa1!' + 'x'.repeat(125)]) {
    assert.throws(() => validateNewAdminPassword(invalid), e => e.code === 'PASSWORD_POLICY_REJECTED');
  }
  await assert.rejects(changeAdminPassword(db, bootstrap, { ...input(), confirmPassword: nextPassword }, actor.id, now), e => e.code === 'PASSWORD_CONFIRMATION_MISMATCH');
  await assert.rejects(changeAdminPassword(db, bootstrap, input('wrong'), actor.id, now), e => e.status === 401 && e.code === 'CURRENT_PASSWORD_INCORRECT');
  assert.equal((await db.query('SELECT * FROM bingo_admin_credentials')).rows.length, 0);
  assert.equal((await db.query('SELECT * FROM bingo_device_audit')).rows.length, 0);
});

test('password change stores only a salted slow hash and atomically invalidates all old admin cookies', async () => {
  const oldToken = createStaffToken(bootstrap, now).token;
  const secondOldToken = createStaffToken(bootstrap, now).token;
  const changed = await changeAdminPassword(db, bootstrap, input(), actor.id, now);
  const effective = await loadEffectiveStaffConfig(db, bootstrap);
  assert.deepEqual(changed.config, effective);
  assert.equal(await verifyAdminPassword(newPassword, effective), true);
  assert.equal(await verifyAdminPassword(bootstrap.password, effective), false, 'bootstrap is never a password fallback');
  assert.equal(validStaffPassword(bootstrap.password, effective), false, 'legacy synchronous helper fails closed with a stored password');
  assert.equal(verifyStaffToken(oldToken, effective, now), null);
  assert.equal(verifyStaffToken(secondOldToken, effective, now), null);
  assert.equal(await readAccess(db, request(staffCookie(oldToken).split(';')[0]), bootstrap, now), null, 'legacy access branch reloads the DB epoch');
  const currentToken = createStaffToken(effective, now).token;
  assert.ok(verifyStaffToken(currentToken, effective, now));
  const serialized = JSON.stringify((await db.query('SELECT * FROM bingo_admin_credentials')).rows);
  assert.match(serialized, /scrypt-v1\$32768\$8\$3\$/);
  assert.ok(!serialized.includes(newPassword)); assert.ok(!serialized.includes(bootstrap.password));
  assert.ok(!Buffer.from(currentToken.split('.')[0], 'base64url').toString().includes(effective.passwordHash));
  const audit = (await db.query('SELECT * FROM bingo_device_audit')).rows;
  assert.equal(audit.length, 1); assert.equal(audit[0].action, 'password-changed'); assert.equal(audit[0].actor_id, actor.id);
});

test('concurrent first password changes have one winner and one audit entry; stale bootstrap cannot overwrite it', async () => {
  const results = await Promise.allSettled([
    changeAdminPassword(db, bootstrap, input(), actor.id, now),
    changeAdminPassword(db, bootstrap, input(bootstrap.password, nextPassword), actor.id, now),
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected').length, 1);
  const rejected = results.find(r => r.status === 'rejected');
  assert.equal(rejected.reason.status, 409); assert.equal(rejected.reason.code, 'PASSWORD_CHANGED');
  const winnerPassword = results[0].status === 'fulfilled' ? newPassword : nextPassword;
  assert.equal(await verifyAdminPassword(winnerPassword, await loadEffectiveStaffConfig(db, bootstrap)), true);
  assert.equal((await db.query('SELECT * FROM bingo_device_audit')).rows.length, 1);
  await assert.rejects(changeAdminPassword(db, bootstrap, input(), actor.id, now), e => e.code === 'PASSWORD_CHANGED');
});

test('later changes require the current password, rotate the epoch and reject stale updates', async () => {
  const first = await changeAdminPassword(db, bootstrap, input(), actor.id, now);
  const firstToken = createStaffToken(first.config, now).token;
  await assert.rejects(changeAdminPassword(db, first.config, input(), actor.id, now), e => e.code === 'CURRENT_PASSWORD_INCORRECT');
  await assert.rejects(changeAdminPassword(db, first.config, input(newPassword), actor.id, now), e => e.code === 'PASSWORD_UNCHANGED');
  const second = await changeAdminPassword(db, first.config, input(newPassword, nextPassword), actor.id, now + 1);
  assert.notEqual(first.config.credentialVersion, second.config.credentialVersion);
  assert.equal(verifyStaffToken(firstToken, second.config, now + 1), null);
  assert.equal(await verifyAdminPassword(nextPassword, second.config), true);
  assert.equal(await verifyAdminPassword(newPassword, second.config), false);
  await assert.rejects(changeAdminPassword(db, first.config, input(newPassword, 'Cc3#qrstuvwx'), actor.id, now + 2), e => e.code === 'PASSWORD_CHANGED');
  assert.equal((await db.query('SELECT * FROM bingo_device_audit')).rows.length, 2);
});

test('registered company devices survive administrator password changes without receiving administrator authority', async () => {
  const device = await enrollDevice(db, 'Company tablet', null, actor, bootstrap, now);
  const cookie = DEVICE_COOKIE + '=' + device.token;
  const before = await readAccess(db, request(cookie), bootstrap, now);
  assert.equal(before.kind, 'company');
  await changeAdminPassword(db, bootstrap, input(), actor.id, now);
  const after = await readAccess(db, request(cookie), bootstrap, now);
  assert.equal(after.id, before.id); assert.equal(after.kind, 'company');
});

test('malformed stored credentials fail closed instead of accepting the environment password', async () => {
  await changeAdminPassword(db, bootstrap, input(), actor.id, now);
  await db.query("UPDATE bingo_admin_credentials SET password_hash = 'broken'");
  await assert.rejects(loadEffectiveStaffConfig(db, bootstrap), e => e.code === 'STAFF_AUTH_UNAVAILABLE');
  await assert.rejects(verifyAdminPassword(bootstrap.password, { ...bootstrap, passwordHash: 'broken', credentialVersion: crypto.randomUUID() }), e => e.code === 'STAFF_AUTH_UNAVAILABLE');
  await assert.rejects(verifyAdminPassword(bootstrap.password, { ...bootstrap, credentialVersion: crypto.randomUUID() }), e => e.code === 'STAFF_AUTH_UNAVAILABLE');
});

test('every stored password receives a fresh random salt even when setting the same password in separate installs', async () => {
  const first = await changeAdminPassword(db, bootstrap, input(), actor.id, now);
  await db.query('DELETE FROM bingo_admin_credentials');
  const second = await changeAdminPassword(db, bootstrap, input(), actor.id, now);
  assert.notEqual(first.config.passwordHash, second.config.passwordHash);
  assert.notEqual(first.config.credentialVersion, second.config.credentialVersion);
});
