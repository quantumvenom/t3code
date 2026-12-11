import { useAtomValue } from "@effect/atom-react";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import {
  createEnvironmentCommand,
  createEnvironmentQueryAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { recordTracesGate } from "./gateState";
import { clearEnvironmentPresets } from "./prompt-modifiers/presetStore";

const unavailable = { tracesSurfaceEnabled: false, promptModifiersEnabled: false };
const disabledAtom = Atom.make(AsyncResult.success(unavailable));
const disabledLearnedAtom = Atom.make(null);
export function unsupportedGates(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const row = error as Record<string, unknown>;
  return (
    [404, 405, 501].includes(Number(row.status)) ||
    [row.cause, row.reason, row.response, row.error].some(
      (nested) => nested !== error && unsupportedGates(nested),
    )
  );
}
const gates = Effect.fn("ForkExtensions.gates")(() =>
  executeConnectedEnvironmentHttpRequest({
    group: "forkTraces",
    method: "GET",
    timeoutMs: 8_000,
    url: (urls) => urls.gates(),
    request: ({ client, headers }) => client.gates({ headers }),
  }).pipe(Effect.catchIf(unsupportedGates, () => Effect.succeed(unavailable))),
);
const learnedGates = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<typeof unavailable | null>(null),
);
function publishGates(environmentId: EnvironmentId, value: typeof unavailable) {
  appAtomRegistry.set(learnedGates(environmentId), value);
  recordTracesGate(environmentId, value.tracesSurfaceEnabled);
  if (!value.promptModifiersEnabled) clearEnvironmentPresets(environmentId);
}
const query = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "fork:gates",
  execute: (input: { environmentId: EnvironmentId }) =>
    gates().pipe(
      Effect.tap((value) => Effect.sync(() => publishGates(input.environmentId, value))),
    ),
  idleTtlMs: 0,
});
const command = createEnvironmentCommand(connectionAtomRuntime, {
  label: "fork:gates:read",
  execute: gates,
});

export function useForkExtensionGates(environmentId: EnvironmentId | null) {
  const result = useAtomValue(
    environmentId && (tracesSurfaceEnabled || promptModifiersEnabled)
      ? query({ environmentId, input: { environmentId } })
      : disabledAtom,
  );
  const learned = useAtomValue(environmentId ? learnedGates(environmentId) : disabledLearnedAtom);
  const server = AsyncResult.isSuccess(result) ? (learned ?? result.value) : unavailable;
  return {
    resolved: AsyncResult.isSuccess(result),
    failed: AsyncResult.isFailure(result),
    tracesSurfaceEnabled: tracesSurfaceEnabled && server.tracesSurfaceEnabled,
    promptModifiersEnabled: promptModifiersEnabled && server.promptModifiersEnabled,
  };
}

export async function readForkExtensionGates(environmentId: EnvironmentId) {
  const result = await runAtomCommand(
    appAtomRegistry,
    command,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  if (result._tag === "Success") publishGates(environmentId, result.value);
  return result;
}
