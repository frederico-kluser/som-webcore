// The tutorial's memory advice is pure copy: it must be honest about the coarse device class and
// must always tell a low-memory or unknown-memory user to close other apps.
// Ported from the website repo, scripts/benchmark-tutorial.test.mjs at 54a1e85 (the same suite
// guards the deployed copy of this page); only the import path differs.
import assert from 'node:assert/strict';
import test from 'node:test';

const tutorial = await import(new URL('../tutorial.js', import.meta.url).href);

test('unknown device memory gets the close-other-apps advice', () => {
  const advice = tutorial.memoryAdvice(undefined);
  assert.equal(advice.tone, 'unknown');
  assert.match(advice.title, /close other apps/i);
  assert.match(advice.body, /does not report device memory/i);
  assert.equal(tutorial.memoryAdvice(null).tone, 'unknown');
  assert.equal(tutorial.memoryAdvice(0).tone, 'unknown');
});

test('4 GB or less is a low-memory warning that names the device class', () => {
  const advice = tutorial.memoryAdvice(4);
  assert.equal(advice.tone, 'low');
  assert.match(advice.title, /up to 4 GB/);
  assert.match(advice.title, /close other apps/i);
  assert.match(advice.body, /swipe them away|close other apps/i);
  assert.equal(tutorial.memoryAdvice(2).tone, 'low');
});

test('8 GB and above gets headroom advice, not a false warning', () => {
  const advice = tutorial.memoryAdvice(8);
  assert.equal(advice.tone, 'ok');
  assert.match(advice.title, /8\+ GB/);
  assert.doesNotMatch(advice.title, /close other apps/i);
  assert.match(advice.body, /closing heavy GPU or video apps/i);
});

test('the device line never claims a memory value the browser did not report', () => {
  assert.match(tutorial.deviceLine({ deviceMemory: 4, hardwareConcurrency: 8, webgpu: { adapter: { info: { vendor: 'apple', architecture: 'metal-3' } } } }), /4 GB · 8 cores · apple · metal-3/);
  assert.match(tutorial.deviceLine({}), /memory not reported/);
});

test('the budget label matches the four choices', () => {
  assert.equal(tutorial.budgetLabel(60), '1 minute');
  assert.equal(tutorial.budgetLabel(180), '3 minutes');
  assert.equal(tutorial.budgetLabel(300), '5 minutes');
  assert.equal(tutorial.budgetLabel(600), '10 minutes');
  assert.equal(tutorial.budgetLabel(120), '2 minutes');
});

test('iPhone/iPad gets a plain Google warning that promises SOM results are kept', () => {
  assert.equal(tutorial.mobileGoogleWarning(false), null, 'no warning off iPhone/iPad');
  const warning = tutorial.mobileGoogleWarning(true);
  assert.equal(warning.title, "Safari on iPhone may close the tab while loading Google's model");
  assert.match(warning.body, /678 MB/);
  assert.match(warning.body, /SOM's results are kept/);
  assert.match(warning.body, /try Google again/);
  assert.match(warning.short, /SOM's results are kept/);
});
