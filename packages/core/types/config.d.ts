// The separate configuration point of @som-web/core (RFC-0001 §5). Not part of the Decisions API:
// an application may call configure() once, before its first availability() or create(), or
// never; removing the call changes no other line of code.

/** Licence categories of models/catalog.schema.json. */
export type LicenseCategory = 'permissive' | 'non-commercial' | 'custom';

export interface DecisionModelLibraryConfig {
  /** The model catalog: a URL of a catalog.json, or the catalog object. Default: the bundled catalog. */
  catalog?: string | URL | object;
  /** Upper bound for one model download, in bytes. Default: none of our own (the device's measured budget). */
  downloadBudgetBytes?: number;
  /**
   * GPU bytes one model may hold on this device (C-08). Default: the device's band, decided without
   * allocating: 400 MiB on iOS; a quarter of navigator.deviceMemory on Android; half of it on a
   * computer (1.5 GiB when the browser does not say). With one model (the multilingual Laya) the
   * band decides how it runs: whole, out of core ("capability" only), or not at all ("unavailable").
   */
  memoryBudgetBytes?: number;
  /**
   * The catalog model to run (its id: "laya-multilingual", "crivo-17m", "crivo-68m", "glide-0.4b",
   * "glide-0.8b", "glide-2b"). Default: none — the library chooses among the models the license policy
   * admits (with ["permissive"], the multilingual Laya). The license policy still applies: naming a
   * non-commercial (Crivo) or custom-licensed (GLiDE) model also needs its category in `licenses`.
   */
  model?: string;
  /** Licence categories the library may pick a model from. Default: ["permissive"]. */
  licenses?: readonly LicenseCategory[];
  /** Milliseconds without a decision before the model leaves the GPU. Default: 60000, as Chrome. */
  idleUnloadMs?: number;
}

export declare function configure(options: DecisionModelLibraryConfig): Readonly<DecisionModelLibraryConfig>;
export declare function getConfig(): Readonly<DecisionModelLibraryConfig>;
