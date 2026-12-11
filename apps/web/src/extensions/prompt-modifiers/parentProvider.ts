import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useLayoutEffect } from "react";
import { create } from "zustand";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import { promptModifiersEnabled } from "../forkExtensions";
import { presetScope } from "./presetStore";

type Parent = { readonly instanceId: ProviderInstanceId; readonly cwd?: string | null | undefined };
const useParents = create<{ byScope: Record<string, Parent> }>(() => ({ byScope: {} }));

export function useRecordPresetParent(
  environmentId: EnvironmentId,
  target: ComposerThreadTarget,
  instanceId: ProviderInstanceId,
  cwd?: string | null,
) {
  const scope = presetScope(environmentId, target);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relay the native composer's resolved provider to the external preset control before it can Apply.
  useLayoutEffect(() => {
    if (!promptModifiersEnabled) return;
    const parent = { instanceId, cwd };
    useParents.setState((state) => ({ byScope: { ...state.byScope, [scope]: parent } }));
    return () =>
      useParents.setState((state) => {
        if (state.byScope[scope] !== parent) return state;
        const byScope = { ...state.byScope };
        delete byScope[scope];
        return { byScope };
      });
  }, [scope, instanceId, cwd]);
}

export function usePresetParentProvider(
  environmentId: EnvironmentId,
  target: ComposerThreadTarget,
) {
  const scope = presetScope(environmentId, target);
  return useParents((state) => state.byScope[scope]?.instanceId);
}

export function usePresetWorkspace(environmentId: EnvironmentId, target: ComposerThreadTarget) {
  const scope = presetScope(environmentId, target);
  return useParents((state) => state.byScope[scope]?.cwd);
}
export function readPresetWorkspace(environmentId: EnvironmentId, target: ComposerThreadTarget) {
  return useParents.getState().byScope[presetScope(environmentId, target)]?.cwd;
}
