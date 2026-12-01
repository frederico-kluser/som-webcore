// The device's memory band (C-08): the GPU bytes one model may hold on this device, decided without
// allocating anything — iOS kills a tab that probes its memory (C-01), with no event.
//
//   iPhone and iPad: 400 MiB. The tab of the iPhone measured in C-01 died at ~1.7–2.0 GiB, GPU,
//     ArrayBuffers and Wasm counted together; half of that (~800 MiB) is the band of that device.
//     The browser does not say which iPhone it is nor how much RAM it has, and the oldest iPhones
//     with WebGPU have half the RAM: 400 MiB holds on any of them (the roadmap's starting band).
//   Android: a quarter of navigator.deviceMemory (2 GiB when the browser does not say): the GPU
//     shares the RAM with the system and the other apps. Not measured on a phone yet.
//   Computer: half of navigator.deviceMemory (Chrome says at most 8 GiB); 1.5 GiB when the browser
//     does not say (Safari, Firefox): the floor measured on the Mac mini (C-01).
// An application that knows better says so: configure({ memoryBudgetBytes }).

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/**
 * @typedef {object} NavigatorLike
 * @property {string} [userAgent]
 * @property {number} [maxTouchPoints]
 * @property {number} [deviceMemory]
 * @property {{ mobile?: boolean }} [userAgentData]
 */

/**
 * @param {NavigatorLike} [nav]
 * @returns {{ bytes: number, rule: 'ios' | 'android' | 'android-device-memory' | 'desktop' | 'desktop-device-memory' }}
 */
export function deviceBand(nav = /** @type {any} */ (globalThis.navigator) ?? {}) {
  const ua = String(nav.userAgent ?? '');
  // An iPad asks for the desktop site: a Mac with a touch screen is one.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1)) return { bytes: 400 * MiB, rule: 'ios' };
  const memory = Number(nav.deviceMemory);
  const known = Number.isFinite(memory) && memory > 0;
  if (/Android/.test(ua) || nav.userAgentData?.mobile === true) {
    return known ? { bytes: Math.round(memory * GiB * 0.25), rule: 'android-device-memory' } : { bytes: 512 * MiB, rule: 'android' };
  }
  return known ? { bytes: Math.round(memory * GiB * 0.5), rule: 'desktop-device-memory' } : { bytes: 1.5 * GiB, rule: 'desktop' };
}
