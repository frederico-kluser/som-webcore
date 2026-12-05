// The decision table's files, read and checked against MANIFEST.json (shared by run.mjs and metrics.mjs).

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TABLE_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * @typedef {{ label: string, description?: string }} Option
 * @typedef {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: Option[] }} Question
 * @typedef {{ id: string, lang: 'en' | 'pt-BR', input: string, question: Question, source: Record<string, string>, exposure: Record<string, string | boolean>, review: Record<string, string> }} Item
 */

/**
 * The table's items (public and ShareAlike files, in id order, without the retired ids of excluded.json)
 * and their gold answers. Every file must have the SHA-256 that MANIFEST.json records.
 * @param {string} [dir]
 * @returns {{ manifest: any, items: Item[], gold: Map<string, string>, excluded: string[] }}
 */
export function loadTable(dir = TABLE_DIR) {
  const manifest = JSON.parse(readFileSync(join(dir, 'MANIFEST.json'), 'utf8'));
  const v = manifest.version;
  /** @param {string} name @returns {any[]} */
  const rows = (name) => {
    const bytes = readFileSync(join(dir, name));
    const sha = createHash('sha256').update(bytes).digest('hex');
    const want = manifest.files[name]?.sha256;
    if (sha !== want) throw new Error(`${name} has SHA-256 ${sha}, not the ${want} of MANIFEST.json — Fix: rebuild the table with build.py or restore the committed files`);
    return bytes.toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.id);
  };
  const items = [...rows(`table-v${v}.jsonl`), ...rows(`table-v${v}-sharealike.jsonl`)];
  const gold = new Map([...rows(`answers-v${v}.jsonl`), ...rows(`answers-v${v}-sharealike.jsonl`)].map((a) => [a.id, a.gold]));
  const path = join(dir, 'excluded.json');
  /** @type {string[]} */
  const excluded = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).items.map((/** @type {{ id: string }} */ e) => e.id) : [];
  const kept = items.filter((it) => !excluded.includes(it.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const it of kept) if (!gold.has(it.id)) throw new Error(`${it.id} has no gold answer — Fix: rebuild the table with build.py`);
  return { manifest, items: kept, gold, excluded };
}

/** The option labels of a question, in order (boolean: true, false). @param {Question} q */
export function labelsOf(q) {
  return q.type === 'boolean' ? ['true', 'false'] : /** @type {Option[]} */ (q.options).map((o) => o.label);
}
