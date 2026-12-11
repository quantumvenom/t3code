export const forkSeamHooks: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>> = {
  "apps/web/src/components/sidebar/SidebarChrome.tsx": [
    ["", 'import { ForkExtensionsFooter } from "../../extensions/ForkExtensionsFooter";'],
    [
      "function SidebarUtilityMenu()",
      "function SidebarUtilityMenu({ children }: { children: ReactNode })",
    ],
    ['className="flex-row items-center"', 'className="flex-row flex-wrap items-center"'],
    ["<SidebarThreadUndoNotice />", "{children}<SidebarThreadUndoNotice />"],
    ["<SidebarUtilityMenu />", "<SidebarUtilityMenu><ForkExtensionsFooter /></SidebarUtilityMenu>"],
  ],
  "apps/web/src/rightPanelStore.ts": [
    ["", 'import { tracesSurfaceEnabled } from "./extensions/forkExtensions";'],
    ["", 'import type { TracesSurfaceTab } from "./extensions/traces-surface";'],
    ["const RIGHT_PANEL_KINDS = [", 'const RIGHT_PANEL_KINDS = ["traces",'],
    ["export type RightPanelSurface =", "export type RightPanelSurface = | TracesSurfaceTab"],
    ["", 'case "traces": return { id: "traces", kind };'],
    [
      "",
      'if (kind === "traces") return tracesSurfaceEnabled ? [{ id: "traces", kind: "traces" }] : [];',
    ],
  ],
  "apps/web/src/components/RightPanelTabs.tsx": [
    ["", 'import { tracesLauncherActions } from "~/extensions/traces-surface";'],
    ["", 'import { TracesIcon } from "~/extensions/traces-surface/TracesIcon";'],
    ["", "onAddTraces?: (() => void) | undefined;"],
    ["", "...tracesLauncherActions(props.onAddTraces),"],
    ["", 'case "traces": return resolve(msg("Traces"));'],
    ["", 'case "traces": return <TracesIcon className="size-3 shrink-0" />;'],
    ["", "onAddTraces={props.onAddTraces}"],
  ],
  "apps/web/src/components/ChatView.tsx": [
    ["", 'import { openTraces } from "~/extensions/traces-surface";'],
    ["", 'import { useForkExtensionGates } from "~/extensions/serverGates";'],
    [
      "",
      "const forkExtensionGates = useForkExtensionGates(activeThreadRef?.environmentId ?? null);",
    ],
    [
      "",
      '...(forkExtensionGates.tracesSurfaceEnabled && isServerThread && activeThreadRef ? { "traces.open": () => openTraces(activeThreadRef) } : {}),',
    ],
    [
      "",
      "onAddTraces={forkExtensionGates.tracesSurfaceEnabled && isServerThread ? () => openTraces(activeThreadRef) : undefined}",
    ],
  ],
  "apps/web/src/components/chat/RightPanelSurfaceContent.tsx": [
    ["", 'import { tracesSurfaceEnabled } from "~/extensions/forkExtensions";'],
    ["", 'const TracesSurface = lazy(() => import("~/extensions/traces-surface/TracesSurface"));'],
    [
      "",
      'case "traces": return tracesSurfaceEnabled && visible ? <Suspense fallback={null}><TracesSurface threadRef={threadRef} /></Suspense> : null;',
    ],
    [
      "",
      'case "traces": return tracesSurfaceEnabled && visible ? (<Suspense fallback={null}><TracesSurface threadRef={threadRef} /></Suspense>) : null;',
    ],
  ],
  "apps/web/src/components/chat/useComposerSend.ts": [
    ["", 'import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";'],
    [
      "",
      'import { snapshotPresetForSend, presetSendError } from "~/extensions/prompt-modifiers/presetStore";',
    ],
    [
      "",
      "sendInFlightRef.current = true; const runPresetSnapshot = await snapshotPresetForSend(environmentId, composerDraftTarget, messageTextForSend).finally(() => { sendInFlightRef.current = false; }); if (runPresetSnapshot.error) { setThreadError(threadIdForSend, presetSendError(runPresetSnapshot.error)); return; }",
    ],
    [
      "text: messageTextForSend || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT",
      'text: applyPreset(runPresetSnapshot.preset, { kind: "provider", text: messageTextForSend || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT }).text',
    ],
    ["", "preset: runPresetSnapshot.preset,"],
  ],
  "apps/web/src/components/chat/chatViewSend.ts": [
    ["", 'import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";'],
    [
      "",
      'import type { RunPreset } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";',
    ],
    ["", "readonly preset?: RunPreset | null | undefined;"],
    [
      "text: messageText || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT",
      'text: applyPreset(input.preset, { kind: "provider", text: messageText || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT }).text',
    ],
  ],
  "apps/web/src/components/settings/KeybindingsSettings.logic.ts": [
    ["", '"traces.open": msg("Traces: Open"),'],
  ],
  "apps/web/vite.config.ts": [
    ["", 'import { forkExtensionDefines } from "@t3tools/shared/extensions/forkExtensions";'],
    ["", "...forkExtensionDefines(process.env),"],
  ],
  "apps/server/src/server.ts": [
    ["", 'import * as ForkTracesHttp from "./extensions/traces-surface/http.ts";'],
    ["", "Layer.provide(ForkTracesHttp.layer),"],
  ],
  "packages/contracts/src/environmentHttp.ts": [
    ["", 'import { tracesHttpApi } from "./extensions/traces-surface/contracts.ts";'],
    ["", ".add(tracesHttpApi.middleware(EnvironmentAuthenticatedAuth))"],
  ],
  "packages/contracts/src/index.ts": [
    ["", 'export * from "./extensions/traces-surface/contracts.ts";'],
  ],
  "packages/contracts/src/keybindings.ts": [["", '"traces.open",']],
  "packages/shared/src/keybindings.ts": [
    ["", '{ key: "mod+shift+y", command: "traces.open", when: "!terminalFocus" },'],
  ],
};
