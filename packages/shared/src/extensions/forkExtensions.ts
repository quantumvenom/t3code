export interface ForkExtensionEnvironment {
  readonly T3_FORK_EXTENSIONS?: string | undefined;
  readonly T3_FORK_TRACES_ENABLED?: string | undefined;
  readonly T3_FORK_PRESETS_ENABLED?: string | undefined;
  readonly T3_FORK_TRACES_CARD_WRITE?: string | undefined;
}

export function resolveForkExtensions(environment: ForkExtensionEnvironment) {
  const enabled = (value: string | undefined) =>
    !["off", "false", "0"].includes(value?.trim().toLowerCase() ?? "");
  const master = enabled(environment.T3_FORK_EXTENSIONS);
  return {
    tracesSurfaceEnabled: master && enabled(environment.T3_FORK_TRACES_ENABLED),
    promptModifiersEnabled: master && environment.T3_FORK_PRESETS_ENABLED === "on",
  };
}

export function forkExtensionDefines(environment: ForkExtensionEnvironment) {
  return Object.fromEntries(
    ["T3_FORK_EXTENSIONS", "T3_FORK_TRACES_ENABLED", "T3_FORK_PRESETS_ENABLED"].map((name) => [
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
