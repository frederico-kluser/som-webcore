// Agreement between an engine's probabilities and the oracle's, with the G1 measures.

/**
 * @param {{ request: any, ref: any, compiled: { labels: string[], type: string }, p: ArrayLike<number> }[]} results
 */
export function agreement(results) {
  let maxDp = 0;
  let worst = '';
  let top1 = 0;
  let clear = 0;
  let top1Clear = 0;
  let maxScore = 0;
  let maxConfidence = 0;
  for (const { request, ref, compiled, p } of results) {
    const q = ref.probabilities;
    let best = 0;
    let refBest = 0;
    for (let i = 0; i < q.length; i += 1) {
      const d = Math.abs(p[i] - q[i]);
      if (d > maxDp) {
        maxDp = d;
        worst = request.id;
      }
      if (p[i] > p[best]) best = i;
      if (q[i] > q[refBest]) refBest = i;
    }
    if (best === refBest) top1 += 1;
    if (ref.margin >= 0.01) {
      clear += 1;
      if (best === refBest) top1Clear += 1;
    }
    maxConfidence = Math.max(maxConfidence, Math.abs(p[best] - q[refBest]));
    if (compiled.type === 'score') {
      const values = compiled.labels.every((l) => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(l)) ? compiled.labels.map(Number) : compiled.labels.map((_, i) => i + 1);
      const mine = values.reduce((acc, v, i) => acc + v * p[i], 0);
      maxScore = Math.max(maxScore, Math.abs(mine - ref.decision.expectedScore));
    }
  }
  return { n: results.length, maxDp, worst, top1: top1 / results.length, clear, top1Clear, maxScore, maxConfidence };
}
