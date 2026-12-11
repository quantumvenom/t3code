import {
  ProviderInstanceId,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestrationMessageContext,
  type ServerProvider,
} from "@t3tools/contracts";
import { validatePresetCapabilities } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import * as Effect from "effect/Effect";
import { forkExtensions } from "../forkExtensions.ts";

export const presetDelegateDefaults = Effect.fn("ForkPresets.delegateDefaults")(function* <E>(
  input: OrchestratorMcpDelegateTaskInput,
  parentInstanceId: string,
  providers: ReadonlyArray<ServerProvider>,
  loadContext: () => Effect.Effect<OrchestrationMessageContext | undefined, E>,
) {
  if (
    !forkExtensions().promptModifiersEnabled ||
    (input.role !== undefined && input.role !== "implementation" && input.role !== "review") ||
    input.target?.environmentId !== undefined
  )
    return input;
  const context = yield* loadContext();
  if (!forkExtensions().promptModifiersEnabled || !context?.forkRunPreset) return input;
  const preset = validatePresetCapabilities(context.forkRunPreset, providers, parentInstanceId);
  if (!preset) return input;
  const role = input.role === "review" ? preset.reviewer : preset.worker;
  const explicit = input.target;
  if (
    (explicit?.model !== undefined && explicit.model !== role.model) ||
    (explicit?.providerInstanceId !== undefined &&
      explicit.providerInstanceId !== role.instanceId) ||
    (explicit?.driverKind !== undefined &&
      explicit.driverKind !==
        providers.find((provider) => provider.instanceId === role.instanceId)?.driver)
  )
    return input;
  const skills = /\$[A-Za-z][A-Za-z0-9_-]*/.test(input.task) ? [] : (role.skills ?? []);
  return {
    ...input,
    target: {
      ...explicit,
      providerInstanceId: ProviderInstanceId.make(role.instanceId!),
      model: role.model,
      options:
        explicit?.options ??
        (role.effortOptionId ? [{ id: role.effortOptionId, value: role.effort }] : []),
    },
    task: skills.length
      ? `${input.task}\n\n${skills.map((skill) => `$${skill}`).join(" ")}`
      : input.task,
  } satisfies OrchestratorMcpDelegateTaskInput;
});
