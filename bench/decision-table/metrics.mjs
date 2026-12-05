#!/usr/bin/env node
// Metrics of the decision table (docs/reports/decision-table.md): one headline per type, chance at 0
// where it can be, calibration as shipped and re-fitted, stratified bootstrap intervals and paired
// comparisons. The functions are pure and unit-tested (metrics.test.mjs); main() reads the run files
// of bench/results and prints the report's tables.
//
//   node bench/decision-table/metrics.mjs [--results <file> ...] [--previous <file> ...]
//     [--baseline laya-multilingual] [--draws 10000] [--markdown <file>] [--json <file>]
//
// Without --results, each model's latest run of this table version is its current release and the
// run before it, when there is one, its previous release; --results and --previous name the files.
//
// Definitions (the report "Tabela definitiva de benchmark", 2026-12-05):
// - choice: accuracy and chance-corrected accuracy κc = (acc − c̄)/(1 − c̄), c̄ = mean of 1/K.
// - boolean: AUROC of P(true) (headline), accuracy at 0.5, balanced accuracy, share of true items.
// - score: linear-weighted κ (headline), quadratic-weighted κ, MAE of the expected level / (K − 1),
//   exact accuracy, within-one accuracy only for K ≥ 5. Levels are 0-based positions (RFC 0003);
//   weighted κ is 1 − Do/De with distances between positions normalized by K − 1, which is Cohen's
//   weighted κ when every item has the same K and stays defined when K differs between items.
// - DQI = 100 × mean(clip(κc), clip(2·AUROC − 1), clip(κlin)), each clipped to [0, 1].
// - Calibration: NLL, Brier (multiclass, 0 to 2), ECE with 10 equal-mass bins (headline), 10 and 15
//   equal-width bins, signed gap (mean confidence − accuracy) and a noise floor (the expected ECE when
//   the labels are drawn from the model's own probabilities). boolean ECE is binned on P(true), score
//   ECE is classwise over levels, choice ECE is top-label. "Re-fitted" uses one temperature per
//   (type, option count) — groups under 20 items pooled per type — fitted in 5-fold cross-validation
//   and scored out of fold; "global" fits one temperature the same way.
// - Intervals: percentile bootstrap, B = 10,000, seed 20261205, items resampled within each
//   type × language cell. Paired comparisons: McNemar mid-p on correctness, Benjamini–Hochberg at
//   q = 0.05, paired bootstrap interval of Δ accuracy, MDE δ ≈ 2.80·√(p_disc/n).
// - Release deltas: each type's headline, current release − previous release, on the same items, per
//   language row; the row's deltas are one family. A delta is marked ▲ or ▼ only when its mid-p
//   survives Benjamini–Hochberg at q = 0.05 and its false-coverage-rate interval (level 1 − R·q/m,
//   Benjamini–Yekutieli) excludes 0; otherwise ≈. The model-vs-baseline comparisons are marked the
//   same way.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { labelsOf, loadTable, TABLE_DIR } from './table.mjs';

export const SEED = 20261205;
export const BOOTSTRAP = 10_000;
export const FOLDS = 5;
export const MIN_GROUP = 20;
export const FLOOR_DRAWS = 200;
const EPS = 1e-12;

// ------------------------------------------------------------------------------------------------
// Basics

