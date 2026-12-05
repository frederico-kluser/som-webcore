// Unit tests of the decision table's metrics on hand-computed examples:
//   node --test bench/decision-table/metrics.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  accuracy,
  argmax,
  auroc,
  benjaminiHochberg,
  booleanMetrics,
  bootstrap,
  brier,
  chanceCorrected,
  compare,
  dqi,
  ece,
  eceFloor,
  fitTemperature,
  groupKey,
  markFamily,
  mcnemarMidP,
  mde,
  nll,
  pairedDelta,
  percentileInterval,
  refit,
  releaseDelta,
  rng,
  scoreMetrics,
  signedGap,
  temper,
  typeEce,
  weightedKappa,
} from './metrics.mjs';

const close = (/** @type {number | null} */ a, /** @type {number} */ b, eps = 1e-9) => assert.ok(a !== null && Math.abs(a - b) <= eps, `${a} != ${b}`);

/** @returns {import('./metrics.mjs').Rec} */
const rec = (/** @type {string} */ id, /** @type {'boolean' | 'choice' | 'score'} */ type, /** @type {number} */ gold, /** @type {number[] | null} */ p, lang = 'en') => ({ id, lang, type, K: p ? p.length : 2, gold, p });

test('argmax keeps the first of tied values', () => {
  assert.equal(argmax([0.2, 0.5, 0.5]), 1);
  assert.equal(argmax([0.5, 0.5]), 0);
});

test('accuracy and chance-corrected accuracy', () => {
  // K = 2, 4, 4, 5; three right: acc 0.75, c̄ = (1/2 + 1/4 + 1/4 + 1/5)/4 = 0.3, κc = 0.45/0.7.
  const rs = [
    rec('a', 'choice', 0, [0.9, 0.1]),
    rec('b', 'choice', 1, [0.4, 0.3, 0.2, 0.1]),
    rec('c', 'choice', 2, [0.1, 0.1, 0.7, 0.1]),
    rec('d', 'choice', 4, [0.1, 0.1, 0.1, 0.1, 0.6]),
  ];
  close(accuracy(rs), 0.75);
  close(chanceCorrected(rs), 0.45 / 0.7);
  // An unanswered item counts as wrong; its probabilities are uniform.
  close(accuracy([...rs, { id: 'e', lang: 'en', type: 'choice', K: 3, gold: 0, p: null }]), 0.6);
});

test('AUROC counts pairs, ties one half', () => {
  // Positives 0.9 and 0.7; negatives 0.8, 0.6, 0.5: 5 of 6 pairs ordered.
  close(auroc([0.9, 0.8, 0.7, 0.6, 0.5], [true, false, true, false, false]), 5 / 6);
  close(auroc([0.5, 0.5], [true, false]), 0.5);
  close(auroc([0.2, 0.4, 0.4, 0.9], [false, true, false, true]), (1 + 1 + 0.5 + 1) / 4);
  assert.equal(auroc([0.1, 0.2], [true, true]), null);
});

test('boolean metrics read P(true) from the first probability', () => {
  const rs = [rec('a', 'boolean', 0, [0.8, 0.2]), rec('b', 'boolean', 0, [0.4, 0.6]), rec('c', 'boolean', 1, [0.3, 0.7]), rec('d', 'boolean', 1, [0.6, 0.4])];
  const m = booleanMetrics(rs);
  close(m.auroc, 0.75); // positives 0.8, 0.4 against negatives 0.3, 0.6: 3 of 4
  close(m.accuracy, 0.5);
  close(m.balancedAccuracy, 0.5);
  close(m.shareTrue, 0.5);
});

test('weighted κ equals Cohen\'s on one scale', () => {
  // K = 3, gold 0 0 1 2, prediction 0 1 1 1: linear Do = 0.25, De = 0.375, κ = 1/3 (worked by hand).
  const g = [0, 0, 1, 2].map((x) => x / 2);
  const p = [0, 1, 1, 1].map((x) => x / 2);
  close(weightedKappa(g, p, 1), 1 / 3);
  // Quadratic: Do = 0.125, De = 3.5/16, κ = 1 − 0.125/0.21875.
  close(weightedKappa(g, p, 2), 1 - 0.125 / 0.21875);
  close(weightedKappa([0, 0.5, 1], [0, 0.5, 1], 1), 1);
});

