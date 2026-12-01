// The QR codes of the demo, without a browser: the matrix, the terminal rendering and the SVG.
// The rest of the server (the certificate authority, the model of the cache) needs the machine's
// cache and the browser; the end-to-end test is test/local.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { qrMatrix, qrSvg, qrTerminal } from '../scripts/qr.mjs';

const URL = 'https://192.168.100.75:5173/';

test('the matrix is a QR code of a URL: size 21+ and the finder patterns in the corners', () => {
  const { size, dark } = qrMatrix(URL);
  assert.ok(size >= 21 && size <= 177, `size ${size}`);
  assert.equal((size - 21) % 4, 0, 'a QR version has size 21 + 4·(n−1)');
  // The three finder patterns: 7×7 squares at the top-left, top-right and bottom-left corners.
  for (const [row, col] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    assert.ok(dark(row + 0, col + 0) && dark(row + 6, col + 6), 'the finder pattern corners are dark');
    assert.ok(!dark(row + 1, col + 1) && !dark(row + 5, col + 5), 'the finder pattern has a light ring');
    assert.ok(dark(row + 3, col + 3), 'the finder pattern has a dark centre');
  }
});

test('two URLs give two different matrices, and the same URL the same matrix', () => {
  const a = qrMatrix(URL);
  const b = qrMatrix(URL);
  const c = qrMatrix('https://192.168.100.75:5173/other');
  let same = 0;
  for (let row = 0; row < a.size; row += 1) {
    for (let col = 0; col < a.size; col += 1) {
      if (a.dark(row, col) !== b.dark(row, col)) same = -1;
      if (a.dark(row, col) !== c.dark(row, col)) same += 1;
    }
  }
  assert.notEqual(same, -1, 'the same URL is deterministic');
  assert.ok(same > 0, 'another URL changes some modules');
});

test('the terminal rendering has the half-block characters, the quiet zone and the ANSI pairing', () => {
  const text = qrTerminal(URL);
  assert.ok(text.startsWith('\u001b[30;47m'), 'black on white, the pairing a camera expects');
  assert.ok(text.endsWith('\u001b[0m'), 'the terminal state is restored');
  assert.match(text, /[\u2580\u2584\u2588]/, 'the dark modules are half blocks');
  const lines = text.slice('\u001b[30;47m'.length, -'\u001b[0m'.length).split('\n');
  const { size } = qrMatrix(URL);
  const width = size + 2 * 2; // quiet zone of 2 modules on each side
  assert.equal(new Set(lines.map((line) => line.length)).size, 1, 'every line has the same width');
  assert.equal(lines[0].length, width);
  assert.equal(lines.length, Math.ceil(width / 2));
});

test('the SVG is a valid, white-background, black-module document with the requested label', () => {
  const svg = qrSvg(URL, { label: 'QR code de <demo> & cia' });
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'an SVG document');
  assert.match(svg, /viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /fill="#ffffff"\/>/, 'the light background');
  assert.match(svg, /aria-label="QR code de &lt;demo&gt; &amp; cia"/, 'the label is escaped');
  assert.match(svg, /<path d="M\d+ \d+h1v1h-1z/, 'the dark modules are a path of 1×1 squares');
  assert.ok(svg.endsWith('</svg>'));
});
