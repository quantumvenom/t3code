import { T, useGT } from "gt-react";
import type { ReactNode } from "react";
import { useOwnerWindow } from "../../lib/ownerWindow";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { EnvironmentId } from "@t3tools/contracts";
import { Button } from "../../components/ui/button";
import { presetScope, usePresetStore } from "./presetStore";
import { promptModifiersEnabled } from "../forkExtensions";
import { useForkExtensionGates } from "../serverGates";
import { useSidebarVisibility } from "../../components/ui/sidebar";

function WhenSidebarHidden({ children }: { children: ReactNode }) {
  return useSidebarVisibility() ? null : children;
}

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
  const view = useOwnerWindow();
  if (!promptModifiersEnabled || !selection || !(gates.failed || gates.promptModifiersEnabled))
    return null;
  const control = (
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
  return gates.failed || view !== window ? (
    control
  ) : (
    <WhenSidebarHidden>{control}</WhenSidebarHidden>
  );
}
