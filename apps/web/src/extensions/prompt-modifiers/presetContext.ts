import type { OrchestrationMessageContext } from "@t3tools/contracts";
import type { RunPreset } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { msg } from "gt-react";
import { m } from "../../i18n/messages";

export function presetMultipleModelError(preset: RunPreset | null | undefined, targets: number) {
  return preset && targets > 0
    ? m(
        msg(
          "Run presets support one parent model. Turn off the preset to send to multiple models.",
        ),
      )
    : null;
}

export function withPresetContext(
  context: OrchestrationMessageContext | undefined,
  preset: RunPreset | null | undefined,
): OrchestrationMessageContext | undefined {
  return preset ? { ...(context ?? { version: 1, records: [] }), forkRunPreset: preset } : context;
}

export function queuedPresetMetadata(context: OrchestrationMessageContext | undefined) {
  return context?.forkRunPreset ? { forkRunPreset: context.forkRunPreset } : {};
}
