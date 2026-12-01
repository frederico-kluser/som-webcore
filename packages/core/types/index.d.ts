// Public types of @som-web/core: the Decisions API surface (`DecisionModel`), identical to Chrome's.
// Module form of bench/spike-mobile/decision-model.d.ts (T-05); global names in ./global.d.ts.
// Specification and per-member provenance: docs/spec/decisions-api-surface.md. Contract: RFC-0001
// (docs/rfcs/0001-decision-contract.md). Nothing here is a name of our own: the library's own
// settings live in ./config.d.ts, outside this surface.
//
// Sources (checked 2026-11-21):
//   [I157] Chrome 157.0.8103.79 — third_party/blink/renderer/modules/ai/decision_model.idl at that tag
//   [I160] Chrome 160.0.8174.2  — the same file at that tag (the reference build)
//   [RT]   runtime capture in both browsers: bench/results/2026-11-21-surface-chrome-*.json
//   [EX]   explainer github.com/explainers-by-googlers/decisions-api, commit
//          5ce6e10a81f766efaec670282696c0c57ba2de50 (2026-11-11), README.md
// Version-specific members left out on purpose (see the specification): `context` (I157 only) and
// `devTrialBackend` (I160 only, "Dev Trial Only"). The library converts both like Chrome 160 does.

/** [I157][I160] availability.idl · [EX] "Potential Solution". */
export type Availability = "unavailable" | "downloadable" | "downloading" | "available";

/**
 * [I157][I160] declared in summarizer.idl, used by decision_model.idl. Not in [EX].
 *
 * This library has one model, the multilingual Laya (ADR 0014): the three values choose that same
 * model, and what changes is how it runs on the device. "capability" may run it out of core (one
 * layer at a time from the OPFS) when it does not fit the GPU band whole; "speed" and "auto" run it
 * whole or not at all. Where not even out of core fits, availability() is "unavailable".
 */
export type PerformancePreference = "auto" | "speed" | "capability";

/** [I157][I160] decision_model.idl · [EX] "Common Decision Tasks". */
export type DecisionModelQuestionType = "boolean" | "choice" | "score";

/** [I157][I160] language_model_create_options.idl (shared with the Prompt API). */
export type LanguageModelMessageType = "text" | "image" | "audio" | "tool-call" | "tool-response";

/** [I157][I160] language_model_create_options.idl · [EX] "Input & Language Configuration". */
export interface LanguageModelExpected {
  type: LanguageModelMessageType;
  languages?: string[];
}

/** [I157][I160] decision_model.idl · [EX] use case 1. */
export interface DecisionModelOption {
  label: string;
  description?: string;
}

/** [I157][I160] decision_model.idl · [EX] "Potential Solution". */
export interface DecisionModelQuestion {
  id: string;
  prompt: string;
  type: DecisionModelQuestionType;
  /** Required for "choice" (2–26), optional for "score" (2–9 in I157, 2–11 in I160; default "1"–"5"), forbidden for "boolean". */
  options?: DecisionModelOption[];
}

/** [I157][I160] decision_model.idl (`DecisionModelCreateCoreOptions`). */
export interface DecisionModelCreateCoreOptions {
  /** [I157][I160] · [EX] "Input & Language Configuration". */
  expectedInputs?: LanguageModelExpected[];
  /** [I157][I160] At most 16. Required by create(); optional for availability(). */
  questions?: DecisionModelQuestion[];
  /** [I157][I160] Defaults to "auto". Not in [EX]. */
  preference?: PerformancePreference;
}

