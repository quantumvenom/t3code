import { msg } from "gt-react";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { m } from "../../i18n/messages";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  PROCUREMENT_ORCHESTRATOR,
  parsePreset,
  validatePresetCapabilities,
  type RunPreset,
} from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import {
  composerTargetKey,
  useComposerDraftStore,
  type ComposerThreadTarget,
} from "../../composerDraftStore";
import { resolveStorage } from "../../lib/storage";
import { promptModifiersEnabled } from "../forkExtensions";
import { readForkExtensionGates } from "../serverGates";
import { readPresetWorkspace } from "./parentProvider";
import { serverEnvironment } from "../../state/server";
import { appAtomRegistry } from "../../rpc/atomRegistry";

export const presetScope = (environmentId: string, target: ComposerThreadTarget) => {
  const draft =
    typeof target === "string" ? useComposerDraftStore.getState().getDraftThread(target) : null;
  const key = draft
    ? composerTargetKey({ environmentId: draft.environmentId, threadId: draft.threadId })
    : composerTargetKey(target);
  return JSON.stringify([environmentId, key]);
};
interface PresetState {
  readonly definitions: Record<string, ReadonlyArray<RunPreset>>;
  readonly selections: Record<string, { id: string; revision: number }>;
  readonly save: (environmentId: string, preset: RunPreset) => void;
  readonly select: (scope: string, preset: RunPreset | null) => void;
}

export const usePresetStore = create<PresetState>()(
  persist(
    (set) => ({
      definitions: {},
      selections: {},
      save: (environmentId, preset) =>
        set((state) => ({
          definitions: {
            ...state.definitions,
            [environmentId]: [
              ...(state.definitions[environmentId] ?? []).filter((item) => item.id !== preset.id),
              preset,
            ],
          },
        })),
      select: (scope, preset) =>
        set((state) => {
          const selections = { ...state.selections };
          if (preset === null) delete selections[scope];
          else selections[scope] = { id: preset.id, revision: preset.revision };
          return { selections };
        }),
    }),
    {
      name: "t3code:extensions:run-presets:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window === "undefined" ? undefined : window.localStorage),
      ),
      merge: (persisted, current) => {
        const saved = persisted as Partial<PresetState> | null;
        const definitions = Object.fromEntries(
          Object.entries(saved?.definitions ?? {}).map(([id, presets]) => [
            id,
            Array.isArray(presets)
              ? presets.map(parsePreset).filter((preset): preset is RunPreset => preset !== null)
              : [],
          ]),
        );
        const selections = Object.fromEntries(
          Object.entries(saved?.selections ?? {}).filter(
            ([, selection]) =>
              selection &&
              typeof selection.id === "string" &&
              Number.isSafeInteger(selection.revision),
          ),
        );
        return { ...current, definitions, selections };
      },
    },
  ),
);

export function clearEnvironmentPresets(environmentId: string) {
  const state = usePresetStore.getState();
  for (const scope of Object.keys(state.selections))
    if (scope.startsWith(`[${JSON.stringify(environmentId)},`)) state.select(scope, null);
}

export const presetsForEnvironment = (
  environmentId: string,
  definitions: PresetState["definitions"],
) => {
  const presets = definitions[environmentId] ?? [];
  return [
    presets.find((preset) => preset.id === PROCUREMENT_ORCHESTRATOR.id) ?? PROCUREMENT_ORCHESTRATOR,
    ...presets.filter((preset) => preset.id !== PROCUREMENT_ORCHESTRATOR.id),
  ];
};

export function snapshotPreset(
  environmentId: EnvironmentId,
  target: ComposerThreadTarget,
): { preset: RunPreset | null; error?: undefined } | { error: "stale"; preset?: undefined } {
  if (!promptModifiersEnabled) return { preset: null };
  const state = usePresetStore.getState();
  const selection = state.selections[presetScope(environmentId, target)];
  if (!selection) return { preset: null };
  const preset = presetsForEnvironment(environmentId, state.definitions).find(
    (entry) => entry.id === selection.id,
  );
  return preset?.revision === selection.revision ? { preset } : { error: "stale" };
}

function presetSelectionChanged(
  environmentId: EnvironmentId,
  target: ComposerThreadTarget,
  pinned: ReturnType<typeof snapshotPreset>,
) {
  const current = snapshotPreset(environmentId, target);
  return !!(
    pinned.error ||
    current.error ||
    current.preset?.id !== pinned.preset?.id ||
    current.preset?.revision !== pinned.preset?.revision
  );
}

export function presetSelectionFailure(
  environmentId: EnvironmentId,
  target: ComposerThreadTarget,
  pinned: ReturnType<typeof snapshotPreset> | null,
): Extract<AtomCommandResult<never, unknown>, { _tag: "Failure" }> | null {
  if (pinned === null) return null;
  return presetSelectionChanged(environmentId, target, pinned)
    ? AsyncResult.failure(Cause.die(new Error(presetSendError("stale"))))
    : null;
}

type PresetSendError = "stale" | "unavailable" | "draft_changed" | "capabilities";
type PresetSendSnapshot =
  | { preset: RunPreset | null; bypassed?: boolean | undefined; error?: undefined }
  | { error: PresetSendError; preset?: undefined; bypassed?: undefined };
export function presetSendError(error: PresetSendError) {
  if (error === "capabilities")
    return m(
      msg("Run preset roles are unavailable. Review the preset or turn it off before sending."),
    );
  return error === "unavailable"
    ? m(
        msg(
          "Could not verify the run preset with this environment. Reconnect or turn it off before sending.",
        ),
      )
    : error === "draft_changed"
      ? m(msg("Draft changed while preparing this message. Review it and send again."))
      : m(msg("Run preset changed. Review and apply it again, or turn it off before sending."));
}
export async function snapshotPresetForSend(
  environmentId: EnvironmentId,
  target: ComposerThreadTarget,
  text: string,
  nativeControl = false,
  parentInstanceId?: string,
  pinned = snapshotPreset(environmentId, target),
): Promise<PresetSendSnapshot> {
  if (nativeControl || text.trimStart().startsWith("/")) return { preset: null, bypassed: true };
  const snapshot = pinned;
  if (snapshot.preset === null)
    return presetSelectionChanged(environmentId, target, snapshot) ? { error: "stale" } : snapshot;
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  const gates = await readForkExtensionGates(environmentId);
  if (useComposerDraftStore.getState().getComposerDraft(target) !== draft)
    return { error: "draft_changed" as const };
  if (gates._tag !== "Success") return { error: "unavailable" as const };
  if (!gates.value.promptModifiersEnabled) {
    clearEnvironmentPresets(environmentId);
    return { preset: null };
  }
  const current = snapshotPreset(environmentId, target);
  if (
    snapshot.error ||
    current.error ||
    current.preset?.id !== snapshot.preset?.id ||
    current.preset?.revision !== snapshot.preset?.revision
  )
    return { error: "stale" };
  if (!snapshot.preset) return snapshot;

  const providers = appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const validated = validatePresetCapabilities(
    snapshot.preset,
    providers,
    parentInstanceId,
    readPresetWorkspace(environmentId, target),
  );
  return validated ? { preset: validated } : { error: "capabilities" };
}