test('score metrics: κ, expected-level MAE and within-one only at K ≥ 5', () => {
  const rs = [
    rec('a', 'score', 0, [0.7, 0.2, 0.1, 0]),
    rec('b', 'score', 3, [0, 0.1, 0.3, 0.6]),
    rec('c', 'score', 1, [0.1, 0.2, 0.6, 0.1]),
    rec('d', 'score', 4, [0, 0, 0.1, 0.6, 0.3]),
  ];
  const m = scoreMetrics(rs);
  close(m.exactAccuracy, 0.5);
  // Expected levels 0.4, 2.5, 1.7, 3.2 against 0, 3, 1, 4: errors 0.4/3, 0.5/3, 0.7/3, 0.8/4.
  close(m.maeExpected, (0.4 / 3 + 0.5 / 3 + 0.7 / 3 + 0.8 / 4) / 4);
  assert.equal(m.withinOneItems, 1);
  close(m.withinOne, 1);
  const g = [0, 1, 1 / 3, 1];
  const p = [0, 1, 2 / 3, 0.75];
  close(m.kappaLinear, weightedKappa(g, p, 1));
});

test('DQI averages the three clipped headlines', () => {
  // κc 0.5 (acc 0.75 at chance 0.5), AUROC 0.8 → 0.6, κlin 0.4 would give 50; here κlin is 1 → (0.5 + 0.6 + 1)/3.
  const choice = [rec('a', 'choice', 0, [0.6, 0.4]), rec('b', 'choice', 0, [0.6, 0.4]), rec('c', 'choice', 0, [0.6, 0.4]), rec('d', 'choice', 1, [0.6, 0.4])];
  const boolean = [rec('e', 'boolean', 0, [0.9, 0.1]), rec('f', 'boolean', 0, [0.6, 0.4]), rec('g', 'boolean', 1, [0.7, 0.3]), rec('h', 'boolean', 1, [0.2, 0.8]), rec('i', 'boolean', 0, [0.8, 0.2])];
  const score = [rec('j', 'score', 0, [0.9, 0.1, 0]), rec('k', 'score', 2, [0, 0.1, 0.9])];
  close(booleanMetrics(boolean).auroc, 5 / 6);
  close(dqi({ choice, boolean, score }), (100 * (0.5 + (2 * 5) / 6 - 1 + 1)) / 3);
  // Below chance clips to 0.
  close(dqi({ choice: [rec('x', 'choice', 1, [0.9, 0.1])] }), 0);
});

test('NLL and multiclass Brier', () => {
  const rs = [rec('a', 'choice', 0, [0.7, 0.2, 0.1])];
  close(nll(rs), -Math.log(0.7));
  close(brier(rs), 0.09 + 0.04 + 0.01);
});

test('ECE with equal-width and equal-mass bins', () => {
  // Four predictions: confidences 0.95, 0.85, 0.65, 0.55; outcomes 1, 0, 1, 1.
  const conf = [0.95, 0.85, 0.65, 0.55];
  const hit = [1, 0, 1, 1];
  // Equal width, 10 bins: each in its own bin: (|1 − .95| + |0 − .85| + |1 − .65| + |1 − .55|)/4.
  close(ece(conf, hit, { bins: 10, scheme: 'width' }), (0.05 + 0.85 + 0.35 + 0.45) / 4);
  // Equal mass, 2 bins: {0.55, 0.65} → |1 − 0.6| = 0.4 and {0.85, 0.95} → |0.5 − 0.9| = 0.4.
  close(ece(conf, hit, { bins: 2, scheme: 'mass' }), 0.4);
  // A confidence of 1 falls in the last equal-width bin.
  close(ece([1], [1], { bins: 10, scheme: 'width' }), 0);
});

