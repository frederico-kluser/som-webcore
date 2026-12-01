// QR codes for the local demo (R-05): one matrix, rendered twice — in the terminal, for the computer,
// and as SVG, for the page. qrcode-generator is MIT and has no dependencies; the rendering here is
// ours (a terminal cell is about twice as tall as wide, so one character carries two rows).
import qrcode from 'qrcode-generator';

/**
 * The matrix of a QR code of `text`. Automatic version (fits the address, 1–40) and level M: a URL
 * of ~55 bytes fits in a version 4 or 5 code, still comfortable to scan from a screen.
 * @param {string} text
 * @returns {{ size: number, dark: (row: number, col: number) => boolean }}
 */
export function qrMatrix(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  return { size, dark: (row, col) => qr.isDark(row, col) };
}

/**
 * The QR as ANSI half blocks, for the terminal: black modules on a white background (the pairing a
 * camera expects), one character per column and two rows per line, with the standard quiet zone.
 * @param {string} text
 * @param {{ quiet?: number }} [options] quiet zone in modules (default 2)
 * @returns {string}
 */
export function qrTerminal(text, { quiet = 2 } = {}) {
  const { size, dark } = qrMatrix(text);
  const width = size + 2 * quiet;
  /** @type {string[]} */
  const lines = [];
  for (let row = 0; row < width; row += 2) {
    let line = '';
    for (let col = 0; col < width; col += 1) {
      const r0 = row - quiet;
      const r1 = row + 1 - quiet;
      const c = col - quiet;
      const inside0 = r0 >= 0 && r0 < size && c >= 0 && c < size;
      const inside1 = r1 >= 0 && r1 < size && c >= 0 && c < size;
      const top = inside0 ? dark(r0, c) : false;
      const bottom = inside1 ? dark(r1, c) : false;
      line += top ? (bottom ? '\u2588' : '\u2580') : (bottom ? '\u2584' : ' ');
    }
    lines.push(line);
  }
  // Foreground black (30), background white (47): both halves of the block characters are defined.
  return `\u001b[30;47m${lines.join('\n')}\u001b[0m`;
}

/**
 * The QR as an SVG document, served at /api/qr.svg and shown in the page — an `<img>` of the same
 * code printed in the terminal. `shape-rendering="crispEdges"` keeps the modules sharp at any size.
 * @param {string} text
 * @param {{ quiet?: number, dark?: string, light?: string, scale?: number, label?: string }} [options]
 * @returns {string}
 */
export function qrSvg(text, { quiet = 2, dark = '#14161a', light = '#ffffff', scale = 8, label = 'QR code' } = {}) {
  const { size, dark: isDark } = qrMatrix(text);
  const total = size + 2 * quiet;
  let path = '';
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
    }
  }
  const aria = label.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total * scale}" height="${total * scale}" role="img" aria-label="${aria}" shape-rendering="crispEdges">`,
    `<rect width="${total}" height="${total}" fill="${light}"/>`,
    `<path d="${path}" fill="${dark}"/>`,
    '</svg>',
  ].join('');
}
