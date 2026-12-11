import type { RunPreset } from "./presetSchema.ts";

export interface PresetInput {
  readonly text: string;
  readonly kind: "provider" | "slash_command" | "pending_question" | "queue_control";
}

export function presetInstructions(preset: RunPreset, draft = ""): string {
  const skills = preset.skills.filter(
    (skill) => !new RegExp(`\\$${skill}(?![A-Za-z0-9_-])`).test(draft),
  );
  const hasExplicitSkill = /(^|[^A-Za-z0-9_$-])\$[A-Za-z0-9][A-Za-z0-9_-]*/.test(draft);
  const parentSkill = (skill: string) => (hasExplicitSkill ? skill : `$${skill}`);
  const instructions = hasExplicitSkill
    ? preset.instructions.replace(/(^|[^A-Za-z0-9_$-])\$([A-Za-z0-9][A-Za-z0-9_-]*)/g, "$1$2")
    : preset.instructions;
  return [
    `<!-- t3-run-preset:v1 ${preset.id}@${preset.revision} -->`,
    `Run preset: ${preset.name}. Parent: current native model.`,
    `Worker (implementation): ${preset.worker.model} · ${preset.worker.effort}${preset.worker.instanceId ? ` · instance ${preset.worker.instanceId}` : ""}.`,
    `Reviewer (review): ${preset.reviewer.model} · ${preset.reviewer.effort}${preset.reviewer.instanceId ? ` · instance ${preset.reviewer.instanceId}` : ""}.`,
    "Role routing below is validated against this server's installed capabilities at turn acceptance. These are instructions, not a change to the native parent model or authorization to delegate.",
    `Worker target: ${JSON.stringify({ providerInstanceId: preset.worker.instanceId, model: preset.worker.model, options: preset.worker.effortOptionId ? [{ id: preset.worker.effortOptionId, value: preset.worker.effort }] : [] })}`,
    `Reviewer target: ${JSON.stringify({ providerInstanceId: preset.reviewer.instanceId, model: preset.reviewer.model, options: preset.reviewer.effortOptionId ? [{ id: preset.reviewer.effortOptionId, value: preset.reviewer.effort }] : [] })}`,
    ...(skills.length ? [`Parent skills: ${skills.map(parentSkill).join(" ")}`] : []),
    `Worker skills: ${(preset.worker.skills ?? []).join(" ") || "none"}`,
    `Reviewer skills: ${(preset.reviewer.skills ?? []).join(" ") || "none"}`,
    instructions,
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
