import { resolveCaptains, resolveForkExtensions } from "@t3tools/shared/extensions/forkExtensions";

export const captainsEnabled = resolveCaptains({
  T3_FORK_EXTENSIONS: import.meta.env.T3_FORK_EXTENSIONS,
  T3_FORK_CAPTAINS_ENABLED: import.meta.env.T3_FORK_CAPTAINS_ENABLED,
});

export const { tracesSurfaceEnabled, promptModifiersEnabled } = resolveForkExtensions({
  T3_FORK_EXTENSIONS: import.meta.env.T3_FORK_EXTENSIONS,
  T3_FORK_TRACES_ENABLED: import.meta.env.T3_FORK_TRACES_ENABLED,
  T3_FORK_PRESETS_ENABLED: import.meta.env.T3_FORK_PRESETS_ENABLED,
});
