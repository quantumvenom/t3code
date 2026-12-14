export interface ForkExtensionEnvironment {
  readonly T3_FORK_EXTENSIONS?: string | undefined;
  readonly T3_FORK_TRACES_ENABLED?: string | undefined;
  readonly T3_FORK_PRESETS_ENABLED?: string | undefined;
  readonly T3_FORK_TRACES_CARD_WRITE?: string | undefined;
  readonly T3_FORK_CAPTAINS_ENABLED?: string | undefined;
}

const enabled = (value: string | undefined) =>
  !["off", "false", "0"].includes(value?.trim().toLowerCase() ?? "");

export function resolveCaptains(environment: ForkExtensionEnvironment) {
  return enabled(environment.T3_FORK_EXTENSIONS) && enabled(environment.T3_FORK_CAPTAINS_ENABLED);
}

export function resolveForkExtensions(environment: ForkExtensionEnvironment) {
  const master = enabled(environment.T3_FORK_EXTENSIONS);
  return {
    tracesSurfaceEnabled: master && enabled(environment.T3_FORK_TRACES_ENABLED),
    promptModifiersEnabled: master && environment.T3_FORK_PRESETS_ENABLED === "on",
  };
}

export function forkExtensionDefines(environment: ForkExtensionEnvironment) {
  return Object.fromEntries(
    [
      "T3_FORK_EXTENSIONS",
      "T3_FORK_TRACES_ENABLED",
      "T3_FORK_PRESETS_ENABLED",
      "T3_FORK_CAPTAINS_ENABLED",
    ].map((name) => [
      `import.meta.env.${name}`,
      JSON.stringify(
        environment[name as keyof ForkExtensionEnvironment] ??
          (name === "T3_FORK_PRESETS_ENABLED" ? "off" : "on"),
      ),
    ]),
  );
}

export function resolveTracesCardWrite(environment: ForkExtensionEnvironment) {
  return (
    resolveForkExtensions(environment).tracesSurfaceEnabled &&
    environment.T3_FORK_TRACES_CARD_WRITE === "on"
  );
}
