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

const unavailable = { tracesSurfaceEnabled: false, promptModifiersEnabled: false };
const disabledAtom = Atom.make(AsyncResult.success(unavailable));
const gates = Effect.fn("ForkExtensions.gates")(() =>
  executeConnectedEnvironmentHttpRequest({
    group: "forkTraces",
    method: "GET",
    timeoutMs: 8_000,
    url: (urls) => urls.gates(),
    request: ({ client, headers }) => client.gates({ headers }),
  }),
);
const query = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "fork:gates",
  execute: gates,
  idleTtlMs: 0,
});
const command = createEnvironmentCommand(connectionAtomRuntime, {
  label: "fork:gates:read",
  execute: gates,
});

export function useForkExtensionGates(environmentId: EnvironmentId | null) {
  const result = useAtomValue(
    environmentId && (tracesSurfaceEnabled || promptModifiersEnabled)
      ? query({ environmentId, input: {} })
      : disabledAtom,
  );
  const server = AsyncResult.isSuccess(result) ? result.value : unavailable;
  return {
    resolved: AsyncResult.isSuccess(result),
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