test('typed ECE: top label, P(true) and classwise', () => {
  const rs = [rec('a', 'boolean', 0, [0.8, 0.2]), rec('b', 'boolean', 1, [0.3, 0.7])];
  // P(true) 0.8 (true) and 0.3 (false) in 10 width bins: |1 − 0.8| and |0 − 0.3|.
  close(typeEce(rs, 'true', { bins: 10, scheme: 'width' }), (0.2 + 0.3) / 2);
  // Top label: confidence 0.8 right, 0.7 right.
  close(typeEce(rs, 'top', { bins: 10, scheme: 'width' }), (0.2 + 0.3) / 2);
  const sc = [rec('c', 'score', 0, [0.6, 0.4]), rec('d', 'score', 1, [0.2, 0.8])];
  // Class 0: (0.6, 1), (0.2, 0) → (0.4 + 0.2)/2; class 1: (0.4, 0), (0.8, 1) → (0.4 + 0.2)/2.
  close(typeEce(sc, 'classwise', { bins: 10, scheme: 'width' }), 0.3);
  close(signedGap(sc), (0.6 + 0.8) / 2 - 1);
});

test('the noise floor is near zero only for confident models', () => {
  const sure = Array.from({ length: 50 }, (_, i) => rec(`s${i}`, 'boolean', 0, [1, 0]));
  close(eceFloor(sure, 'true', { bins: 10, scheme: 'mass' }, 20), 0);
  const unsure = Array.from({ length: 50 }, (_, i) => rec(`u${i}`, 'boolean', i % 2, [0.5, 0.5]));
  const floor = /** @type {number} */ (eceFloor(unsure, 'true', { bins: 10, scheme: 'mass' }, 200));
  assert.ok(floor > 0.02 && floor < 0.2, `floor ${floor}`);
});

test('temperature scaling from probabilities', () => {
  const p = [0.7, 0.2, 0.1];
  temper(p, 1).forEach((x, k) => close(x, p[k], 1e-12));
  // T = 2 takes square roots before renormalizing.
  const s = Math.sqrt(0.7) + Math.sqrt(0.2) + Math.sqrt(0.1);
  temper(p, 2).forEach((x, k) => close(x, Math.sqrt(p[k]) / s, 1e-12));
  // Over-confident and right only 60% of the time: the fitted T is above 1 and lowers the NLL.
  const rs = Array.from({ length: 100 }, (_, i) => rec(`t${i}`, 'boolean', i % 5 < 3 ? 0 : 1, [0.95, 0.05]));
  const t = fitTemperature(rs);
  assert.ok(t > 1, `T ${t}`);
  const fitted = rs.map((r) => ({ ...r, p: temper(/** @type {number[]} */ (r.p), t) }));
  assert.ok(/** @type {number} */ (nll(fitted)) < /** @type {number} */ (nll(rs)));
  // The best temperature puts P(true) at the observed 0.6.
  close(fitted[0].p[0], 0.6, 1e-4);
});

test('out-of-fold re-fitting keeps every record and pools small groups', () => {
  const rs = Array.from({ length: 30 }, (_, i) => rec(`r${String(i).padStart(2, '0')}`, 'boolean', i % 3 === 0 ? 1 : 0, [0.9, 0.1]));
  const small = [rec('z1', 'choice', 0, [0.5, 0.3, 0.2]), rec('z2', 'choice', 1, [0.5, 0.3, 0.2])];
  const key = groupKey([...rs, ...small]);
  assert.equal(key(rs[0]), 'boolean/2');
  assert.equal(key(small[0]), 'choice/pooled');
  const { records, temperatures } = refit([...rs, ...small], key);
  assert.equal(records.length, 32);
  assert.deepEqual(records.map((r) => r.id), [...rs, ...small].map((r) => r.id));
  assert.equal(temperatures['boolean/2'].length, 5);
});

test('McNemar mid-p, Benjamini–Hochberg and the MDE', () => {
  // b = 2, c = 8: P(X ≤ 2) = 56/1024, P(X = 2) = 45/1024, mid-p = 2·56/1024 − 45/1024 = 67/1024.
  close(mcnemarMidP(2, 8), 67 / 1024);
  close(mcnemarMidP(8, 2), 67 / 1024);
  close(mcnemarMidP(0, 0), 1);
  close(mcnemarMidP(5, 5), 1);
  const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.2]);
  [0.04, 0.16 / 3, 0.16 / 3, 0.2].forEach((x, i) => close(q[i], x));
  // The report's table: 10% discordant items on 300 paired items → 5.1 points.
  close(Math.round(mde(0.1, 300) * 1000) / 10, 5.1);
  close(Math.round(mde(0.1, 50) * 1000) / 10, 12.5);
});

