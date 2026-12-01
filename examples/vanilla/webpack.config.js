// webpack builds the same page: main.js as the entry, the library's worker as a chunk of its own.
import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import HtmlWebpackPlugin from 'html-webpack-plugin';

const here = dirname(fileURLToPath(import.meta.url));

export default {
  mode: 'production',
  entry: './main.js',
  output: { path: resolve(here, 'dist/webpack'), filename: '[name].[contenthash].js', publicPath: 'auto', clean: true },
  // The page's own <script> is Vite's entry; webpack injects its bundle instead.
  plugins: [
    new HtmlWebpackPlugin({ templateContent: readFileSync(resolve(here, 'index.html'), 'utf8').replace(/\s*<script type="module" src="\.\/main\.js"><\/script>/, ''), scriptLoading: 'module' }),
    // The page's stylesheet, as it is (Vite bundles it; here it is only copied).
    { apply: (/** @type {any} */ compiler) => compiler.hooks.afterEmit.tap('copy-style', () => copyFileSync(resolve(here, 'style.css'), resolve(here, 'dist/webpack/style.css'))) },
  ],
  performance: { hints: false },
};
