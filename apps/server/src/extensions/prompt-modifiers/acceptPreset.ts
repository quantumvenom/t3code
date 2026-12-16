import {
  type OrchestrationV2Command,
  type OrchestrationV2AppThread,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { validatePresetCapabilities } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { compileLivePreset } from "./livePreset.ts";
import { makePresetWorkspace } from "./presetWorkspace.ts";
import { applyCaptainChatContext } from "../captains/captainChatContext.ts";
import { forkExtensions } from "../forkExtensions.ts";

type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
type PresetMessage = Pick<Dispatch, "text" | "context" | "createdBy"> &
  Partial<Pick<Dispatch, "threadId">>;
class PresetUnavailable extends Schema.TaggedError<PresetUnavailable>()("PresetUnavailable", {
  message: Schema.String,
}) {}
export const makePresetAcceptance = Effect.gen(function* () {
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  const resolveWorkspace = yield* makePresetWorkspace;
  return Effect.fn("ForkPresets.acceptForWorkspace")(function* <T extends PresetMessage>(
    command: T,
    parentInstanceId: string,
    currentThread?: Pick<OrchestrationV2AppThread, "projectId" | "worktreePath">,
  ) {
    const cwd =
      forkExtensions().promptModifiersEnabled && command.context?.forkRunPreset
        ? yield* resolveWorkspace(command.threadId, currentThread)
        : undefined;
    return yield* acceptPreset(
      command,
      Option.isSome(registry) ? registry.value.getProviders : Effect.succeed([]),
      parentInstanceId,
      cwd,
    );
  });
});

export const acceptPreset = Effect.fn("ForkPresets.accept")(function* <T extends PresetMessage>(
  command: T,
  providers: Effect.Effect<ReadonlyArray<ServerProvider>>,
  parentInstanceId: string,
  cwd?: string,
) {
  const preset = command.context?.forkRunPreset;
  if (!preset) return command;
  const { forkRunPreset: _preset, ...context } = command.context!;
  const literal = { ...command, context };
  if (
    !forkExtensions().promptModifiersEnabled ||
    command.text.trimStart().startsWith("/") ||
    command.createdBy !== "user"
  )
    return literal;
  const catalog = yield* providers;
  // Capability lookup can yield while the host disables presets.
  if (!forkExtensions().promptModifiersEnabled) return literal;
  const validated = validatePresetCapabilities(preset, catalog, parentInstanceId, cwd);
  if (!validated)
    return yield* new PresetUnavailable({
      message: "Run preset roles are unavailable. Review the preset or turn it off before sending.",
    });
  return {
    ...literal,
    context: { ...context, forkRunPreset: validated },
  };
});

export const makePresetCompilation = Effect.gen(function* () {
  const accept = yield* makePresetAcceptance;
  return Effect.fn("ForkPresets.compileTurn")(function* (
    message: PresetMessage,
    parentInstanceId: string,
    text: string,
  ) {
    const accepted = yield* accept(message, parentInstanceId);
    const compiled = compileLivePreset(accepted.context, text);
    return message.createdBy === "user" && !message.text.trimStart().startsWith("/")
      ? applyCaptainChatContext(message.threadId, compiled)
      : compiled;
  });
});
