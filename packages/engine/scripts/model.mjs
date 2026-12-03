#!/usr/bin/env node
// The checkpoint the measurement scripts run (profile.mjs, scaling.mjs): the real Laya of
// models/catalog.json when its 644 MB are in the model cache — the product model — and the synthetic
// Laya of activity R-01 otherwise (tools/synthetic/generate.py), which is always available and is the
// model the CI runs. `SOM_MODEL_ID=laya-synthetic` forces the synthetic one.
//
//   import { measurementModel } from './model.mjs';
//
// Returns { id, dir, config, weights, manifest, synthetic }: `dir` is the checkpoint's folder, `config`
// the encoder's config.json parsed, `manifest` the v1 block manifest or null.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { synthetic } from '../../../scripts/synthetic-model.mjs';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const cache = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));

/** @returns {{ id: string, dir: string, config: any, weights: string, manifest: any, synthetic: boolean }} */
export function measurementModel() {
  const forced = process.env.SOM_MODEL_ID;
  if (forced === undefined || forced === 'laya-multilingual') {
    const entry = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8')).models.find((/** @type {any} */ m) => m.id === 'laya-multilingual');
    const agent = /** @type {string} */ (Object.keys(entry.files).find((/** @type {string} */ n) => n.endsWith('rl_agent_config.json')));
    const dir = join(cache, entry.repo, entry.revision, agent.slice(0, -'rl_agent_config.json'.length));
    const config = join(dir, 'encoder', 'config.json');
    const weights = join(dir, 'model.safetensors');
    if (existsSync(config) && existsSync(weights)) {
      return { id: entry.id, dir, config: JSON.parse(readFileSync(config, 'utf8')), weights, manifest: null, synthetic: false };
    }
    if (forced === entry.id) throw new Error(`${weights} is missing — Solution: python3 tools/fetch_model.py ${entry.id}`);
  } else if (forced !== 'laya-synthetic') {
    throw new Error(`unknown SOM_MODEL_ID ${forced} (laya-multilingual or laya-synthetic)`);
  }
  const model = synthetic();
  if (model.reason) throw new Error(`${model.reason} — Solution: python3 tools/synthetic/generate.py`);
  return { id: 'laya-synthetic', dir: model.dir, config: model.config, weights: model.weights, manifest: model.manifestJson, synthetic: true };
}
