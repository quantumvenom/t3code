import {
  ProviderInstanceId,
  OrchestratorMcpFailure,
  type OrchestratorMcpDelegateTaskInput,
  type OrchestrationMessageContext,
  type ServerProvider,
} from "@t3tools/contracts";
import { validatePresetCapabilities } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import * as Effect from "effect/Effect";
import { presetWorkspace } from "./presetWorkspace.ts";
import { forkExtensions } from "../forkExtensions.ts";

export const presetDelegateDefaults = Effect.fn("ForkPresets.delegateDefaults")(function* <E>(
  input: OrchestratorMcpDelegateTaskInput,
  parentInstanceId: string,
  providers: ReadonlyArray<ServerProvider>,
  loadContext: () => Effect.Effect<OrchestrationMessageContext | undefined, E>,
  threadId?: import("@t3tools/contracts").ThreadId,
) {
  if (
    !forkExtensions().promptModifiersEnabled ||
    (input.role !== undefined && input.role !== "implementation" && input.role !== "review") ||
    input.target?.environmentId !== undefined
  )
    return input;
  const context = yield* loadContext();
  if (!forkExtensions().promptModifiersEnabled || !context?.forkRunPreset) return input;
  const cwd = yield* presetWorkspace(threadId);
  if (!forkExtensions().promptModifiersEnabled) return input;
  const preset = validatePresetCapabilities(
    context.forkRunPreset,
    providers,
    parentInstanceId,
    cwd,
  );
  const hasExplicitModelTarget =
    input.target?.model !== undefined ||
    input.target?.providerInstanceId !== undefined ||
    input.target?.driverKind !== undefined;
  if (!preset) {
    if (hasExplicitModelTarget) return input;
    return yield* new OrchestratorMcpFailure({
      code: "model_unavailable",
      message:
        "Run preset worker or reviewer is unavailable. Review the preset or provide an explicit target.",
    });
  }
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
  const mentions = new Set(input.task.match(/\$[A-Za-z0-9][A-Za-z0-9_-]*/g) ?? []);
  const skills = (role.skills ?? []).filter((skill) => !mentions.has(`$${skill}`));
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
