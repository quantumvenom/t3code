import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { shortcutLabelForCommand } from "../keybindings";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { openTraces } from "./traces-surface";
import { TracesIcon } from "./traces-surface/TracesIcon";
import { RunPresetsControl } from "./prompt-modifiers/RunPresetsControl";
import { useForkExtensionGates } from "./serverGates";
import { presetScope, usePresetStore } from "./prompt-modifiers/presetStore";

export function ForkExtensionsFooter() {
  if (!tracesSurfaceEnabled && !promptModifiersEnabled) return null;
  return <EnabledFooter />;
}

function EnabledFooter() {
  const gt = useGT();
  const { shownTarget } = useShownThreadRouteTarget();
  const draft = useComposerDraftStore((state) =>
    shownTarget?.kind === "draft" ? state.getDraftThread(shownTarget.draftId) : null,
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "traces.open");
  const label = shortcut ? gt`Traces (${{ shortcut }})` : gt`Traces`;
  const environmentId =
    shownTarget?.kind === "server" ? shownTarget.threadRef.environmentId : draft?.environmentId;
  const target = shownTarget?.kind === "server" ? shownTarget.threadRef : shownTarget?.draftId;
  const gates = useForkExtensionGates(environmentId ?? null);
  const selection = usePresetStore((state) =>
    environmentId && target ? state.selections[presetScope(environmentId, target)] : undefined,
  );
  return (
    <>
      {gates.tracesSurfaceEnabled && shownTarget?.kind === "server" && (
        <SidebarMenuItem className="shrink-0">
          <SharedTooltipTrigger
            label={label}
            render={
              <SidebarMenuButton
                size="icon"
                aria-label={label}
                onClick={() => openTraces(shownTarget.threadRef)}
              >
                <TracesIcon className="size-4" />
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      )}
      {promptModifiersEnabled &&
        (gates.promptModifiersEnabled || selection) &&
        environmentId &&
        target && <RunPresetsControl environmentId={environmentId} target={target} />}
    </>
  );
}
