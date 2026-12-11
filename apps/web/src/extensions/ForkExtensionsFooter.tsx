import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { primaryServerKeybindingsAtom } from "../state/server";
import { shortcutLabelForCommand } from "../keybindings";
import {
  Dialog,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "../components/ui/dialog";
import { lazy, Suspense } from "react";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { TracesIcon } from "./traces-surface/TracesIcon";
import { RunPresetsControl } from "./prompt-modifiers/RunPresetsControl";
import { useForkExtensionGates } from "./serverGates";

const TraceSettings = lazy(() => import("./traces-surface/TraceSettings"));

// Keep the footer stable on drafts and utility pages. Explain missing context on click.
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
  const threadRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const target = shownTarget?.kind === "server" ? shownTarget.threadRef : shownTarget?.draftId;
  const gates = useForkExtensionGates(environmentId ?? null);
  return (
    <>
      {gates.tracesSurfaceEnabled && (
        <SidebarMenuItem className="shrink-0">
          <Dialog key={threadRef ? scopedThreadKey(threadRef) : "empty"}>
            <SharedTooltipTrigger
              label={label}
              render={
                <DialogTrigger
                  render={
                    <SidebarMenuButton size="icon" aria-label={label}>
                      <TracesIcon className="size-4" />
                    </SidebarMenuButton>
                  }
                />
              }
            />
            <DialogPopup bottomStickOnMobile={false}>
              <DialogHeader>
                <DialogTitle>
                  <T>Traces settings</T>
                </DialogTitle>
                <DialogDescription>
                  {threadRef ? (
                    <T>Choose what to show in the side panel for this thread.</T>
                  ) : (
                    <T>Open a thread to display traces.</T>
                  )}
                </DialogDescription>
              </DialogHeader>
              {threadRef && (
                <Suspense
                  fallback={
                    <p role="status" className="px-6 pb-6 text-sm text-muted-foreground">
                      <T>Loading traces…</T>
                    </p>
                  }
                >
                  <TraceSettings threadRef={threadRef} />
                </Suspense>
              )}
            </DialogPopup>
          </Dialog>
        </SidebarMenuItem>
      )}
      {promptModifiersEnabled && gates.promptModifiersEnabled && environmentId && target && (
        <RunPresetsControl environmentId={environmentId} target={target} />
      )}
    </>
  );
}
