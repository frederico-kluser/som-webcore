/* Pure copy helpers for the pre-run tutorial. Kept free of DOM so the page and the tests share the
 * exact same memory advice. `navigator.deviceMemory` is a coarse, Chromium-only device class (it is
 * capped at 8 GB and missing on Safari/iOS); we never claim it is free RAM. */

export const TUTORIAL_KEY = 'som-webcore-benchmark-tutorial-v1';

export function memoryAdvice(deviceMemory) {
  const memory = Number.isFinite(deviceMemory) && deviceMemory > 0 ? deviceMemory : null;
  if (memory === null) {
    return {
      tone: 'unknown',
      title: 'Close other apps before you start',
      body: 'This browser does not report device memory, so we cannot tell how much headroom you have. Close other apps and heavy tabs — especially on a phone — before loading the 678 MB Google model.',
    };
  }
  if (memory <= 4) {
    return {
      tone: 'low',
      title: `Your browser reports up to ${memory} GB — close other apps`,
      body: 'The first run loads about 1.3 GB of models. On a low-memory device, close other apps (on a phone, swipe them away in the app switcher) and other heavy tabs. Otherwise the browser can kill this tab while the Google model is loading.',
    };
  }
  return {
    tone: 'ok',
    title: `Your browser reports ${memory >= 8 ? '8+' : memory} GB — you have headroom`,
    body: 'You can keep other apps open. Closing heavy GPU or video apps still gives the benchmark more memory and makes the second engine more comparable.',
  };
}

export function deviceLine(environment) {
  const env = environment ?? {};
  const adapter = env.webgpu?.adapter?.info;
  const memory = Number.isFinite(env.deviceMemory) ? `${env.deviceMemory} GB` : 'memory not reported';
  const cores = Number.isFinite(env.hardwareConcurrency) ? `${env.hardwareConcurrency} cores` : 'cores not reported';
  const gpu = adapter ? [adapter.vendor, adapter.architecture].filter(Boolean).join(' · ') || 'WebGPU adapter' : 'WebGPU adapter not available';
  return `${memory} · ${cores} · ${gpu}`;
}

export function budgetLabel(seconds) {
  const value = Number(seconds);
  if (value === 60) return '1 minute';
  if (value === 180) return '3 minutes';
  if (value === 300) return '5 minutes';
  if (value === 600) return '10 minutes';
  return Number.isFinite(value) && value > 0 ? `${Math.round(value / 60)} minutes` : '1 minute';
}

/**
 * iPhone/iPad Safari (2026-12-05): a plain warning, never a skip. Google's kit runs in its own page
 * after SOM WebCore, and a tab the browser closes is recovered with SOM's results kept
 * (run-flow.js). `null` on every other device.
 */
export function mobileGoogleWarning(appleMobile) {
  if (!appleMobile) return null;
  return {
    title: "Safari on iPhone may close the tab while loading Google's model",
    body: "Google's 678 MB model loads in a fresh page after SOM WebCore finishes. If Safari closes the tab for memory, SOM's results are kept and the page offers to try Google again.",
    short: "SOM's results are kept, and you can try Google again.",
  };
}
