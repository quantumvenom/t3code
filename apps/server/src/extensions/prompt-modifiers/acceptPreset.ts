import { type OrchestrationV2Command, type ServerProvider } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { validatePresetCapabilities } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { compileLivePreset } from "./livePreset.ts";
import { forkExtensions } from "../forkExtensions.ts";

type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
type PresetMessage = Pick<Dispatch, "text" | "context" | "createdBy">;
class PresetUnavailable extends Schema.TaggedError<PresetUnavailable>()("PresetUnavailable", {
  message: Schema.String,
}) {}
export const makePresetAcceptance = Effect.gen(function* () {
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  return <T extends PresetMessage>(command: T, parentInstanceId: string) =>
    acceptPreset(
      command,
      Option.isSome(registry) ? registry.value.getProviders : Effect.succeed([]),
      parentInstanceId,
    );
});

export const acceptPreset = Effect.fn("ForkPresets.accept")(function* <T extends PresetMessage>(
  command: T,
  providers: Effect.Effect<ReadonlyArray<ServerProvider>>,
  parentInstanceId: string,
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
  const validated = validatePresetCapabilities(preset, catalog, parentInstanceId);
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
    return compileLivePreset(accepted.context, text);
  });
});
