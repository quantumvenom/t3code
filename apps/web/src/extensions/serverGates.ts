import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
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
const query = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "fork:gates",
  execute: (input: { environmentId: EnvironmentId }) =>
    gates().pipe(
      Effect.tap((value) =>
        Effect.sync(() => recordTracesGate(input.environmentId, value.tracesSurfaceEnabled)),
      ),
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
  const server = AsyncResult.isSuccess(result) ? result.value : unavailable;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- authoritative server gates reconcile persisted panels and preset selections.
  useEffect(() => {
    if (environmentId && AsyncResult.isSuccess(result)) {
      recordTracesGate(environmentId, result.value.tracesSurfaceEnabled);
      if (!result.value.promptModifiersEnabled) clearEnvironmentPresets(environmentId);
    }
  }, [environmentId, result]);
  return {
    resolved: AsyncResult.isSuccess(result),
    failed: AsyncResult.isFailure(result),
    tracesSurfaceEnabled: tracesSurfaceEnabled && server.tracesSurfaceEnabled,
    promptModifiersEnabled: promptModifiersEnabled && server.promptModifiersEnabled,
  };
}

export function readForkExtensionGates(environmentId: EnvironmentId) {
  return runAtomCommand(
    appAtomRegistry,
    command,
    { environmentId, input: {} },
    { reportFailure: false },
  );
}
