#!/usr/bin/env node
// Every benchmark report in bench/results/ against bench/schema/report.schema.json (P-11): the
// harness reports as they are, the T-milestone test-page reports through the converter. Other kinds
// (probes, surface captures, memory benches) are listed and left alone.
//
//   node scripts/validate-reports.mjs            # exit 1 on the first invalid report

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import Ajv2020 from 'ajv/dist/2020.js';

import { convertSpikeMobileRun } from '../bench/schema/convert.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const schema = JSON.parse(readFileSync(join(ROOT, 'bench', 'schema', 'report.schema.json'), 'utf8'));
const ajv = new (/** @type {any} */ (Ajv2020).default ?? Ajv2020)({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const dir = join(ROOT, 'bench', 'results');
/** @type {Record<string, number>} */
const counts = {};
let bad = 0;
for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
  let report;
  try {
    report = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  } catch (error) {
    console.error(`Erro: ${name} não é JSON (${/** @type {Error} */ (error).message}) — Solução: regrave o resultado`);
    bad += 1;
    continue;
  }
  const kind = String(report?.kind ?? 'unknown');
  counts[kind] = (counts[kind] ?? 0) + 1;
  let candidate = null;
  if (kind === 'som-bench-report') candidate = report;
  else if (kind === 'spike-mobile-run') candidate = convertSpikeMobileRun(report);
  if (!candidate) continue;
  if (!validate(JSON.parse(JSON.stringify(candidate)))) {
    bad += 1;
    console.error(`Erro: ${name} (${kind}) não valida contra bench/schema/report.schema.json — Solução: ${ajv.errorsText(validate.errors)}`);
  }
}
const summary = Object.entries(counts).map(([k, n]) => `${k}: ${n}`).join(', ');
if (bad) {
  console.error(`${bad} relatório(s) inválido(s) · ${summary}`);
  process.exit(1);
}
console.log(`OK: relatórios válidos (som-bench-report e spike-mobile-run convertidos) · ${summary}`);
