import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceLimit, networkKey } from '../lib/request-limits.ts';

const env = { VERCEL: '1', BINGO_RATE_LIMIT_MODE: 'vercel' };
const request = new Request('https://bingo.example/api/game', { headers: { 'x-forwarded-for': '192.0.2.1', 'x-vercel-rate-limit-key': 'attacker-controlled' } });

test('hosted over-limit requests stop with 429 and retry information', async () => {
  await assert.rejects(enforceLimit(request, 'bingo-join-actor', 'actor:one', async (id, options) => {
    assert.equal(id, 'bingo-join-actor');
    assert.equal(options.rateLimitKey, 'actor:one');
    assert.equal(options.timeout, 2000);
    return { rateLimited: true };
  }, env), error => error.status === 429 && error.retryAfter === 60);
});

test('hosted checks fail closed when service or configuration is unavailable', async () => {
  await assert.rejects(enforceLimit(request, 'bingo-lookup', 'ip:one', async () => { throw new Error('offline'); }, env), error => error.status === 503);
  await assert.rejects(enforceLimit(request, 'bingo-lookup', 'ip:one', async () => ({ rateLimited: false, error: 'not-found' }), env), error => error.status === 503);
  await assert.rejects(enforceLimit(request, 'bingo-lookup', 'ip:one', async () => { throw new Error('must not run'); }, { VERCEL: '1' }), error => error.status === 503);
});

test('local isolated tests need no firewall; caller cannot supply the limiter key', async () => {
  await enforceLimit(request, 'bingo-lookup', 'ip:one', async () => { throw new Error('must not run'); }, {});
  assert.match(networkKey(request), /^ip:[a-f0-9]{64}$/);
  const modified = new Request(request.url, { headers: { 'x-forwarded-for': '192.0.2.1', 'x-vercel-rate-limit-key': 'other' } });
  assert.equal(networkKey(request), networkKey(modified));
});
