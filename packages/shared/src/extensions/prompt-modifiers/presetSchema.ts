import type { ServerProvider } from "@t3tools/contracts";

export interface PresetRole {
  readonly model: string;
  readonly effort: string;
  readonly instanceId?: string | undefined;
  readonly skills?: ReadonlyArray<string> | undefined;
  readonly effortOptionId?: string | undefined;
}

export interface RunPreset {
  readonly id: string;
  readonly version: 1;
  readonly revision: number;
  readonly name: string;
  readonly worker: PresetRole;
  readonly reviewer: PresetRole;
  readonly skills: ReadonlyArray<string>;
  readonly instructions: string;
}

export const PROCUREMENT_ORCHESTRATOR: RunPreset = {
  id: "procurement-orchestrator",
  version: 1,
  revision: 1,
  name: "Procurement Orchestrator",
  worker: { model: "gpt-6.1-sol", effort: "xhigh" },
  reviewer: { model: "gpt-6.2-astra", effort: "xhigh" },
  skills: ["procurement-ops", "trace-pointers"],
  instructions:
    "Use the configured worker for implementation and the configured reviewer for review when the task calls for those roles. A preset does not authorize delegation or skill mutations; follow the user's instructions and native permissions.",
};

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const text = (value: unknown, limit: number) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= limit &&
  !/[\x00-\x1f\x7f]/.test(value);
const validSkills = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) &&
  value.length <= 16 &&
  value.every(
    (skill) => typeof skill === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(skill),
  );
function role(value: unknown): value is PresetRole {
  const row = object(value);
  return (
    row !== null &&
    text(row.model, 128) &&
    text(row.effort, 32) &&
    (row.skills === undefined || validSkills(row.skills)) &&
    (row.effortOptionId === undefined || text(row.effortOptionId, 128)) &&
    (row.instanceId === undefined || text(row.instanceId, 128))
  );
}

function skillsForWorkspace(provider: ServerProvider, cwd?: string | null) {
  return (
    (cwd
      ? provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === cwd)?.skills
      : undefined) ?? provider.skills
  );
}

export function presetRoleChoices(providers: ReadonlyArray<ServerProvider>, cwd?: string | null) {
  return providers
    .filter(
      (provider) =>
        provider.enabled &&
        provider.installed &&
        provider.status === "ready" &&
        provider.availability !== "unavailable",
    )
    .flatMap((provider) =>
      provider.models.flatMap((model) => {
        const descriptor = model.capabilities?.optionDescriptors?.find(
          (option) =>
            option.type === "select" &&
            (option.role === "reasoning" ||
              /^(reasoning_effort|reasoningEffort|effort)$/.test(option.id)),
        );
        return [
          {
            instanceId: provider.instanceId,
            model: model.slug,
            name: model.name,
            providerName: provider.displayName ?? provider.driver,
            effortOptionId: descriptor?.id,
            efforts:
              descriptor?.type === "select"
                ? descriptor.options.map((option) => option.id)
                : ["default"],
            skills: skillsForWorkspace(provider, cwd)
              .filter((skill) => skill.enabled && !skill.userInvocationOnly)
              .map((skill) => skill.name),
          },
        ];
      }),
    );
}

export function validatePresetCapabilities(
  preset: RunPreset,
  providers: ReadonlyArray<ServerProvider>,
  parentInstanceId?: string | undefined,
  cwd?: string | null,
): RunPreset | null {
  const choices = presetRoleChoices(providers, cwd);
  const resolve = (role: PresetRole) => {
    const candidates = choices.filter(
      (choice) =>
        choice.model === role.model &&
        (!role.instanceId || choice.instanceId === role.instanceId) &&
        choice.efforts.includes(role.effort) &&
        (role.skills ?? []).every((skill) => choice.skills.includes(skill)),
    );
    return candidates.length === 1
      ? {
          ...role,
          instanceId: candidates[0]!.instanceId,
          effortOptionId: candidates[0]!.effortOptionId,
        }
      : null;
  };
  const worker = resolve(preset.worker),
    reviewer = resolve(preset.reviewer);
  const installedSkills = new Set(
    providers
      .filter(
        (provider) =>
          provider.instanceId === parentInstanceId &&
          provider.enabled &&
          provider.installed &&
          provider.status === "ready" &&
          provider.availability !== "unavailable",
      )
      .flatMap((provider) =>
        skillsForWorkspace(provider, cwd)
          .filter((skill) => skill.enabled && !skill.userInvocationOnly)
          .map((skill) => skill.name),
      ),
  );
  return worker && reviewer && preset.skills.every((skill) => installedSkills.has(skill))
    ? { ...preset, worker, reviewer }
    : null;
}

export function parsePreset(value: unknown): RunPreset | null {
  const row = object(value);
  if (
    !row ||
    row.version !== 1 ||
    !text(row.id, 64) ||
    !/^[a-z][a-z0-9-]*$/.test(row.id as string) ||
    typeof row.revision !== "number" ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !text(row.name, 80) ||
    !role(row.worker) ||
    !role(row.reviewer) ||
    !Array.isArray(row.skills) ||
    row.skills.length > 16 ||
    !row.skills.every(
      (skill) => typeof skill === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(skill),
    ) ||
    typeof row.instructions !== "string" ||
    row.instructions.length > 4000
  )
    return null;
  return {
    id: row.id as string,
    version: 1,
    revision: row.revision,
    name: row.name as string,
    worker: row.worker,
    reviewer: row.reviewer,
    skills: [...new Set(row.skills as string[])],
    instructions: row.instructions,
  };
}
