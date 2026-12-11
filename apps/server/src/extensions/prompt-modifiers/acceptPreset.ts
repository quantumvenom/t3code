import { type OrchestrationV2Command, type ServerProvider } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { validatePresetCapabilities } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { forkExtensions } from "../forkExtensions.ts";

type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
class PresetUnavailable extends Schema.TaggedError<PresetUnavailable>()("PresetUnavailable", {
  message: Schema.String,
}) {}
export const makePresetAcceptance = Effect.gen(function* () {
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  return (command: Dispatch) =>
    acceptPreset(
      command,
      Option.isSome(registry) ? registry.value.getProviders : Effect.succeed([]),
    );
});

export const acceptPreset = Effect.fn("ForkPresets.accept")(function* (
  command: Dispatch,
  providers: Effect.Effect<ReadonlyArray<ServerProvider>>,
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
  // The live cutoff is checked after the asynchronous capability read, immediately before compilation.
  if (!forkExtensions().promptModifiersEnabled) return literal;
  const validated = validatePresetCapabilities(preset, catalog);
  if (!validated)
    return yield* new PresetUnavailable({
      message: "Run preset roles are unavailable. Review the preset or turn it off before sending.",
    });
  return {
    ...literal,
    text: applyPreset(validated, { kind: "provider", text: command.text }).text,
  };
});
