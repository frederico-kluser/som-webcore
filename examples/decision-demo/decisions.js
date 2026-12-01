// The polyfill of this page: when the browser has no DecisionModel of its own, the library gives it
// one, with the models of this site (models/catalog.json, next to this file). The page's code
// (app.js) never imports the library: it only uses the Decisions API.

import { configure, DecisionModel } from '@som-web/core';

if (!('DecisionModel' in globalThis)) {
  configure({ catalog: new URL('./models/catalog.json', import.meta.url).href });
  Object.defineProperty(globalThis, 'DecisionModel', { value: DecisionModel, writable: true, configurable: true });
}
