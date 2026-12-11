import type { RunPreset } from "./presetSchema.ts";

export interface PresetInput {
  readonly text: string;
  readonly kind: "provider" | "slash_command" | "pending_question" | "queue_control";
}

export function presetInstructions(preset: RunPreset, draft = ""): string {
  const skills = preset.skills.filter(
    (skill) => !new RegExp(`\\$${skill}(?![A-Za-z0-9_-])`).test(draft),
  );
  return [
    `<!-- t3-run-preset:v1 ${preset.id}@${preset.revision} -->`,
    `Run preset: ${preset.name}. Parent: current native model.`,
    `Worker (implementation): ${preset.worker.model} · ${preset.worker.effort}${preset.worker.instanceId ? ` · instance ${preset.worker.instanceId}` : ""}.`,
    `Reviewer (review): ${preset.reviewer.model} · ${preset.reviewer.effort}${preset.reviewer.instanceId ? ` · instance ${preset.reviewer.instanceId}` : ""}.`,
    "Role routing is advisory. Use only supported models/options and explicit targets; report unavailable requirements without substituting another model.",
    ...(skills.length ? [`Skills: ${skills.map((skill) => `$${skill}`).join(" ")}`] : []),
    preset.instructions,
    "<!-- /t3-run-preset -->",
  ]
    .filter(Boolean)
    .join("\n");
}

export function applyPreset<T extends PresetInput>(
  preset: RunPreset | null | undefined,
  input: T,
): T {
  if (!preset || input.kind !== "provider" || input.text.trimStart().startsWith("/")) return input;
  const marker = "\n\n<!-- t3-run-preset:v1 ";
  const start = input.text.lastIndexOf(marker);
  if (start >= 0) {
    const raw = input.text.slice(0, start);
    if (input.text === `${raw}\n\n${presetInstructions(preset, raw)}`) return input;
  }
  return { ...input, text: `${input.text}\n\n${presetInstructions(preset, input.text)}` };
}
