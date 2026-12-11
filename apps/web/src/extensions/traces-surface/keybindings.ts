import type { ResolvedKeybindingRule } from "@t3tools/contracts";
import { tracesSurfaceEnabled } from "../forkExtensions";

export function tracesKeybindings<T extends ReadonlyArray<ResolvedKeybindingRule>>(
  bindings: T,
  enabled = tracesSurfaceEnabled,
): T | ReadonlyArray<ResolvedKeybindingRule> {
  return tracesSurfaceEnabled && enabled
    ? bindings
    : bindings.filter((binding) => binding.command !== "traces.open");
}

export function tracesCommandOptions<T extends string>(
  commands: ReadonlyArray<T>,
  enabled: boolean,
): ReadonlyArray<T> {
  return tracesSurfaceEnabled && enabled
    ? commands
    : commands.filter((command) => command !== "traces.open");
}
