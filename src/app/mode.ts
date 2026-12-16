/** Distribution mode, fixed at build time by `__DISTRIBUTION__` (TECH_SPEC §1.2 v0.3, DL-003). */
export type DistributionMode = 'pwa' | 'portable';

export interface ResolvedMode {
  /** Always the build's mode; the URL protocol never switches it. */
  mode: DistributionMode;
  /** True when a portable file is served over http(s), or a PWA build runs off http(s). */
  mismatch: boolean;
}

/**
 * The protocol only produces a mismatch warning (DESIGN_SPEC §6); storage and
 * service-worker choices must branch on the build constant, never on this.
 */
export function resolveMode(build: DistributionMode, protocol: string): ResolvedMode {
  const served = protocol === 'http:' || protocol === 'https:';
  return { mode: build, mismatch: build === 'portable' ? served : !served };
}
