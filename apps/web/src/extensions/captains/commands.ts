import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createEnvironmentCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, CaptainRequest } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";

const command = createEnvironmentCommand(connectionAtomRuntime, {
  label: "fork:captains",
  execute: Effect.fn("Captains.execute")((input: CaptainRequest) =>
    executeConnectedEnvironmentHttpRequest({
      group: "forkTraces",
      method: "POST",
      timeoutMs: input.action === "list" ? 10_000 : 35_000,
      url: (urls) => urls.captains(),
      request: ({ client, headers }) => client.captains({ headers, payload: input }),
    }),
  ),
});

export async function requestCaptains(environmentId: EnvironmentId, input: CaptainRequest) {
  const result = await runAtomCommand(
    appAtomRegistry,
    command,
    { environmentId, input },
    { reportFailure: false },
  );
  return result._tag === "Success" ? result.value : null;
}