/** [I157][I160] create_monitor.idl (shared with the other built-in AI APIs) · [EX] "monitor callbacks". */
export interface CreateMonitor extends EventTarget {
  ondownloadprogress: ((this: CreateMonitor, event: ProgressEvent) => unknown) | null;
  addEventListener(type: "downloadprogress", listener: (this: CreateMonitor, event: ProgressEvent) => unknown, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
}

/** [I157][I160] create_monitor.idl. */
export type CreateMonitorCallback = (monitor: CreateMonitor) => void;

/** [I157][I160] decision_model.idl (`DecisionModelCreateOptions`) · [EX] "`AbortSignal` (`signal`) support", "`monitor` callbacks". */
export interface DecisionModelCreateOptions extends DecisionModelCreateCoreOptions {
  signal?: AbortSignal;
  monitor?: CreateMonitorCallback;
}

/** [I157][I160] decision_model.idl (`DecisionModelDecideOptions`). */
export interface DecisionModelDecideOptions {
  signal?: AbortSignal;
}

/**
 * [I157][I160] decision_model.idl (`DecisionModelDecision`) · [EX] "Potential Solution".
 * The IDL marks every member optional; the implementation always sets id, label, confidence and
 * probabilities, and sets expectedScore only for "score" questions ([I160] DecisionModelSchemaCompiler::DecodeResult, [RT]).
 */
export interface DecisionModelDecision {
  id: string;
  label: string;
  /** Only for "score": sum of value × probability, value = the numeric label when every label is a finite number, else the 1-based position. */
  expectedScore?: number;
  /** Implementation: the probability of the winning label. [EX] says it should not equal the top probability. */
  confidence: number;
  /** Keyed by option label; "true"/"false" for "boolean"; "1"–"5" for "score" without options. */
  probabilities: Record<string, number>;
}

/** [I157][I160] decision_model.idl — keyed by question id. */
export type DecisionModelResult = Record<string, DecisionModelDecision>;

/**
 * Exported by @som-web/core as the browser's own DecisionModel when the page has one, otherwise
 * this library's; application code calls it exactly as it calls the native one.
 *
 * [I157][I160] decision_model.idl — `[Exposed=(Window, Worker), SecureContext]`, gated by the
 * `AIDecisionModelAPI` feature. Not constructible: `new DecisionModel()` throws TypeError "Illegal constructor".
 */
export declare class DecisionModel {
  private constructor();
  /** [I157][I160] [EX]. Rejects with TypeError/RangeError on an invalid schema. */
  static availability(options?: DecisionModelCreateCoreOptions): Promise<Availability>;
  /** [I157][I160] [EX]. Needs transient user activation when the model is "downloadable" or "downloading". */
  static create(options?: DecisionModelCreateOptions): Promise<DecisionModel>;
  /** [I157][I160] [EX]. The input must not be blank. */
  decide(input: string, options?: DecisionModelDecideOptions): Promise<DecisionModelResult>;
  /** [I157][I160] [EX]. */
  destroy(): void;
  /** [I157][I160] Read-only; the preference passed to create(). Not in [EX]. */
  readonly preference: PerformancePreference;
}

// ---------------------------------------------------------------------------------------------
// Module exports of @som-web/core (not part of the Decisions API surface).

/** The browser's own `DecisionModel`, when the scope exposes one. */
export declare function getNativeDecisionModel(scope?: object): typeof DecisionModel | undefined;

export { configure, getConfig } from './config.js';
export type { DecisionModelLibraryConfig, LicenseCategory } from './config.js';
export type { DecisionBackend, LoadedModel, NormalizedQuestion, QuestionLayout } from './backend.js';

// The RFC-0006 extensions: module exports, outside the Decisions API surface (docs/spec, section 9).
export { DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS, downloadProgress, observeDownload, watchDownloadProgress } from './download-progress.js';
export type {
  DownloadBytes,
  DownloadProgress,
  DownloadProgressOptions,
  DownloadState,
  WatchDownloadProgressOptions,
} from './download-progress.js';

/** Builds a DecisionModel class over a decision backend (engine bindings; K-05). */
export declare function createDecisionModelClass(
  backend: import('./backend.js').DecisionBackend,
  options?: { hasActivation?: () => boolean },
): typeof DecisionModel;

/** Chrome's result decoder (engine bindings and tests). */
export declare function decodeDecision(layout: import('./backend.js').QuestionLayout, scores: ArrayLike<number>): DecisionModelDecision;
