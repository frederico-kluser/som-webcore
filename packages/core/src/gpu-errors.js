// Errors that mean the GPU went away under the library (A-04): a lost device (a driver reset, the GPU
// process restarted) — the engine's own "the GPU device was lost" or the browser's "Device is lost" —
// and, in Chrome, the WebGPU instance of a context that outlived its GPU process ("A valid external
// Instance reference no longer exists"). The model comes back from the local storage, on a new device
// (or a new worker, for the last one); any other error is the caller's.

/** @param {unknown} error */
export function gpuGone(error) {
  return /device (was |is )?lost|instance reference no longer exists/i.test(String(/** @type {any} */ (error)?.message ?? ''));
}
