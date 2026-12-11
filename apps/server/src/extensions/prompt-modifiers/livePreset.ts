import type { OrchestrationMessageContext, OrchestrationV2DomainEvent } from "@t3tools/contracts";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { forkExtensions } from "../forkExtensions.ts";

export function compileLivePreset(context: OrchestrationMessageContext | undefined, text: string) {
  return applyPreset(forkExtensions().promptModifiersEnabled ? context?.forkRunPreset : null, {
    kind: "provider",
    text,
  }).text;
}

export function cutoffPresetEvents(
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
): ReadonlyArray<OrchestrationV2DomainEvent> {
  if (forkExtensions().promptModifiersEnabled) return events;
  return events.map((event) => {
    if (event.type !== "message.updated" || !event.payload.context?.forkRunPreset) return event;
    const { forkRunPreset: _preset, ...context } = event.payload.context;
    return { ...event, payload: { ...event.payload, context } };
  });
}
