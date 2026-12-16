import {
  DEFAULT_CAPTAIN_MODEL,
  type CaptainModel,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { createModelSelection, resolveSelectableModel } from "@t3tools/shared/model";
import { getAppModelOptionsForInstance, type AppModelOption } from "../../modelSelection";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
  type ProviderInstanceEntry,
} from "../../providerInstances";

const REASONING_ID_RE = /^(?:reasoning_effort|reasoningEffort|effort|thinkingEffort|variant)$/;

export function findReasoningDescriptor(
  entry: ProviderInstanceEntry | undefined,
  modelSlug: string,
) {
  if (!entry) return null;
  const resolvedSlug =
    resolveSelectableModel(entry.driverKind, modelSlug, entry.models) ?? modelSlug;
  const model = entry.models.find((candidate) => candidate.slug === resolvedSlug);
  const descriptor = model?.capabilities?.optionDescriptors?.find(
    (option) =>
      option.type === "select" && (option.role === "reasoning" || REASONING_ID_RE.test(option.id)),
  );
  return descriptor?.type === "select" ? descriptor : null;
}

export function extractEffortFromOptions(
  entry: ProviderInstanceEntry | undefined,
  modelSlug: string,
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
): string {
  if (!options || options.length === 0) return "";
  const descriptor = findReasoningDescriptor(entry, modelSlug);
  if (descriptor) {
    const match = options.find((opt) => opt.id === descriptor.id);
    if (match && typeof match.value === "string") return match.value;
  }
  const fallback = options.find((opt) => REASONING_ID_RE.test(opt.id));
  return fallback && typeof fallback.value === "string" ? fallback.value : "";
}

export function pickEffortForEntryModel(
  entry: ProviderInstanceEntry | undefined,
  modelSlug: string,
  preferred: string,
): string {
  const descriptor = findReasoningDescriptor(entry, modelSlug);
  if (!descriptor || descriptor.options.length === 0) return "";
  const ids = descriptor.options.map((opt) => opt.id);
  if (preferred && ids.includes(preferred)) return preferred;
  if (ids.includes("low")) return "low";
  return descriptor.options.find((opt) => opt.isDefault)?.id ?? ids[0] ?? "";
}

export function buildCaptainModelCatalog(
  providers: ReadonlyArray<ServerProvider>,
  settings: UnifiedSettings,
  projectId: ProjectId | null,
  pinned?: ReadonlyMap<ProviderInstanceId, string>,
): {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
} {
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of entries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(settings, entry, pinned?.get(entry.instanceId) ?? null, {
        keepHiddenSelection: true,
      }),
    );
  }
  return { entries, modelOptionsByInstance };
}

export function resolveCaptainModelSelection(
  captainModel: CaptainModel | null | undefined,
  providers: ReadonlyArray<ServerProvider>,
  settings: UnifiedSettings,
  projectId: ProjectId | null,
): ModelSelection | null {
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const target = captainModel ?? DEFAULT_CAPTAIN_MODEL;
  const selectable = entries.filter((entry) => entry.enabled && entry.isAvailable);
  const pool = selectable.length > 0 ? selectable : entries;
  if (pool.length === 0) return null;

  const entry =
    (target.provider
      ? pool.find((candidate) => candidate.instanceId === target.provider)
      : undefined) ??
    pool.find((candidate) => {
      const resolved = resolveSelectableModel(candidate.driverKind, target.model, candidate.models);
      return resolved !== null && candidate.models.some((model) => model.slug === resolved);
    }) ??
    pool[0];

  if (!entry) {
    return resolveProjectDefaultProviderModelSelection(providers, settings, projectId);
  }

  const resolvedSlug =
    resolveSelectableModel(entry.driverKind, target.model, entry.models) ??
    (target.provider && entry.instanceId === target.provider ? target.model : null) ??
    entry.models.find((model) => model.slug === target.model)?.slug ??
    target.model;

  const descriptor = findReasoningDescriptor(entry, resolvedSlug);
  const effort = target.effort || pickEffortForEntryModel(entry, resolvedSlug, "low");
  const options: ProviderOptionSelection[] =
    descriptor && effort && descriptor.options.some((opt) => opt.id === effort)
      ? [{ id: descriptor.id, value: effort }]
      : [];

  return createModelSelection(entry.instanceId, resolvedSlug, options);
}

export function selectionToCaptainModel(
  selection: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  preferredEffort = "",
): CaptainModel {
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  const explicitEffort = extractEffortFromOptions(entry, selection.model, selection.options);
  const effort =
    explicitEffort ||
    pickEffortForEntryModel(entry, selection.model, preferredEffort || "low") ||
    preferredEffort;
  return {
    provider: selection.instanceId,
    model: selection.model,
    effort,
  };
}
