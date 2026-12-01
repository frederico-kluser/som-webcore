import assert from 'node:assert/strict';
import { test } from 'node:test';

import { erf, gelu, ropeTables } from '../src/math.js';

test('erf matches reference values to ~1e-15', () => {
  // Values from mpmath at 50 digits, rounded to doubles.
  const cases = [
    [0, 0], [1e-8, 1.1283791670955126e-8], [0.1, 0.1124629160182849], [0.5, 0.5204998778130465],
    [1, 0.8427007929497149], [1.5, 0.9661051464753108], [2, 0.9953222650189527], [2.5, 0.999593047982555],
    [3, 0.9999779095030014], [4, 0.9999999845827421], [5.5, 0.9999999999999927],
  ];
  for (const [x, want] of cases) {
    assert.ok(Math.abs(erf(x) - want) <= 2e-15, `erf(${x}) = ${erf(x)}, want ${want}`);
    assert.ok(Math.abs(erf(-x) + want) <= 2e-15, `erf(${-x})`);
  }
  assert.equal(erf(10), 1);
  assert.ok(Number.isNaN(erf(Number.NaN)));
});

test('gelu is x times the normal CDF', () => {
  assert.equal(gelu(0), 0);
  assert.ok(Math.abs(gelu(1) - 0.8413447460685429) < 1e-15);
  assert.ok(Math.abs(gelu(-1) + 0.15865525393145707) < 1e-15);
});

test('rotary tables follow the float32 computation of PyTorch', () => {
  const { cos, sin } = ropeTables(1025, 64, 160000);
  /** @param {number} t @param {number} i */
  const at = (t, i) => [cos[t * 32 + i], sin[t * 32 + i]];
  assert.deepEqual(at(0, 0), [1, 0]);
  assert.deepEqual(at(1, 0), [Math.fround(Math.cos(1)), Math.fround(Math.sin(1))]);
  const inv = Math.fround(1 / Math.fround(160000 ** Math.fround(10 / 64)));
  const [c, s] = at(1024, 5);
  assert.equal(c, Math.fround(Math.cos(Math.fround(1024 * inv))));
  assert.ok(Math.abs(c * c + s * s - 1) < 1e-6);
});
