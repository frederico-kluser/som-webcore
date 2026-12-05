#!/usr/bin/env node
// Writes the tiny random Qwen3.5 checkpoint of the decoder tests (test/helpers/tiny-qwen35.js) to a
// folder, with its config.json, so the PyTorch oracle (tools/reference/qwen35_tiny.py) can read it.
//   node packages/engine/scripts/tiny-qwen35.mjs <folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { TINY_QWEN35, tinyQwen35 } from '../test/helpers/tiny-qwen35.js';

const dir = process.argv[2];
if (!dir) {
  console.error('Error: no folder given — Fix: node packages/engine/scripts/tiny-qwen35.mjs <folder>');
  process.exit(2);
}
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'model.safetensors'), tinyQwen35());
writeFileSync(join(dir, 'config.json'), `${JSON.stringify(TINY_QWEN35, null, 2)}\n`);
console.log(`wrote ${join(dir, 'model.safetensors')} and config.json`);
