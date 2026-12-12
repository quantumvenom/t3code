import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { primaryServerKeybindingsAtom } from "../state/server";
import { shortcutLabelForCommand } from "../keybindings";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { openTraces } from "./traces-surface";
import { TracesIcon } from "./traces-surface/TracesIcon";
import { RunPresetsControl } from "./prompt-modifiers/RunPresetsControl";
import { useForkExtensionGates } from "./serverGates";

// Keep the control in place on drafts and pages without a thread.
export function ForkExtensionsFooter() {
  if (!tracesSurfaceEnabled && !promptModifiersEnabled) return null;
  return <EnabledFooter />;
}

function EnabledFooter() {
  const gt = useGT();
  const { shownTarget } = useShownThreadRouteTarget();
  const draftSession = useComposerDraftStore((state) =>
    shownTarget?.kind === "draft" ? state.getDraftSession(shownTarget.draftId) : null,
  );
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "traces.open");
  const label = shortcut ? gt`Traces (${{ shortcut }})` : gt`Traces`;
  const environmentId =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef.environmentId
      : (draftSession?.environmentId ?? primaryEnvironmentId);
  const threadRef =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef
      : draftSession
        ? scopeThreadRef(draftSession.environmentId, draftSession.threadId)
        : null;
  const target = shownTarget?.kind === "server" ? shownTarget.threadRef : shownTarget?.draftId;
  const gates = useForkExtensionGates(environmentId ?? null);
  return (
    <>
      {gates.tracesSurfaceEnabled && (
        <SidebarMenuItem className="shrink-0">
          <SharedTooltipTrigger
            label={threadRef ? label : gt`Open a thread to display traces.`}
            render={
              <SidebarMenuButton
                size="icon"
                aria-label={label}
                aria-disabled={!threadRef}
                onClick={() => {
                  if (threadRef) openTraces(threadRef);
                }}
              >
                <TracesIcon className="size-4" />
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      )}
      {promptModifiersEnabled && gates.promptModifiersEnabled && environmentId && target && (
        <RunPresetsControl environmentId={environmentId} target={target} />
      )}
    </>
  );
}
