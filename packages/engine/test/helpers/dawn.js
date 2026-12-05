// WebGPU in Node through Dawn (the `webgpu` package): the software-adapter link of the
// oracle chain (METHODOLOGY §6). In CI, SOM_REQUIRE_WEBGPU=1 turns "no adapter" into a
// failure instead of a skip — the upstream CI skipped silently, and that is what we avoid.

import { create, globals } from 'webgpu';

export const webgpuRequired = process.env.SOM_REQUIRE_WEBGPU === '1';

// The GPU object must outlive every adapter and device made from it: if the garbage collector
// takes it, Dawn's instance goes away under them and the process crashes (seen on Windows/D3D12).
/** @type {GPU[]} */
const keepAlive = [];

/**
 * @typedef {{ adapter: GPUAdapter, device: GPUDevice, description: string }} DawnContext
 */

/**
 * Requests a Dawn adapter and device. Resolves to `{ reason }` when there is none.
 * @returns {Promise<DawnContext | { reason: string }>}
 */
export async function requestDawnDevice() {
  let gpu;
  try {
    Object.assign(globalThis, globals);
    // SOM_WEBGPU_BACKEND=vulkan (or d3d12, metal) picks Dawn's backend: the kernels also run where
    // Chrome uses Vulkan (Android, Linux) — Tint's SPIR-V output is not its HLSL or MSL output. On
    // Windows, Dawn's Vulkan backend loads vulkan-1.dll from the folder of dawn.node.
    const backend = process.env.SOM_WEBGPU_BACKEND;
    gpu = create(backend ? [`backend=${backend}`] : []);
    keepAlive.push(gpu);
  } catch (error) {
    return { reason: `Dawn did not load: ${error instanceof Error ? error.message : String(error)}` };
  }
  // SOM_WEBGPU_POWER=high-performance picks the discrete GPU where there are two (measurements).
  const power = process.env.SOM_WEBGPU_POWER;
  // SOM_WEBGPU_POWER=fallback asks for Dawn's software adapter (SwiftShader), like the CI's lavapipe.
  const options = power === 'high-performance' || power === 'low-power' ? { powerPreference: /** @type {GPUPowerPreference} */ (power) } : power === 'fallback' ? { forceFallbackAdapter: true } : undefined;
  const adapter = await gpu.requestAdapter(options);
  if (!adapter) return { reason: 'Dawn found no WebGPU adapter' };
  // SOM_WEBGPU_LIMITS=max asks for every limit the adapter has (C-03: the engine at the adapter's
  // binding size, not only at WebGPU's default 128 MiB); the library itself never does.
  /** @type {Record<string, number> | undefined} */
  let requiredLimits;
  if (process.env.SOM_WEBGPU_LIMITS === 'max') {
    requiredLimits = {};
    for (const key in adapter.limits) {
      const value = /** @type {any} */ (adapter.limits)[key];
      if (typeof value === 'number') requiredLimits[key] = value;
    }
  }
  const device = await adapter.requestDevice(requiredLimits ? { requiredLimits } : undefined);
  const info = adapter.info ?? {};
  const description = [info.vendor, info.architecture, info.device, info.description]
    .filter(Boolean)
    .join(' · ') || 'unknown adapter';
  return { adapter, device, description };
}

/**
 * Compiles WGSL with the device's compiler (Tint, in Dawn) and returns the error messages.
 * @param {GPUDevice} device
 * @param {string} code
 * @returns {Promise<string[]>}
 */
export async function compileWgsl(device, code) {
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ code });
  const info = await module.getCompilationInfo();
  const scopeError = await device.popErrorScope();
  const errors = info.messages
    .filter((m) => m.type === 'error')
    .map((m) => `${m.lineNum}:${m.linePos} ${m.message}`);
  if (errors.length === 0 && scopeError) errors.push(scopeError.message);
  return errors;
}
