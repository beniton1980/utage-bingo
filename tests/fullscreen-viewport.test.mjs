import test from 'node:test';
import assert from 'node:assert/strict';
import { syncViewportFit, viewportContent } from '../lib/fullscreen-viewport.ts';

const base = 'width=device-width, initial-scale=1';

test('cover is added only for full screen and removed again on exit', () => {
  assert.equal(viewportContent(base, true), base + ', viewport-fit=cover');
  assert.equal(viewportContent(base + ', viewport-fit=cover', false), base);
  assert.equal(viewportContent(base, false), base);
});

test('repeated changes never duplicate cover or drop other viewport settings', () => {
  const once = viewportContent(base, true);
  assert.equal(viewportContent(once, true), once);
  assert.equal(viewportContent('width=device-width,viewport-fit=auto,initial-scale=1', true), base + ', viewport-fit=cover');
});

test('the page viewport follows the real full screen state of the document', () => {
  const meta = { content: base };
  const doc = { fullscreenElement: null, querySelector: () => meta };
  syncViewportFit(doc);
  assert.equal(meta.content, base);
  doc.fullscreenElement = {};
  syncViewportFit(doc);
  assert.equal(meta.content, base + ', viewport-fit=cover');
  doc.fullscreenElement = null;
  syncViewportFit(doc);
  assert.equal(meta.content, base);
  assert.doesNotThrow(() => syncViewportFit({ fullscreenElement: {}, querySelector: () => null }));
});