/** A seeded 32-bit generator (mulberry32): uniform in [0, 1). @param {number} seed */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear-interpolated quantile of a sorted array. @param {number[]} sorted @param {number} q */
export function quantileSorted(sorted, q) {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** @param {number[]} xs */
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Index of the largest value; ties go to the first (the run's chosen label). @param {ArrayLike<number>} p */
export function argmax(p) {
  let best = 0;
  for (let k = 1; k < p.length; k += 1) if (p[k] > p[best]) best = k;
  return best;
}

/**
 * @typedef {{ id: string, lang: string, type: 'boolean' | 'choice' | 'score', K: number, gold: number, p: number[] | null, source?: string }} Rec
 */

/** A record's probabilities, uniform when the model gave none (an unanswered item). @param {Rec} r */
export function probs(r) {
  return r.p ?? Array.from({ length: r.K }, () => 1 / r.K);
}

/** Correct when answered and the argmax is the gold (unanswered = wrong). @param {Rec} r */
export function correct(r) {
  return r.p !== null && argmax(r.p) === r.gold;
}

// ------------------------------------------------------------------------------------------------
// Headline metrics

/** @param {Rec[]} rs */
export function accuracy(rs) {
  return rs.length ? rs.filter(correct).length / rs.length : null;
}

/** κc = (acc − c̄)/(1 − c̄), c̄ = mean of 1/K. @param {Rec[]} rs */
export function chanceCorrected(rs) {
  if (!rs.length) return null;
  const c = rs.reduce((s, r) => s + 1 / r.K, 0) / rs.length;
  return (/** @type {number} */ (accuracy(rs)) - c) / (1 - c);
}

/** Area under the ROC curve (Mann–Whitney, ties count one half). @param {number[]} scores @param {boolean[]} ys */
export function auroc(scores, ys) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[a] - scores[b]);
  const ranks = new Array(scores.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && scores[idx[j + 1]] === scores[idx[i]]) j += 1;
    for (let k = i; k <= j; k += 1) ranks[idx[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  let pos = 0;
  let sum = 0;
  for (let i = 0; i < ys.length; i += 1) {
    if (ys[i]) {
      pos += 1;
      sum += ranks[i];
    }
  }
  const neg = ys.length - pos;
  if (pos === 0 || neg === 0) return null;
  return (sum - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Boolean items: P(true) is the first probability (labels true, false). @param {Rec[]} rs */
export function booleanMetrics(rs) {
  const pt = rs.map((r) => probs(r)[0]);
  const ys = rs.map((r) => r.gold === 0);
  const tp = rs.filter((r, i) => ys[i] && correct(r)).length;
  const tn = rs.filter((r, i) => !ys[i] && correct(r)).length;
  const pos = ys.filter(Boolean).length;
  const neg = ys.length - pos;
  return {
    auroc: auroc(pt, ys),
    accuracy: accuracy(rs),
    balancedAccuracy: pos && neg ? (tp / pos + tn / neg) / 2 : null,
    shareTrue: rs.length ? pos / rs.length : null,
  };
}

/**
 * Weighted κ = 1 − Do/De over positions normalized to [0, 1] by K − 1 (power 1 linear, 2 quadratic).
 * Do is the mean distance between each item's gold and prediction; De the mean over every
 * (gold of i, prediction of j) pair, the chance expectation under independent marginals.
 * @param {number[]} gold normalized gold positions @param {number[]} pred normalized predicted positions @param {1 | 2} power
 */
export function weightedKappa(gold, pred, power) {
  const n = gold.length;
  if (n === 0) return null;
  let observed = 0;
  for (let i = 0; i < n; i += 1) observed += Math.abs(gold[i] - pred[i]) ** power;
  let expected = 0;
  for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) expected += Math.abs(gold[i] - pred[j]) ** power;
  observed /= n;
  expected /= n * n;
  if (expected === 0) return null;
  return 1 - observed / expected;
}

/** Score items: positions are 0-based; the expected level is Σ k·p_k. @param {Rec[]} rs */
export function scoreMetrics(rs) {
  const g = rs.map((r) => r.gold / (r.K - 1));
  const pred = rs.map((r) => argmax(probs(r)) / (r.K - 1));
  const mae = rs.map((r) => {
    const p = probs(r);
    let e = 0;
    for (let k = 0; k < p.length; k += 1) e += k * p[k];
    return Math.abs(e - r.gold) / (r.K - 1);
  });
  const five = rs.filter((r) => r.K >= 5);
  return {
    kappaLinear: weightedKappa(g, pred, 1),
    kappaQuadratic: weightedKappa(g, pred, 2),
    maeExpected: mean(mae),
    exactAccuracy: accuracy(rs),
    withinOne: five.length ? five.filter((r) => r.p !== null && Math.abs(argmax(r.p) - r.gold) <= 1).length / five.length : null,
    withinOneItems: five.length,
  };
}

const clip01 = (/** @type {number | null} */ x) => (x === null ? null : Math.min(1, Math.max(0, x)));

/** DQI = 100 × mean(clip(κc), clip(2·AUROC − 1), clip(κlin)) over the types present. @param {{ choice?: Rec[], boolean?: Rec[], score?: Rec[] }} byType */
export function dqi(byType) {
  const terms = [];
  if (byType.choice?.length) terms.push(clip01(chanceCorrected(byType.choice)));
  if (byType.boolean?.length) {
    const a = booleanMetrics(byType.boolean).auroc;
    terms.push(a === null ? null : clip01(2 * a - 1));
  }
  if (byType.score?.length) terms.push(clip01(scoreMetrics(byType.score).kappaLinear));
  if (!terms.length || terms.some((t) => t === null)) return null;
  return (100 * /** @type {number[]} */ (terms).reduce((a, b) => a + b, 0)) / terms.length;
}

// ------------------------------------------------------------------------------------------------
// Calibration

/** Mean negative log-likelihood of the gold. @param {Rec[]} rs */
export function nll(rs) {
  return mean(rs.map((r) => -Math.log(Math.max(probs(r)[r.gold], EPS))));
}

/** Multiclass Brier score, Σk (p_k − y_k)², from 0 to 2. @param {Rec[]} rs */
export function brier(rs) {
  return mean(rs.map((r) => probs(r).reduce((s, p, k) => s + (p - (k === r.gold ? 1 : 0)) ** 2, 0)));
}

/**
 * Expected calibration error of (confidence, outcome) pairs.
 * @param {number[]} conf @param {number[]} hit outcomes in {0, 1}
 * @param {{ bins?: number, scheme?: 'mass' | 'width' }} [o]
 */
export function ece(conf, hit, { bins = 10, scheme = 'mass' } = {}) {
  const n = conf.length;
  if (n === 0) return null;
  /** @type {number[][]} */
  const groups = Array.from({ length: bins }, () => []);
  if (scheme === 'mass') {
    const order = conf.map((c, i) => i).sort((a, b) => conf[a] - conf[b] || a - b);
    order.forEach((i, rank) => groups[Math.min(bins - 1, Math.floor((rank * bins) / n))].push(i));
  } else {
    conf.forEach((c, i) => groups[Math.min(bins - 1, Math.floor(c * bins))].push(i));
  }
  let total = 0;
  for (const g of groups) {
    if (!g.length) continue;
    const c = g.reduce((s, i) => s + conf[i], 0) / g.length;
    const a = g.reduce((s, i) => s + hit[i], 0) / g.length;
    total += (g.length / n) * Math.abs(a - c);
  }
  return total;
}

/**
 * The calibration pairs of a type: top-label (choice), P(true) (boolean) or one list per level (score, classwise).
 * @param {Rec[]} rs @param {'top' | 'true' | 'classwise'} kind @param {(r: Rec) => number} [label] the outcome label (default the gold)
 * @returns {{ conf: number[], hit: number[] }[]}
 */
export function calibrationPairs(rs, kind, label = (r) => r.gold) {
  if (kind === 'top') {
    return [{ conf: rs.map((r) => Math.max(...probs(r))), hit: rs.map((r) => (argmax(probs(r)) === label(r) ? 1 : 0)) }];
  }
  if (kind === 'true') return [{ conf: rs.map((r) => probs(r)[0]), hit: rs.map((r) => (label(r) === 0 ? 1 : 0)) }];
  const kMax = Math.max(0, ...rs.map((r) => r.K));
  const out = [];
  for (let k = 0; k < kMax; k += 1) {
    const sub = rs.filter((r) => r.K > k);
    if (sub.length) out.push({ conf: sub.map((r) => probs(r)[k]), hit: sub.map((r) => (label(r) === k ? 1 : 0)) });
  }
  return out;
}

/** ECE of a type's pairs (classwise: the mean over levels). @param {Rec[]} rs @param {'top' | 'true' | 'classwise'} kind @param {{ bins?: number, scheme?: 'mass' | 'width' }} [o] @param {(r: Rec) => number} [label] */
export function typeEce(rs, kind, o, label) {
  const parts = calibrationPairs(rs, kind, label).map((x) => ece(x.conf, x.hit, o)).filter((x) => x !== null);
  return parts.length ? /** @type {number} */ (mean(/** @type {number[]} */ (parts))) : null;
}

/** Mean confidence − accuracy (top label). @param {Rec[]} rs */
export function signedGap(rs) {
  if (!rs.length) return null;
  return /** @type {number} */ (mean(rs.map((r) => Math.max(...probs(r))))) - /** @type {number} */ (accuracy(rs));
}

/**
 * The noise floor: the mean ECE when each label is drawn from the model's own probabilities, which a
 * perfectly calibrated model would show at this n. @param {Rec[]} rs @param {'top' | 'true' | 'classwise'} kind
 * @param {{ bins?: number, scheme?: 'mass' | 'width' }} [o] @param {number} [draws] @param {number} [seed]
 */
export function eceFloor(rs, kind, o, draws = FLOOR_DRAWS, seed = SEED) {
  if (!rs.length) return null;
  const rand = rng(seed);
  let total = 0;
  for (let d = 0; d < draws; d += 1) {
    const drawn = new Map(rs.map((r) => {
      const p = probs(r);
      let u = rand();
      let k = 0;
      while (k < p.length - 1 && u >= p[k]) {
        u -= p[k];
        k += 1;
      }
      return [r, k];
    }));
    total += /** @type {number} */ (typeEce(rs, kind, o, (r) => /** @type {number} */ (drawn.get(r)))) ?? 0;
  }
  return total / draws;
}

/** p^(1/T) renormalized: temperature scaling of the logits, from probabilities. @param {number[]} p @param {number} t */
export function temper(p, t) {
  const l = p.map((x) => Math.log(Math.max(x, EPS)) / t);
  const m = Math.max(...l);
  const e = l.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

/** The temperature that minimizes the NLL of answered records (golden section on log T in [log 0.05, log 20]). @param {Rec[]} rs */
export function fitTemperature(rs) {
  const answered = rs.filter((r) => r.p !== null);
  if (!answered.length) return 1;
  const loss = (/** @type {number} */ logT) => {
    const t = Math.exp(logT);
    return answered.reduce((s, r) => s - Math.log(Math.max(temper(/** @type {number[]} */ (r.p), t)[r.gold], EPS)), 0);
  };
  let a = Math.log(0.05);
  let b = Math.log(20);
  const phi = (Math.sqrt(5) - 1) / 2;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let fc = loss(c);
  let fd = loss(d);
  for (let i = 0; i < 80; i += 1) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - phi * (b - a);
      fc = loss(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + phi * (b - a);
      fd = loss(d);
    }
  }
  return Math.exp((a + b) / 2);
}

/**
 * Out-of-fold re-fitted probabilities: one temperature per group (key), fitted on the other folds.
 * Folds are a seeded shuffle of each group's records (sorted by id) dealt round robin.
 * @param {Rec[]} rs @param {(r: Rec) => string} key @param {number} [folds] @param {number} [seed]
 * @returns {{ records: Rec[], temperatures: Record<string, number[]> }}
 */
export function refit(rs, key, folds = FOLDS, seed = SEED) {
  /** @type {Map<string, Rec[]>} */
  const groups = new Map();
  for (const r of [...rs].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const k = key(r);
    if (!groups.has(k)) groups.set(k, []);
    /** @type {Rec[]} */ (groups.get(k)).push(r);
  }
  const rand = rng(seed);
  /** @type {Map<Rec, Rec>} */
  const out = new Map();
  /** @type {Record<string, number[]>} */
  const temperatures = {};
  for (const [k, g] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const order = [...g];
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const fold = new Map(order.map((r, i) => [r, i % folds]));
    temperatures[k] = [];
    for (let f = 0; f < folds; f += 1) {
      const train = order.filter((r) => fold.get(r) !== f);
      const test = order.filter((r) => fold.get(r) === f);
      if (!test.length) continue;
      const t = fitTemperature(train);
      temperatures[k].push(t);
      for (const r of test) out.set(r, { ...r, p: r.p === null ? null : temper(r.p, t) });
    }
  }
  return { records: rs.map((r) => /** @type {Rec} */ (out.get(r))), temperatures };
}

/** The (type, option count) key, with groups under MIN_GROUP items pooled per type. @param {Rec[]} rs */
export function groupKey(rs) {
  /** @type {Map<string, number>} */
  const size = new Map();
  for (const r of rs) size.set(`${r.type}/${r.K}`, (size.get(`${r.type}/${r.K}`) ?? 0) + 1);
  return (/** @type {Rec} */ r) => ((size.get(`${r.type}/${r.K}`) ?? 0) >= MIN_GROUP ? `${r.type}/${r.K}` : `${r.type}/pooled`);
}

// ------------------------------------------------------------------------------------------------
// Intervals and comparisons

/**
 * The sorted bootstrap distribution of a statistic, items resampled within each stratum.
 * @template T
 * @param {T[][]} strata @param {(resampled: T[][]) => number | null} stat
 * @param {{ draws?: number, seed?: number }} [o]
 * @returns {number[]}
 */
export function bootstrapValues(strata, stat, { draws = BOOTSTRAP, seed = SEED } = {}) {
  const rand = rng(seed);
  /** @type {number[]} */
  const values = [];
  for (let b = 0; b < draws; b += 1) {
    const res = strata.map((s) => {
      const out = new Array(s.length);
      for (let i = 0; i < s.length; i += 1) out[i] = s[Math.floor(rand() * s.length)];
      return out;
    });
    const v = stat(res);
    if (v !== null && Number.isFinite(v)) values.push(v);
  }
  return values.sort((a, b) => a - b);
}

/** The central percentile interval at level 1 − alpha of a sorted distribution. @param {number[]} sorted @param {number} [alpha] @returns {[number, number] | null} */
export function percentileInterval(sorted, alpha = 0.05) {
  if (!sorted.length) return null;
  return [/** @type {number} */ (quantileSorted(sorted, alpha / 2)), /** @type {number} */ (quantileSorted(sorted, 1 - alpha / 2))];
}

/**
 * Percentile bootstrap interval (95%), items resampled within each stratum.
 * @template T
 * @param {T[][]} strata @param {(resampled: T[][]) => number | null} stat
 * @param {{ draws?: number, seed?: number }} [o]
 * @returns {[number, number] | null}
 */
export function bootstrap(strata, stat, o = {}) {
  return percentileInterval(bootstrapValues(strata, stat, o));
}

/** log C(n, k). @param {number} n @param {number} k */
function logChoose(n, k) {
  let s = 0;
  for (let i = 1; i <= k; i += 1) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/** McNemar mid-p from the discordant counts b and c (Fagerland et al. 2013). @param {number} b @param {number} c */
export function mcnemarMidP(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const m = Math.min(b, c);
  const pmf = (/** @type {number} */ x) => Math.exp(logChoose(n, x) - n * Math.LN2);
  let cdf = 0;
  for (let x = 0; x < m; x += 1) cdf += pmf(x);
  return Math.min(1, 2 * cdf + pmf(m));
}

/** Benjamini–Hochberg adjusted p-values, in the input order. @param {number[]} ps */
export function benjaminiHochberg(ps) {
  const m = ps.length;
  const order = ps.map((p, i) => i).sort((a, b) => ps[a] - ps[b]);
  const adjusted = new Array(m);
  let running = 1;
  for (let r = m - 1; r >= 0; r -= 1) {
    const i = order[r];
    running = Math.min(running, (ps[i] * m) / (r + 1));
    adjusted[i] = running;
  }
  return adjusted;
}

/** The paired minimum detectable effect δ ≈ 2.80·√(p_disc/n) (α = 0.05 two-sided, 80% power). @param {number} pDisc @param {number} n */
export function mde(pDisc, n) {
  return 2.8 * Math.sqrt(pDisc / n);
}

/**
 * Marks a family of paired deltas (one release row, or one comparison table): Benjamini–Hochberg on
 * the McNemar mid-p values at q, then, for the R selected deltas, the false-coverage-rate interval at
 * level 1 − R·q/m (Benjamini and Yekutieli 2005) from each delta's bootstrap distribution. A delta is
 * ▲ or ▼ only when it is selected and that corrected interval excludes zero; ≈ otherwise.
 * @param {{ delta: number | null, midP: number, values: number[] }[]} family @param {number} [q]
 * @returns {{ q: number, mark: '▲' | '▼' | '≈', correctedCi: [number, number] | null }[]}
 */
export function markFamily(family, q = 0.05) {
  const adjusted = benjaminiHochberg(family.map((d) => d.midP));
  const selected = adjusted.filter((x) => x < q).length;
  const alpha = family.length ? (Math.max(selected, 1) * q) / family.length : q;
  return family.map((d, i) => {
    const correctedCi = percentileInterval(d.values, alpha);
    const excludes = correctedCi !== null && (correctedCi[0] > 0 || correctedCi[1] < 0);
    const mark = adjusted[i] < q && excludes && d.delta !== null ? (d.delta > 0 ? '▲' : '▼') : '≈';
    return { q: adjusted[i], mark, correctedCi };
  });
}

/** The headline of each type: chance-corrected accuracy, AUROC of P(true) and linear-weighted κ. */
export const HEADLINE = {
  choice: (/** @type {Rec[]} */ rs) => chanceCorrected(rs),
  boolean: (/** @type {Rec[]} */ rs) => booleanMetrics(rs).auroc,
  score: (/** @type {Rec[]} */ rs) => scoreMetrics(rs).kappaLinear,
};

/**
 * Paired deltas of one statistic between two runs on the same items: stat(b) − stat(a), its 95%
 * interval and bootstrap distribution (pairs resampled within type × language), the discordant
 * counts of correctness and their McNemar mid-p.
 * @param {Rec[]} a the earlier run (or the baseline) @param {Rec[]} b the later run (or the challenger)
 * @param {(rs: Rec[]) => number | null} stat @param {{ draws?: number }} [o]
 */
export function pairedDelta(a, b, stat, { draws = BOOTSTRAP } = {}) {
  const byId = new Map(a.map((r) => [r.id, r]));
  const pairs = b.filter((r) => byId.has(r.id)).map((r) => /** @type {[Rec, Rec]} */ ([/** @type {Rec} */ (byId.get(r.id)), r]));
  let onlyA = 0;
  let onlyB = 0;
  for (const [x, y] of pairs) {
    if (correct(x) && !correct(y)) onlyA += 1;
    if (!correct(x) && correct(y)) onlyB += 1;
  }
  /** @type {Map<string, [Rec, Rec][]>} */
  const strata = new Map();
  for (const pr of pairs) {
    const k = `${pr[1].lang}/${pr[1].type}`;
    if (!strata.has(k)) strata.set(k, []);
    /** @type {[Rec, Rec][]} */ (strata.get(k)).push(pr);
  }
  const diff = (/** @type {[Rec, Rec][]} */ ps) => {
    const x = stat(ps.map((p) => p[0]));
    const y = stat(ps.map((p) => p[1]));
    return x === null || y === null ? null : y - x;
  };
  const values = bootstrapValues([...strata.keys()].sort().map((k) => /** @type {[Rec, Rec][]} */ (strata.get(k))), (res) => diff(res.flat()), { draws });
  const n = pairs.length;
  return { n, delta: n ? diff(pairs) : null, deltaCi: percentileInterval(values), values, onlyA, onlyB, midP: mcnemarMidP(onlyA, onlyB), mde: n ? mde((onlyA + onlyB) / n, n) : null };
}

/**
 * The deltas of a release row: each type's headline in each language row between the previous run
 * of a model and the current one, marked as one family (markFamily).
 * @param {Rec[]} previous @param {Rec[]} current @param {{ draws?: number }} [o]
 */
export function releaseDelta(previous, current, { draws = BOOTSTRAP } = {}) {
  /** @type {any[]} */
  const cells = [];
  for (const lang of ['en', 'pt-BR', 'all']) {
    for (const t of /** @type {const} */ (['choice', 'boolean', 'score'])) {
      const b = current.filter((r) => (lang === 'all' || r.lang === lang) && r.type === t);
      if (!b.length) continue;
      cells.push({ lang, type: t, ...pairedDelta(previous, b, HEADLINE[t], { draws }) });
    }
  }
  const marks = markFamily(cells);
  return cells.map((c, i) => {
    const { values, ...rest } = c;
    return { ...rest, ...marks[i] };
  });
}

// ------------------------------------------------------------------------------------------------
// Reports

/**
 * The records of one run, joined with the table.
 * @param {any} run a decision-table-run file @param {ReturnType<typeof loadTable>} table
 * @returns {Rec[]}
 */
export function recordsOf(run, table) {
  const byId = new Map(run.items.map((/** @type {any} */ r) => [r.id, r]));
  return table.items.map((it) => {
    const labels = labelsOf(it.question);
    const r = /** @type {any} */ (byId.get(it.id));
    const gold = labels.indexOf(/** @type {string} */ (table.gold.get(it.id)));
    if (gold < 0) throw new Error(`${it.id}: the gold is not one of its labels — Fix: rebuild the table`);
    if (r?.probabilities && (r.labels.length !== labels.length || r.labels.some((/** @type {string} */ l, /** @type {number} */ k) => l !== labels[k]))) {
      throw new Error(`${it.id}: the run's labels differ from the table's — Fix: rerun run.mjs on this table version`);
    }
    return { id: it.id, lang: it.lang, type: it.question.type, K: labels.length, gold, p: r?.probabilities ?? null, source: it.source.id };
  });
}

/** @param {Rec[]} rs @param {string} lang @param {string} [type] */
const pick = (rs, lang, type) => rs.filter((r) => (lang === 'all' || r.lang === lang) && (!type || r.type === type));

/** @param {Rec[]} rs */
function cellsOf(rs) {
  /** @type {Map<string, Rec[]>} */
  const m = new Map();
  for (const r of rs) {
    const k = `${r.lang}/${r.type}`;
    if (!m.has(k)) m.set(k, []);
    /** @type {Rec[]} */ (m.get(k)).push(r);
  }
  return [...m.keys()].sort().map((k) => /** @type {Rec[]} */ (m.get(k)));
}

const KIND = { choice: 'top', boolean: 'true', score: 'classwise' };

/**
 * Every metric of one model's records, per language row (en, pt-BR, all).
 * @param {Rec[]} rs @param {{ draws?: number }} [o]
 */
export function evaluate(rs, { draws = BOOTSTRAP } = {}) {
  const fitted = refit(rs, groupKey(rs));
  const global = refit(rs, () => 'all');
  /** @type {Record<string, any>} */
  const rows = {};
  for (const lang of ['en', 'pt-BR', 'all']) {
    const sub = pick(rs, lang);
    const ofType = (/** @type {Rec[]} */ x, /** @type {string} */ t) => x.filter((r) => r.type === t);
    const byType = { choice: ofType(sub, 'choice'), boolean: ofType(sub, 'boolean'), score: ofType(sub, 'score') };
    const strata = cellsOf(sub);
    const ci = (/** @type {(x: Rec[]) => number | null} */ f, /** @type {Rec[]} */ x) => bootstrap(cellsOf(x), (res) => f(res.flat()), { draws });
    const ids = new Set(sub.map((r) => r.id));
    const fit = fitted.records.filter((r) => ids.has(r.id));
    const glob = global.records.filter((r) => ids.has(r.id));
    /** @type {Record<string, any>} */
    const types = {};
    for (const t of /** @type {const} */ (['choice', 'boolean', 'score'])) {
      const x = byType[t];
      if (!x.length) continue;
      const xf = fit.filter((r) => r.type === t);
      const xg = glob.filter((r) => r.type === t);
      const kind = /** @type {'top' | 'true' | 'classwise'} */ (KIND[t]);
      const calibration = (/** @type {Rec[]} */ y) => ({
        nll: nll(y),
        brier: brier(y),
        ece10mass: typeEce(y, kind, { bins: 10, scheme: 'mass' }),
        ece10width: typeEce(y, kind, { bins: 10, scheme: 'width' }),
        ece15width: typeEce(y, kind, { bins: 15, scheme: 'width' }),
        signedGap: signedGap(y),
      });
      types[t] = {
        n: x.length,
        answered: x.filter((r) => r.p !== null).length,
        accuracy: accuracy(x),
        accuracyCi: ci(accuracy, x),
        ...(t === 'choice' ? { kappaC: chanceCorrected(x), kappaCCi: ci(chanceCorrected, x), chance: mean(x.map((r) => 1 / r.K)) } : {}),
        ...(t === 'boolean' ? { ...booleanMetrics(x), aurocCi: ci((y) => booleanMetrics(y).auroc, x) } : {}),
        ...(t === 'score' ? { ...scoreMetrics(x), kappaLinearCi: ci((y) => scoreMetrics(y).kappaLinear, x) } : {}),
        shipped: { ...calibration(x), floor10mass: eceFloor(x, kind, { bins: 10, scheme: 'mass' }) },
        refitted: { ...calibration(xf), floor10mass: eceFloor(xf, kind, { bins: 10, scheme: 'mass' }) },
        global: calibration(xg),
      };
    }
    rows[lang] = {
      n: sub.length,
      answered: sub.filter((r) => r.p !== null).length,
      accuracy: accuracy(sub),
      accuracyCi: bootstrap(strata, (res) => accuracy(res.flat()), { draws }),
      dqi: dqi(byType),
      dqiCi: bootstrap(strata, (res) => {
        const flat = res.flat();
        return dqi({ choice: flat.filter((r) => r.type === 'choice'), boolean: flat.filter((r) => r.type === 'boolean'), score: flat.filter((r) => r.type === 'score') });
      }, { draws }),
      shipped: { nll: nll(sub), ece10mass: typeEce(sub, 'top', { bins: 10, scheme: 'mass' }), floor10mass: eceFloor(sub, 'top', { bins: 10, scheme: 'mass' }) },
      refitted: { nll: nll(fit), ece10mass: typeEce(fit, 'top', { bins: 10, scheme: 'mass' }), floor10mass: eceFloor(fit, 'top', { bins: 10, scheme: 'mass' }) },
      global: { nll: nll(glob), ece10mass: typeEce(glob, 'top', { bins: 10, scheme: 'mass' }) },
      types,
    };
  }
  return { rows, temperatures: { refitted: fitted.temperatures, global: global.temperatures } };
}

/**
 * Paired comparison of two models on the same items: Δ accuracy (B − A) with a paired bootstrap
 * interval and distribution, discordant counts, McNemar mid-p and the MDE at the observed discordance.
 * @param {Rec[]} a @param {Rec[]} b @param {{ draws?: number }} [o]
 */
export function compare(a, b, { draws = BOOTSTRAP } = {}) {
  return pairedDelta(a, b, accuracy, { draws });
}

// ------------------------------------------------------------------------------------------------
// Command line

/** @param {number | null | undefined} x @param {number} [d] */
const f = (x, d = 3) => (x === null || x === undefined ? '—' : x.toFixed(d));
/** @param {number | null | undefined} x */
const pct = (x) => (x === null || x === undefined ? '—' : (100 * x).toFixed(1));
/** A percentage with its sign, or a dash. @param {number | null | undefined} x */
const pc = (x) => (x === null || x === undefined ? '—' : `${(100 * x).toFixed(1)}%`);
/** @param {number | null | undefined} x @param {number} [d] */
const signed = (x, d = 3) => (x === null || x === undefined ? '—' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}`);
/** @param {[number, number] | null | undefined} c @param {(x: number) => string} fmt */
const ciText = (c, fmt) => (c ? `[${fmt(c[0])}, ${fmt(c[1])}]` : '');

/**
 * Every decision-table run of this table version in bench/results, grouped per model and sorted by
 * date (oldest first).
 * @param {string} version @returns {Map<string, string[]>}
 */
function runsByModel(version) {
  const dir = join(TABLE_DIR, '..', 'results');
  /** @type {Map<string, { date: string, path: string }[]>} */
  const found = new Map();
  for (const name of readdirSync(dir).filter((n) => n.includes(`-decision-table-v${version}-`) && n.endsWith('.json') && !n.endsWith('-metrics.json'))) {
    const run = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    if (run.kind !== 'decision-table-run') continue;
    if (!found.has(run.model.id)) found.set(run.model.id, []);
    /** @type {{ date: string, path: string }[]} */ (found.get(run.model.id)).push({ date: run.date, path: join(dir, name) });
  }
  return new Map([...found].map(([id, rs]) => [id, rs.sort((x, y) => (x.date < y.date ? -1 : 1)).map((r) => r.path)]));
}

const ORDER = ['laya-multilingual', 'crivo-17m', 'crivo-68m', 'glide-0.4b', 'glide-0.8b', 'glide-2b'];
const LANG_ROWS = ['en', 'pt-BR', 'all'];

/** @param {any} run */
const release = (run) => `${run.model.id} @ ${run.model.revision.slice(0, 7)} · weights ${run.model.weights.sha256.slice(0, 8)} · engine ${run.engine.version} (${run.engine.commit?.slice(0, 7) ?? '?'}${run.engine.sourceChanged ? ', modified' : ''}) · ${run.date.slice(0, 10)}`;

async function main() {
  const { values } = parseArgs({ options: { results: { type: 'string', multiple: true }, previous: { type: 'string', multiple: true }, baseline: { type: 'string', default: 'laya-multilingual' }, markdown: { type: 'string' }, json: { type: 'string' }, draws: { type: 'string' } } });
  const table = loadTable();
  const draws = values.draws ? Number(values.draws) : BOOTSTRAP;
  const version = table.manifest.version;
  // The current run of each model is its latest; its previous run, when there is one, is the release
  // the row is compared with. --results and --previous name the files instead.
  /** @type {{ current: any, previous: any | null }[]} */
  let pairs;
  const read = (/** @type {string} */ p) => JSON.parse(readFileSync(resolve(p), 'utf8'));
  if (values.results?.length) {
    const prev = new Map((values.previous ?? []).map((p) => read(p)).map((r) => [r.model.id, r]));
    pairs = values.results.map((p) => read(p)).map((r) => ({ current: r, previous: prev.get(r.model.id) ?? null }));
  } else {
    pairs = [...runsByModel(version).values()].map((paths) => ({ current: read(paths[paths.length - 1]), previous: paths.length > 1 ? read(paths[paths.length - 2]) : null }));
  }
  if (!pairs.length) {
    console.error(`Error: no decision-table-run files for v${version} in bench/results — Fix: run bench/decision-table/run.mjs --model <id> first`);
    process.exit(1);
  }
  pairs.sort((x, y) => ORDER.indexOf(x.current.model.id) - ORDER.indexOf(y.current.model.id));
  for (const run of pairs.flatMap((p) => (p.previous ? [p.current, p.previous] : [p.current]))) {
    if (run.table.itemsHash !== table.manifest.hashes.items.all || run.table.answersHash !== table.manifest.hashes.answers.all) {
      console.error(`Error: the ${run.model.id} run of ${run.date} scored another table (items ${run.table.itemsHash.slice(0, 12)}) — Fix: rerun it on v${version}, or compare it only within its own version`);
      process.exit(1);
    }
  }
  const results = pairs.map(({ current, previous }) => {
    const records = recordsOf(current, table);
    return {
      run: current,
      previous,
      records,
      ...evaluate(records, { draws }),
      deltas: previous ? releaseDelta(recordsOf(previous, table), records, { draws }) : null,
    };
  });

  const out = [];
  out.push(`Decision table v${version} · items ${table.manifest.hashes.items.all.slice(0, 12)} · answers ${table.manifest.hashes.answers.all.slice(0, 12)} · ${table.items.length} items (${table.excluded.length} excluded) · bootstrap B = ${draws}, seed ${SEED}, stratified by type × language`);
  out.push('');
  out.push(`Paired MDE at 10% discordant items (δ ≈ 2.80·√(p_disc/n), α = 0.05, 80% power): 50 items ${pct(mde(0.1, 50))} pts · 100 items ${pct(mde(0.1, 100))} pts · 150 items ${pct(mde(0.1, 150))} pts · 300 items ${pct(mde(0.1, 300))} pts`);
  out.push('');
  out.push('Evolution rows (both languages): one row per model and release, to append to the evolution table of docs/reports/decision-table.md.');
  out.push('');
  out.push('| Date | Table | Model @ revision | Weights SHA-256 | Engine | Adapter · backend | DQI [95% CI] | `choice` κc | `boolean` AUROC | `score` κlin | Accuracy [95% CI] | NLL shipped / re-fitted | ECE-10 mass shipped / re-fitted | Warm p50 / cold first (ms) | Δ vs previous release |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    const row = r.rows.all;
    const run = r.run;
    const marks = r.deltas ? r.deltas.filter((/** @type {any} */ d) => d.lang === 'all').map((/** @type {any} */ d) => `${d.type} ${d.mark}`).join(', ') : 'first run';
    out.push(`| ${run.date.slice(0, 10)} | v${version} | ${run.model.id} @ ${run.model.revision.slice(0, 7)} | ${run.model.weights.sha256.slice(0, 12)}… | ${run.engine.version} (${run.engine.commit?.slice(0, 7) ?? '?'}${run.engine.sourceChanged ? ', modified' : ''}) | ${run.environment.adapter.split(' · ').slice(2, 3).join('') || run.environment.adapter} · ${run.environment.backend.startsWith('Dawn default') ? (String(run.environment.os).startsWith('win32') ? 'D3D12 (Dawn default)' : 'Dawn default') : run.environment.backend} | ${f(row.dqi, 1)} ${ciText(row.dqiCi, (x) => f(x, 1))} | ${f(row.types.choice?.kappaC)} | ${f(row.types.boolean?.auroc)} | ${f(row.types.score?.kappaLinear)} | ${pc(row.accuracy)} ${ciText(row.accuracyCi, (x) => pct(x))} | ${f(row.shipped.nll)} / ${f(row.refitted.nll)} | ${f(row.shipped.ece10mass)} / ${f(row.refitted.ece10mass)} | ${f(run.latency.warm.p50, 1)} / ${f(run.latency.cold?.firstDecision, 1)} | ${marks} |`);
  }
  out.push('');
  out.push('Quality: one row per release × language. Δ is against the model\'s previous release on this table version (paired; b/c = items only the previous / only the current release got right; mid-p = McNemar; mark after Benjamini–Hochberg at q = 0.05 over the row and a false-coverage-rate interval).');
  out.push('');
  out.push('| Release | Lang | `choice` κc, acc [95% CI] | Δ κc (b/c, mid-p, mark) | `boolean` AUROC [95% CI] | Δ AUROC (b/c, mid-p, mark) | `score` κlin [95% CI] | Δ κlin (b/c, mid-p, mark) | DQI [95% CI] | NLL shipped / re-fitted | ECE-10 equal-mass shipped / re-fitted (floor) | Coverage |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    for (const lang of LANG_ROWS) {
      const row = r.rows[lang];
      const c = row.types.choice;
      const b = row.types.boolean;
      const s = row.types.score;
      const d = (/** @type {string} */ t) => {
        if (!r.deltas) return 'first run';
        const x = r.deltas.find((/** @type {any} */ y) => y.lang === lang && y.type === t);
        return x ? `${signed(x.delta)} ${ciText(x.deltaCi, (v) => signed(v))} (${x.onlyA}/${x.onlyB}, ${f(x.midP, 3)}, ${x.mark})` : '—';
      };
      out.push(`| ${release(r.run)} | ${lang} | ${f(c?.kappaC)}, ${pc(c?.accuracy)} ${ciText(c?.kappaCCi, (x) => f(x))} | ${d('choice')} | ${f(b?.auroc)} ${ciText(b?.aurocCi, (x) => f(x))} | ${d('boolean')} | ${f(s?.kappaLinear)} ${ciText(s?.kappaLinearCi, (x) => f(x))} | ${d('score')} | ${f(row.dqi, 1)} ${ciText(row.dqiCi, (x) => f(x, 1))} | ${f(row.shipped.nll)} / ${f(row.refitted.nll)} | ${f(row.shipped.ece10mass)} / ${f(row.refitted.ece10mass)} (${f(row.shipped.floor10mass)}) | ${row.answered}/${row.n} |`);
    }
  }
  out.push('');
  out.push('Per type and language, as shipped unless marked: accuracy with its 95% CI, the type\'s other metrics, and calibration (NLL, Brier from 0 to 2, ECE, signed gap = mean confidence − accuracy; re-fitted = one temperature per type and option count, five-fold, out of fold; global = one temperature).');
  out.push('');
  out.push('| Model | Lang | Type | n | Accuracy [95% CI] | Other metrics | NLL shipped / re-fitted / global | Brier shipped / re-fitted | ECE-10 mass shipped / re-fitted (floor) | ECE-10 width | ECE-15 width | Signed gap shipped / re-fitted |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    for (const lang of ['en', 'pt-BR']) {
      for (const t of ['choice', 'boolean', 'score']) {
        const x = r.rows[lang].types[t];
        if (!x) continue;
        const extras = t === 'choice' ? `κc ${f(x.kappaC)} (chance ${pc(x.chance)})` : t === 'boolean' ? `AUROC ${f(x.auroc)} · bal. acc ${pc(x.balancedAccuracy)} · true ${pc(x.shareTrue)}` : `κlin ${f(x.kappaLinear)} · QWK ${f(x.kappaQuadratic)} · MAE ${f(x.maeExpected)} · within-one (K ≥ 5, n = ${x.withinOneItems}) ${pc(x.withinOne)}`;
        out.push(`| ${r.run.model.id} | ${lang} | ${t} | ${x.n} | ${pc(x.accuracy)} ${ciText(x.accuracyCi, (y) => pct(y))} | ${extras} | ${f(x.shipped.nll)} / ${f(x.refitted.nll)} / ${f(x.global.nll)} | ${f(x.shipped.brier)} / ${f(x.refitted.brier)} | ${f(x.shipped.ece10mass)} / ${f(x.refitted.ece10mass)} (${f(x.shipped.floor10mass)}) | ${f(x.shipped.ece10width)} | ${f(x.shipped.ece15width)} | ${signed(x.shipped.signedGap)} / ${signed(x.refitted.signedGap)} |`);
      }
    }
  }
  out.push('');
  const base = results.find((r) => r.run.model.id === values.baseline);
  /** @type {any[]} */
  let comparisons = [];
  if (base) {
    /** @type {any[]} */
    const family = [];
    for (const r of results) {
      if (r === base) continue;
      for (const lang of LANG_ROWS) family.push({ model: r.run.model.id, lang, ...compare(pick(base.records, lang), pick(r.records, lang), { draws }) });
    }
    const marks = markFamily(family);
    comparisons = family.map((c, i) => {
      const { values: _values, ...rest } = c;
      return { ...rest, ...marks[i] };
    });
    out.push(`Each model against ${values.baseline} on the same items: Δ accuracy (model − ${values.baseline}), b/c = items only ${values.baseline} / only the model got right, McNemar mid-p, Benjamini–Hochberg over the ${comparisons.length} comparisons, mark with a false-coverage-rate interval.`);
    out.push('');
    out.push(`| Model vs ${values.baseline} | Lang | Δ accuracy [95% CI] | b / c | McNemar mid-p | BH q | MDE at this discordance | Mark |`);
    out.push('|---|---|---|---|---|---|---|---|');
    for (const c of comparisons) out.push(`| ${c.model} | ${c.lang} | ${signed(c.delta === null ? null : 100 * c.delta, 1)} pts ${ciText(c.deltaCi, (y) => signed(100 * y, 1))} | ${c.onlyA} / ${c.onlyB} | ${f(c.midP, 4)} | ${f(c.q, 4)} | ${pct(c.mde)} pts | ${c.mark} |`);
    out.push('');
  }
  // Accuracy per source (descriptive: small cells carry wide intervals, so no marks).
  /** @type {Map<string, Rec[]>} */
  const bySource = new Map();
  for (const rec of results[0].records) {
    const k = `${rec.lang} · ${rec.type} · ${rec.source}`;
    if (!bySource.has(k)) bySource.set(k, []);
    /** @type {Rec[]} */ (bySource.get(k)).push(rec);
  }
  const sizes = [...bySource.values()].map((rs) => rs.length);
  out.push(`Accuracy per source, as shipped (descriptive: ${Math.min(...sizes)} to ${Math.max(...sizes)} items per cell, so no intervals or marks).`);
  out.push('');
  out.push(`| Lang · type · source | n | ${results.map((r) => r.run.model.id).join(' | ')} |`);
  out.push(`|---|---|${results.map(() => '---').join('|')}|`);
  for (const k of [...bySource.keys()].sort()) {
    const ids = new Set(/** @type {Rec[]} */ (bySource.get(k)).map((rec) => rec.id));
    out.push(`| ${k} | ${ids.size} | ${results.map((r) => `${pc(accuracy(r.records.filter((rec) => ids.has(rec.id))))}`).join(' | ')} |`);
  }
  out.push('');
  out.push('Latency is measured and published, never a gate; 1,000 ms is a reference line only. Warm: one discarded warm-up pass, then the timed passes; cold: the first decision after loading.');
  out.push('');
  out.push('| Model | Adapter | Backend | Load (s) | Cold first decision (ms) | Warm p50 (ms) | Warm p90 (ms) | Warm decisions | Max tokens per sequence | Max Δp across passes | Engine commit | Weights SHA-256 | Date |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const { run } of results) {
    out.push(`| ${run.model.id} | ${run.environment.adapter} | ${run.environment.backend} | ${(run.latency.loadMs / 1000).toFixed(1)} | ${f(run.latency.cold?.firstDecision, 1)} | ${f(run.latency.warm.p50, 1)} | ${f(run.latency.warm.p90, 1)} | ${run.latency.warm.decisions} | ${run.latency.maxTokens} | ${run.determinism.maxAbsProbabilityDiffAcrossPasses.toExponential(1)} | ${run.engine.commit?.slice(0, 7)}${run.engine.sourceChanged ? ' (modified)' : ''} | ${run.model.weights.sha256.slice(0, 12)}… | ${run.date.slice(0, 10)} |`);
  }
  const text = out.join('\n');
  console.log(text);
  if (values.markdown) writeFileSync(values.markdown, `${text}\n`);
  if (values.json) {
    writeFileSync(values.json, `${JSON.stringify({
      kind: 'decision-table-metrics',
      schema: 1,
      table: { version, itemsHash: table.manifest.hashes.items.all, answersHash: table.manifest.hashes.answers.all, excluded: table.excluded },
      bootstrap: { draws, seed: SEED, strata: 'type × language' },
      models: results.map((r) => ({
        id: r.run.model.id,
        revision: r.run.model.revision,
        weightsSha256: r.run.model.weights.sha256,
        run: r.run.date,
        previousRun: r.previous?.date ?? null,
        adapter: r.run.environment.adapter,
        engine: r.run.engine,
        rows: r.rows,
        temperatures: r.temperatures,
        deltas: r.deltas,
        latency: r.run.latency,
      })),
      comparisons: { baseline: values.baseline, correction: 'Benjamini–Hochberg at q = 0.05 over these rows, then false-coverage-rate intervals', rows: comparisons },
    }, null, 1)}\n`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
