import { T, useGT } from "gt-react";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { EnvironmentId } from "@t3tools/contracts";
import { Button } from "../../components/ui/button";
import { presetScope, usePresetStore } from "./presetStore";
import { promptModifiersEnabled } from "../forkExtensions";
import { useForkExtensionGates } from "../serverGates";
import { useSidebarVisibility } from "../../components/ui/sidebar";

export function PresetRecoveryControl({
  environmentId,
  target,
}: {
  environmentId: EnvironmentId | null;
  target: ComposerThreadTarget;
}) {
  const gt = useGT();
  const scope = environmentId ? presetScope(environmentId, target) : "";
  const selection = usePresetStore((state) => state.selections[scope]);
  const gates = useForkExtensionGates(environmentId);
  const sidebarVisible = useSidebarVisibility();
  if (
    !promptModifiersEnabled ||
    !selection ||
    !(gates.failed || (!sidebarVisible && gates.promptModifiersEnabled))
  )
    return null;
  return (
    <div className="absolute right-2 top-2 z-30">
      <Button
        size="xs"
        variant="secondary"
        aria-label={gt`Turn off run preset`}
        onClick={() => usePresetStore.getState().select(scope, null)}
      >
        <T>Turn off &amp; send normally</T>
      </Button>
    </div>
  );
}