test('bootstrap intervals are seeded and stratified', () => {
  const a = [[1, 1, 1, 1], [0, 0, 0, 0]];
  const stat = (/** @type {number[][]} */ res) => res.flat().reduce((s, x) => s + x, 0) / 8;
  // Each stratum keeps its size, so the mean never moves.
  assert.deepEqual(bootstrap(a, stat, { draws: 200 }), [0.5, 0.5]);
  const b = [[0, 1, 0, 1, 1, 0, 1, 0]];
  const one = bootstrap(b, stat, { draws: 500, seed: 3 });
  const two = bootstrap(b, stat, { draws: 500, seed: 3 });
  assert.deepEqual(one, two);
  assert.ok(one && one[0] < 0.5 && one[1] > 0.5);
  const r = rng(1);
  const xs = Array.from({ length: 1000 }, r);
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test('paired comparison counts discordant items', () => {
  const a = [rec('a', 'choice', 0, [0.9, 0.1]), rec('b', 'choice', 0, [0.9, 0.1]), rec('c', 'choice', 0, [0.1, 0.9]), rec('d', 'choice', 0, [0.1, 0.9])];
  const b = [rec('a', 'choice', 0, [0.9, 0.1]), rec('b', 'choice', 0, [0.1, 0.9]), rec('c', 'choice', 0, [0.9, 0.1]), rec('d', 'choice', 0, [0.9, 0.1])];
  const c = compare(a, b, { draws: 200 });
  assert.equal(c.onlyA, 1);
  assert.equal(c.onlyB, 2);
  close(c.delta, 0.25);
  close(c.midP, mcnemarMidP(1, 2));
  close(c.mde, mde(3 / 4, 4));
});

test('a family of deltas is marked after Benjamini–Hochberg with false-coverage-rate intervals', () => {
  const line = (/** @type {number} */ lo, /** @type {number} */ hi) => Array.from({ length: 101 }, (_, i) => lo + ((hi - lo) * i) / 100);
  const family = [
    { delta: 0.2, midP: 0.001, values: line(0.1, 0.3) },
    { delta: -0.05, midP: 0.5, values: line(-0.2, 0.1) },
    { delta: 0.1, midP: 0.01, values: line(-0.01, 0.21) },
    { delta: -0.2, midP: 0.002, values: line(-0.3, -0.1) },
  ];
  // BH over 4: 0.001 → 0.004, 0.002 → 0.004, 0.01 → 0.01333, 0.5 → 0.5. Three selected, so the
  // corrected intervals are at level 1 − 3·0.05/4 = 96.25%: the third (lower end −0.0059) keeps zero.
  const marks = markFamily(family);
  assert.deepEqual(marks.map((m) => m.mark), ['▲', '≈', '≈', '▼']);
  [0.004, 0.5, 0.04 / 3, 0.004].forEach((q, i) => close(marks[i].q, q, 1e-12));
  const ci = /** @type {[number, number]} */ (marks[2].correctedCi);
  close(ci[0], -0.01 + 0.22 * 0.01875, 1e-12);
  assert.deepEqual(percentileInterval([]), null);
});

test('paired release deltas of each headline', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `c${i}`);
  const before = ids.map((id) => rec(id, 'choice', 0, [0.3, 0.7]));
  const after = ids.map((id) => rec(id, 'choice', 0, [0.8, 0.2]));
  // κc goes from −1 (always wrong at chance 0.5) to 1: Δ = 2, b = 0, c = 10, mid-p = 1/1024.
  const d = pairedDelta(before, after, (rs) => chanceCorrected(rs), { draws: 300 });
  assert.equal(d.n, 10);
  close(d.delta, 2);
  assert.deepEqual([d.onlyA, d.onlyB], [0, 10]);
  close(d.midP, 1 / 1024);
  assert.deepEqual(d.deltaCi, [2, 2]);
  const rows = releaseDelta(before, after, { draws: 300 });
  assert.deepEqual(rows.map((r) => `${r.lang}/${r.type}`), ['en/choice', 'all/choice']);
  assert.deepEqual(rows.map((r) => r.mark), ['▲', '▲']);
  assert.equal(pairedDelta(before, [rec('other', 'choice', 0, [0.5, 0.5])], (rs) => accuracy(rs)).n, 0);
});
