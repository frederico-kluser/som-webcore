// Public types of the RFC-0006 download-progress extensions. Outside the Decisions API surface
// (docs/spec/decisions-api-surface.md, section 9): these names are module exports of @som-web/core,
// never members of the global DecisionModel, of the class or of DecisionModelCreateOptions.

import type { DecisionModelCreateCoreOptions, CreateMonitor } from './index.js';

/** Where the download of the model stands (RFC-0006 §2.4). */
export type DownloadState = "none" | "downloading" | "complete" | "error";

/** The shortest interval watchDownloadProgress() uses. */
export declare const MIN_INTERVAL_MS: 100;
/** The default interval of watchDownloadProgress(). */
export declare const DEFAULT_INTERVAL_MS: 250;

/** The bytes of the model: how many are stored and how many the catalog sums. */
export interface DownloadBytes {
  /** Bytes already downloaded and accounted for: stored files count fully, including one that came from the shared storage. */
  loaded: number;
  /** Sum of the sizes of the model files, from the catalog. */
  total: number;
}

/**
 * The snapshot of RFC-0006: one object per call, never a shared mutable reference.
 * `bytes` is null over the native API (the browser's monitor carries fractions, not bytes);
 * `bytesPerSecond` and `remainingMs` appear only while downloading with known bytes; `error` only
 * in the "error" state, and it is the error name, never its message or a URL.
 */
export interface DownloadProgress {
  state: DownloadState;
  /** loaded / total, 0 when the total is unknown; 1 when complete. */
  fraction: number;
  bytes: DownloadBytes | null;
  /** Id of the catalog's model; null when there is no download and no stored model. */
  model: string | null;
  bytesPerSecond?: number;
  remainingMs?: number;
  error?: string;
}

/** The options of downloadProgress(): the availability() options plus an abort signal. */
export interface DownloadProgressOptions extends DecisionModelCreateCoreOptions {
  signal?: AbortSignal;
}

/** The options of watchDownloadProgress(): the downloadProgress() ones plus the sampling interval. */
export interface WatchDownloadProgressOptions extends DownloadProgressOptions {
  /** Milliseconds between snapshots; default 250, values from 0 to 99 become 100, negatives are a RangeError. */
  intervalMs?: number;
}

/**
 * `@som-web/core`'s downloadProgress (RFC-0006 §2.1): the snapshot for the model `availability()`
 * would choose, with its options and validation. It never downloads and never fetches the catalog.
 */
export declare function downloadProgress(options?: DownloadProgressOptions): Promise<DownloadProgress>;

/**
 * `@som-web/core`'s watchDownloadProgress (RFC-0006 §2.2): the callback receives the snapshot
 * immediately and then at most once per interval while the download runs; the observation stops on
 * "complete", on "error", on the signal, on pagehide or when the returned function is called, and no
 * timer survives.
 */
export declare function watchDownloadProgress(
  callback: (progress: DownloadProgress) => unknown,
  options?: WatchDownloadProgressOptions,
): () => void;

/**
 * `@som-web/core`'s observeDownload (RFC-0006 §2.3): the CreateMonitorCallback a page with the
 * browser's own DecisionModel passes to `create()`.
 */
export declare function observeDownload(monitor: CreateMonitor): void;
