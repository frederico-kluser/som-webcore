// The state the local server publishes (scripts/serve.mjs): the addresses, the model of the cache,
// the local CA and the QR code. The page never hard-codes a port or an address.

/** @returns {Promise<any>} */
export async function getSession() {
  const response = await fetch('/api/session', { cache: 'no-store' });
  if (!response.ok) throw new Error(`/api/session: HTTP ${response.status}`);
  return response.json();
}

/** Reloads the page when the server sees a file change (Vite's watcher, SSE). @returns {() => void} */
export function reloadOnChange() {
  if (typeof EventSource === 'undefined') return () => {};
  const source = new EventSource('/api/reload');
  source.addEventListener('message', (event) => {
    if (event.data === 'reload') location.reload();
  });
  return () => source.close();
}

/**
 * Sends the page's result to the server, for an automated run (bench/results/): the evidence of the
 * test in the emulator (bench/spike-mobile/run-android.mjs reads the JSON it writes). `name` comes
 * from the `?autotest=` of the page URL, and the token from the session.
 * @param {any} session
 * @param {string} name
 * @param {object} payload
 */
export async function postResult(session, name, payload) {
  const response = await fetch(`/api/results?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Playground-Token': session?.token ?? '' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`/api/results: HTTP ${response.status}`);
  return response.json();
}

/** The WebGPU adapter of this device, for the diagnostic of a decision (R-07 will show it). */
export async function gpuInfo() {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return null;
    const info = adapter.info ?? {};
    return {
      vendor: info.vendor ?? null,
      architecture: info.architecture ?? null,
      device: info.device ?? null,
      description: info.description ?? null,
    };
  } catch {
    return null;
  }
}
