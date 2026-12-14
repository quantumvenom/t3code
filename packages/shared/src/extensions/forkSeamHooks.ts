export interface ForkSeamHook {
  readonly file: string;
  readonly before: string;
  readonly after: string;
  readonly count: number;
}

export const forkSeamHooks: Readonly<Record<string, ReadonlyArray<ForkSeamHook>>> = {
  "apps/web/src/components/Sidebar.tsx": [
    {
      file: "apps/web/src/components/Sidebar.tsx",
      before: 'import { SidebarContent, SidebarGroup, useSidebarMobile } from "./ui/sidebar";',
      after:
        'import { SidebarContent } from "../extensions/captains/SidebarContent";\nimport { SidebarGroup, useSidebarMobile } from "./ui/sidebar";',
      count: 1,
    },
  ],
  "apps/web/src/components/sidebar/SidebarChrome.tsx": [
    {
      file: "apps/web/src/components/sidebar/SidebarChrome.tsx",
      before:
        'import { SidebarProviderUsageRings } from "./SidebarProviderUsageRings";\nimport { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";',
      after:
        'import { SidebarProviderUsageRings } from "./SidebarProviderUsageRings";\nimport { ForkExtensionsFooter } from "../../extensions/ForkExtensionsFooter";\nimport { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";',
      count: 1,
    },
    {
      file: "apps/web/src/components/sidebar/SidebarChrome.tsx",
      before:
        "\nconst SidebarUtilityMenu = memo(function SidebarUtilityMenu() {\n  const navigate = useNavigate();",
      after:
        "\nconst SidebarUtilityMenu = memo(function SidebarUtilityMenu({ children }: { children: ReactNode }) {\n  const navigate = useNavigate();",
      count: 1,
    },
    {
      file: "apps/web/src/components/sidebar/SidebarChrome.tsx",
      before:
        '  return (\n    <SidebarMenu className="flex-row items-center">\n      {isOnUtilityPage ? (',
      after:
        '  return (\n    <SidebarMenu className="flex-row flex-wrap items-center">\n      {isOnUtilityPage ? (',
      count: 1,
    },
    {
      file: "apps/web/src/components/sidebar/SidebarChrome.tsx",
      before: "      )}\n      <SidebarThreadUndoNotice />",
      after: "      )}\n      {children}\n      <SidebarThreadUndoNotice />",
      count: 1,
    },
    {
      file: "apps/web/src/components/sidebar/SidebarChrome.tsx",
      before: "      </div>\n      <SidebarUtilityMenu />\n      <SidebarProviderUsageRings />",
      after:
        "      </div>\n      <SidebarUtilityMenu>\n        <ForkExtensionsFooter />\n      </SidebarUtilityMenu>\n      <SidebarProviderUsageRings />",
      count: 1,
    },
  ],
  "apps/web/src/rightPanelStore.ts": [
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        'import { m } from "./i18n/messages";\nimport { resolveStorage } from "./lib/storage";',
      after:
        'import { m } from "./i18n/messages";\nimport {\n  bindTracesPanelGates,\n  filterTracesPanel,\n  mergeTracesPanels,\n  migrateTracesSurface,\n  tracesAllowed,\n} from "./extensions/gateState";\nimport type { TracesSurfaceTab } from "./extensions/traces-surface";\nimport { resolveStorage } from "./lib/storage";',
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before: 'const RIGHT_PANEL_KINDS = [\n  "diff",',
      after: 'const RIGHT_PANEL_KINDS = [\n  "traces",\n  "diff",',
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        'export type RightPanelSurface =\n  | { id: `browser:${string}`; kind: "preview"; resourceId: string }',
      after:
        'export type RightPanelSurface =\n  | TracesSurfaceTab\n  | { id: `browser:${string}`; kind: "preview"; resourceId: string }',
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before: '  switch (kind) {\n    case "diff":',
      after:
        '  switch (kind) {\n    case "traces":\n      return { id: "traces", kind };\n    case "diff":',
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        '                    const kind = (surface as { kind?: string }).kind;\n                    if (kind === "thread" || kind === "side-chat") {',
      after:
        '                    const kind = (surface as { kind?: string }).kind;\n                    if (kind === "traces")\n                      return migrateTracesSurface(parseScopedThreadKey(threadKey)?.environmentId);\n                    if (kind === "thread" || kind === "side-chat") {',
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        '          userAction(state, scopedThreadKey(ref), (current) => {\n            if (kind === "preview") {',
      after:
        '          userAction(state, scopedThreadKey(ref), (current) => {\n            if (kind === "traces" && !tracesAllowed(ref.environmentId))\n              return filterTracesPanel(current, ref.environmentId);\n            if (kind === "preview") {',
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        "        set((state) =>\n          userAction(state, scopedThreadKey(ref), (current) => activated(current, surfaceId)),\n        ),",
      after:
        "        set((state) =>\n          userAction(state, scopedThreadKey(ref), (current) =>\n            activated(filterTracesPanel(current, ref.environmentId), surfaceId),\n          ),\n        ),",
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        "        set((state) =>\n          automaticUpdate(state, scopedThreadKey(ref), (current) => activated(current, surfaceId)),\n        ),",
      after:
        "        set((state) =>\n          automaticUpdate(state, scopedThreadKey(ref), (current) =>\n            activated(filterTracesPanel(current, ref.environmentId), surfaceId),\n          ),\n        ),",
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        "      migrate: migratePersistedRightPanelState,\n      onRehydrateStorage: () => (state) => {",
      after:
        "      migrate: migratePersistedRightPanelState,\n      merge: mergeTracesPanels,\n      onRehydrateStorage: () => (state) => {",
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before: "\nuseRightPanelStore.subscribe((next, previous) => {",
      after:
        "\nbindTracesPanelGates(useRightPanelStore);\nuseRightPanelStore.subscribe((next, previous) => {",
      count: 1,
    },
    {
      file: "apps/web/src/rightPanelStore.ts",
      before:
        "  if (!ref) return EMPTY_THREAD_STATE;\n  return byThreadKey[scopedThreadKey(ref)] ?? EMPTY_THREAD_STATE;\n}",
      after:
        "  if (!ref) return EMPTY_THREAD_STATE;\n  return filterTracesPanel(\n    byThreadKey[scopedThreadKey(ref)] ?? EMPTY_THREAD_STATE,\n    ref.environmentId,\n  );\n}",
      count: 1,
    },
  ],
  "apps/web/src/reopenClosedView.ts": [
    {
      file: "apps/web/src/reopenClosedView.ts",
      before: 'import type { EnvironmentId, ProjectId } from "@t3tools/contracts";',
      after:
        'import type { EnvironmentId, ProjectId } from "@t3tools/contracts";\nimport { tracesAllowed } from "./extensions/gateState";',
      count: 1,
    },
    {
      file: "apps/web/src/reopenClosedView.ts",
      before: "  const surface = view.surface;\n  if (",
      after:
        '  const surface = view.surface;\n  if (surface.kind === "traces" && !tracesAllowed(ref.environmentId)) return false;\n  if (',
      count: 1,
    },
  ],
  "apps/web/src/components/RightPanelTabs.tsx": [
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before:
        'import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";\nimport { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";',
      after:
        'import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";\nimport { tracesLauncherActions } from "~/extensions/traces-surface";\nimport { TracesIcon } from "~/extensions/traces-surface/TracesIcon";\nimport { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";',
      count: 1,
    },
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before: "  onAddTerminal: () => void;\n  onAddDiff: () => void;",
      after:
        "  onAddTerminal: () => void;\n  onAddTraces?: (() => void) | undefined;\n  onAddDiff: () => void;",
      count: 2,
    },
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before: "  const actions = [\n    {",
      after: "  const actions = [\n    ...tracesLauncherActions(props.onAddTraces),\n    {",
      count: 1,
    },
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before: '  switch (surface.kind) {\n    case "diff":',
      after:
        '  switch (surface.kind) {\n    case "traces":\n      return resolve(msg("Traces"));\n    case "diff":',
      count: 1,
    },
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before: '  switch (surface.kind) {\n    case "preview":',
      after:
        '  switch (surface.kind) {\n    case "traces":\n      return <TracesIcon className="size-3 shrink-0" />;\n    case "preview":',
      count: 1,
    },
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before: "  const addSurfaceActions = [\n    {",
      after:
        "  const addSurfaceActions = [\n    ...tracesLauncherActions(props.onAddTraces),\n    {",
      count: 1,
    },
    {
      file: "apps/web/src/components/RightPanelTabs.tsx",
      before:
        "            onAddTerminal={props.onAddTerminal}\n            onAddDiff={props.onAddDiff}",
      after:
        "            onAddTerminal={props.onAddTerminal}\n            onAddTraces={props.onAddTraces}\n            onAddDiff={props.onAddDiff}",
      count: 1,
    },
  ],
  "apps/web/src/components/ChatView.tsx": [
    {
      file: "apps/web/src/components/ChatView.tsx",
      before: 'import { m } from "../i18n/messages";',
      after:
        'import { openTraces } from "~/extensions/traces-surface";\nimport { PresetRecoveryControl } from "~/extensions/prompt-modifiers/PresetRecoveryControl";\nimport { useForkExtensionGates } from "~/extensions/serverGates";\nimport { m } from "../i18n/messages";',
      count: 1,
    },
    {
      file: "apps/web/src/components/ChatView.tsx",
      before: "\n  useChatShortcuts({",
      after:
        "\n  const forkExtensionGates = useForkExtensionGates(activeThreadRef?.environmentId ?? null);\n  useChatShortcuts({",
      count: 1,
    },
    {
      file: "apps/web/src/components/ChatView.tsx",
      before: "    commands: {\n      ...terminalShortcuts,",
      after:
        '    commands: {\n      ...(forkExtensionGates.tracesSurfaceEnabled && activeThreadRef\n        ? { "traces.open": () => openTraces(activeThreadRef) }\n        : {}),\n      ...terminalShortcuts,',
      count: 1,
    },
    {
      file: "apps/web/src/components/ChatView.tsx",
      before:
        '        <div className="relative flex min-h-0 min-w-0 flex-1">\n          <ThreadFindCanvas',
      after:
        '        <div className="relative flex min-h-0 min-w-0 flex-1">\n          <PresetRecoveryControl environmentId={environmentId} target={composerDraftTarget} />\n          <ThreadFindCanvas',
      count: 1,
    },
    {
      file: "apps/web/src/components/ChatView.tsx",
      before:
        "          onAddTerminal={addTerminalSurfaceStable}\n          onAddDiff={addDiffSurfaceStable}",
      after:
        "          onAddTerminal={addTerminalSurfaceStable}\n          onAddTraces={\n            forkExtensionGates.tracesSurfaceEnabled && activeThreadRef\n              ? () => openTraces(activeThreadRef)\n              : undefined\n          }\n          onAddDiff={addDiffSurfaceStable}",
      count: 1,
    },
  ],
  "apps/web/src/components/chat/RightPanelSurfaceContent.tsx": [
    {
      file: "apps/web/src/components/chat/RightPanelSurfaceContent.tsx",
      before:
        'const DiffPanel = lazy(() => import("../DiffPanel"));\nconst DevicePanel = lazy(() =>',
      after:
        'const DiffPanel = lazy(() => import("../DiffPanel"));\nconst TracesSurface = lazy(() => import("~/extensions/traces-surface/TracesSurface"));\nconst DevicePanel = lazy(() =>',
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/RightPanelSurfaceContent.tsx",
      before: '  switch (surface.kind) {\n    case "preview":',
      after:
        '  switch (surface.kind) {\n    case "traces":\n      return visible ? (\n        <Suspense fallback={null}>\n          <TracesSurface threadRef={threadRef} />\n        </Suspense>\n      ) : null;\n    case "preview":',
      count: 1,
    },
  ],
  "apps/web/src/components/chat/useComposerSend.ts": [
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before: 'import * as Equal from "effect/Equal";\nimport { msg } from "gt-react";',
      after:
        'import * as Equal from "effect/Equal";\nimport { withPresetContext } from "~/extensions/prompt-modifiers/presetContext";\nimport {\n  snapshotPreset,\n  snapshotPresetForSend,\n  presetSelectionFailure,\n  presetSendError,\n} from "~/extensions/prompt-modifiers/presetStore";\nimport { msg } from "gt-react";',
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before: "    },\n  ) => {",
      after:
        "    },\n    presetAtSend = snapshotPreset(environmentId, composerDraftTarget),\n  ) => {",
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before:
        "    const messageIdForSend = newMessageId();\n    const messageCreatedAt = new Date().toISOString();",
      after:
        "    const messageIdForSend = newMessageId();\n    sendInFlightRef.current = true;\n    const runPresetSnapshot = await snapshotPresetForSend(\n      environmentId,\n      composerDraftTarget,\n      messageTextForSend,\n      approvalFeedbackTarget !== undefined || (sendCtx?.shownPendingApprovalIds.length ?? 0) > 0,\n      ctxSelectedModelSelection.instanceId,\n      presetAtSend,\n    ).finally(() => {\n      sendInFlightRef.current = false;\n    });\n    if (runPresetSnapshot.error) {\n      setThreadError(threadIdForSend, presetSendError(runPresetSnapshot.error));\n      return;\n    }\n    const validatedPresetAtSend = runPresetSnapshot.bypassed\n      ? null\n      : snapshotPreset(environmentId, composerDraftTarget);\n    const messageCreatedAt = new Date().toISOString();",
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before: "      messageText: messageTextForSend,\n    })) {",
      after:
        "      messageText: messageTextForSend,\n      preset: runPresetSnapshot.preset,\n    })) {",
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before:
        "    const draftChangedDuringPreparation = () => {\n      if (isCurrentRouteThread() && composerRef.current?.hasPendingAttachments() === true)",
      after:
        "    const draftChangedDuringPreparation = () => {\n      if (presetSelectionFailure(environmentId, composerDraftTarget, validatedPresetAtSend))\n        return true;\n      if (isCurrentRouteThread() && composerRef.current?.hasPendingAttachments() === true)",
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before:
        '    let turnStartSucceeded = false;\n    if (failure === null && turnAttachmentsResult._tag === "Success") {',
      after:
        '    let turnStartSucceeded = false;\n    if (failure === null)\n      failure = presetSelectionFailure(environmentId, composerDraftTarget, validatedPresetAtSend);\n    if (failure === null && turnAttachmentsResult._tag === "Success") {',
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before:
        "              text: outgoingMessageText,\n              context: buildOutgoingMessageContext(\n                boundAttachmentIds(turnAttachmentsResult.value, composerAttachmentsSnapshot),\n              ),",
      after:
        "              text: outgoingMessageText,\n              context: withPresetContext(\n                buildOutgoingMessageContext(\n                  boundAttachmentIds(turnAttachmentsResult.value, composerAttachmentsSnapshot),\n                ),\n                runPresetSnapshot.preset,\n              ),",
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useComposerSend.ts",
      before:
        "  const onSendWithRouting = async (...args: Parameters<typeof onSend>) => {\n    args[0]?.preventDefault();",
      after:
        "  const onSendWithRouting = async (...args: Parameters<typeof onSend>) => {\n    args[5] = snapshotPreset(environmentId, composerDraftTarget);\n    args[0]?.preventDefault();",
      count: 1,
    },
  ],
  "apps/web/src/components/chat/ChatComposer.tsx": [
    {
      file: "apps/web/src/components/chat/ChatComposer.tsx",
      before: 'import { copySnapshot } from "./copySnapshot";',
      after:
        'import { useRecordPresetParent } from "~/extensions/prompt-modifiers/parentProvider";\nimport { copySnapshot } from "./copySnapshot";',
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/ChatComposer.tsx",
      before: "  });\n  const noProviderAvailable =",
      after:
        "  });\n  useRecordPresetParent(environmentId, composerDraftTarget, selectedInstanceId, gitCwd);\n  const noProviderAvailable =",
      count: 1,
    },
  ],
  "apps/web/src/components/chat/useQueuedRunEdit.ts": [
    {
      file: "apps/web/src/components/chat/useQueuedRunEdit.ts",
      before:
        'import { collectComposerPromptInlineTokens } from "../../composer-editor-mentions";\nimport { buildMessageContext, isResponseContextRecord } from "../../lib/composerContextRecords";',
      after:
        'import { collectComposerPromptInlineTokens } from "../../composer-editor-mentions";\nimport { queuedPresetMetadata } from "~/extensions/prompt-modifiers/presetContext";\nimport { buildMessageContext, isResponseContextRecord } from "../../lib/composerContextRecords";',
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/useQueuedRunEdit.ts",
      before: "          context: {\n            version: 1,",
      after:
        "          context: {\n            ...queuedPresetMetadata(editing.context),\n            version: 1,",
      count: 1,
    },
  ],
  "apps/web/src/components/chat/chatViewSend.ts": [
    {
      file: "apps/web/src/components/chat/chatViewSend.ts",
      before: "import {",
      after:
        'import type { RunPreset } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";\nimport { presetMultipleModelError } from "~/extensions/prompt-modifiers/presetContext";\nimport {',
      count: 1,
    },
    {
      file: "apps/web/src/components/chat/chatViewSend.ts",
      before:
        "  readonly messageText: string;\n}): Array<MultipleModelTarget | { readonly error: string }> {\n  const { messageText } = input;\n  return input.selections.map((selection) => {",
      after:
        "  readonly messageText: string;\n  readonly preset?: RunPreset | null | undefined;\n}): Array<MultipleModelTarget | { readonly error: string }> {\n  const { messageText } = input;\n  const presetError = presetMultipleModelError(input.preset, input.selections.length);\n  if (presetError) return [{ error: presetError }];\n  return input.selections.map((selection) => {",
      count: 1,
    },
  ],
  "apps/web/src/components/settings/KeybindingsSettings.logic.ts": [
    {
      file: "apps/web/src/components/settings/KeybindingsSettings.logic.ts",
      before:
        '    sendShortcut === "mod-enter-multiline" ? [false, true] : [sendShortcut === "mod-enter"];\n  const previewLabels = keybindings.map(() => new Set<string>());',
      after:
        '    sendShortcut === "mod-enter-multiline" ? [false, true] : [sendShortcut === "mod-enter"];\n  keybindings = tracesKeybindings(keybindings);\n  const previewLabels = keybindings.map(() => new Set<string>());',
      count: 1,
    },
    {
      file: "apps/web/src/components/settings/KeybindingsSettings.logic.ts",
      before: "  }\n  return [...commands].toSorted((left, right) =>",
      after:
        '  }\n  if (!tracesSurfaceEnabled) commands.delete("traces.open");\n  return [...commands].toSorted((left, right) =>',
      count: 1,
    },
    {
      file: "apps/web/src/components/settings/KeybindingsSettings.logic.ts",
      before:
        '  "rightPanel.new": msg("Right Panel: New"),\n  "threadPanel.toggle": msg("Thread Panel: Toggle"),',
      after:
        '  "rightPanel.new": msg("Right Panel: New"),\n  "traces.open": msg("Traces: Open"),\n  "threadPanel.toggle": msg("Thread Panel: Toggle"),',
      count: 1,
    },
    {
      file: "apps/web/src/components/settings/KeybindingsSettings.logic.ts",
      before: "}",
      after:
        '}\nimport { tracesSurfaceEnabled } from "../../extensions/forkExtensions";\nimport { tracesKeybindings } from "../../extensions/traces-surface/keybindings";',
      count: 1,
    },
  ],
  "apps/web/vite.config.ts": [
    {
      file: "apps/web/vite.config.ts",
      before: 'import { DEV_PROXIED_PATH_PREFIXES } from "@t3tools/shared/devProxy";',
      after:
        'import { DEV_PROXIED_PATH_PREFIXES } from "@t3tools/shared/devProxy";\nimport { forkExtensionDefines } from "@t3tools/shared/extensions/forkExtensions";',
      count: 1,
    },
    {
      file: "apps/web/vite.config.ts",
      before:
        '    define: {\n      "import.meta.env.VITE_WS_URL": JSON.stringify(configuredWsUrl ?? ""),',
      after:
        '    define: {\n      ...forkExtensionDefines(process.env),\n      "import.meta.env.VITE_WS_URL": JSON.stringify(configuredWsUrl ?? ""),',
      count: 1,
    },
  ],
  "apps/server/src/server.ts": [
    {
      file: "apps/server/src/server.ts",
      before:
        'import * as OrchestrationHttp from "./orchestration-v2/http.ts";\nimport * as ProjectHttp from "./project/http.ts";',
      after:
        'import * as OrchestrationHttp from "./orchestration-v2/http.ts";\nimport * as ForkTracesHttp from "./extensions/traces-surface/http.ts";\nimport * as ProjectHttp from "./project/http.ts";',
      count: 1,
    },
    {
      file: "apps/server/src/server.ts",
      before:
        "      Layer.provide(OrchestrationHttp.layer),\n      Layer.provide(PullRequestHttp.layer),",
      after:
        "      Layer.provide(OrchestrationHttp.layer),\n      Layer.provide(ForkTracesHttp.layer),\n      Layer.provide(PullRequestHttp.layer),",
      count: 1,
    },
  ],
  "apps/server/src/orchestration-v2/Orchestrator.ts": [
    {
      file: "apps/server/src/orchestration-v2/Orchestrator.ts",
      before:
        'import * as KeyedLock from "@t3tools/shared/KeyedLock";\nimport { threadToolOverridesEqual } from "@t3tools/shared/agentTools";',
      after:
        'import * as KeyedLock from "@t3tools/shared/KeyedLock";\nimport { makePresetAcceptance } from "../extensions/prompt-modifiers/acceptPreset.ts";\nimport { threadToolOverridesEqual } from "@t3tools/shared/agentTools";',
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/Orchestrator.ts",
      before:
        "  const providerAdapters = yield* ProviderAdapterRegistryV2;\n  const continuationRequests = yield* ProviderContinuationRequests.ProviderContinuationRequests;",
      after:
        "  const providerAdapters = yield* ProviderAdapterRegistryV2;\n  const acceptRunPreset = yield* makePresetAcceptance;\n  const continuationRequests = yield* ProviderContinuationRequests.ProviderContinuationRequests;",
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/Orchestrator.ts",
      before: "    );\n    if (command.steerFollowUpOfRunId !== undefined) {",
      after:
        "    );\n    command = yield* acceptRunPreset(\n      command,\n      (command.modelSelection ?? projection.thread.modelSelection).instanceId,\n      projection.thread,\n    ).pipe(mapDispatchError(command));\n    if (command.steerFollowUpOfRunId !== undefined) {",
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/Orchestrator.ts",
      before: "    }\n    const editedAttachments =",
      after:
        "    }\n    const acceptedQueuedPreset = yield* acceptRunPreset(\n      {\n        threadId: command.threadId,\n        text: command.text,\n        context: command.context ?? queuedMessage.context,\n        createdBy: queuedMessage.createdBy,\n      },\n      modelSelection.instanceId,\n      projection.thread,\n    ).pipe(mapDispatchError(command));\n    command = { ...command, context: acceptedQueuedPreset.context };\n    const editedAttachments =",
      count: 1,
    },
  ],
  "apps/server/src/orchestration-v2/EventSink.ts": [
    {
      file: "apps/server/src/orchestration-v2/EventSink.ts",
      before:
        'import * as ThreadViewers from "./ThreadViewers.ts";\nimport * as Context from "effect/Context";',
      after:
        'import * as ThreadViewers from "./ThreadViewers.ts";\nimport { cutoffPresetEvents } from "../extensions/prompt-modifiers/livePreset.ts";\nimport * as Context from "effect/Context";',
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/EventSink.ts",
      before:
        "            commandId: input.commandId,\n            events: normalized,\n          });",
      after:
        "            commandId: input.commandId,\n            events: cutoffPresetEvents(normalized),\n          });",
      count: 1,
    },
  ],
  "apps/server/src/orchestration-v2/ProviderTurnStartService.ts": [
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.ts",
      before: 'import * as Cause from "effect/Cause";\nimport * as Context from "effect/Context";',
      after:
        'import * as Cause from "effect/Cause";\nimport { presetInlineContextLength } from "../extensions/prompt-modifiers/livePreset.ts";\nimport { makePresetCompilation } from "../extensions/prompt-modifiers/acceptPreset.ts";\nimport * as Context from "effect/Context";',
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.ts",
      before:
        "    const eventSink = yield* EventSink.EventSinkV2;\n    const turnAnalytics = yield* ProviderUsageAnalytics.ProviderTurnAnalytics;",
      after:
        "    const eventSink = yield* EventSink.EventSinkV2;\n    const compileRunPreset = yield* makePresetCompilation;\n    const turnAnalytics = yield* ProviderUsageAnalytics.ProviderTurnAnalytics;",
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.ts",
      before:
        '            turnInput.resume && prompted && userText === "" ? RESUME_PROMPT : userText;\n          const text = slashCommand ? userText : withInlineContext(context, requestText);\n          const operation =',
      after:
        '            turnInput.resume && prompted && userText === "" ? RESUME_PROMPT : userText;\n          const text =\n            compact || slashCommand\n              ? userText\n              : yield* compileRunPreset(\n                  providerMessage,\n                  run.providerInstanceId,\n                  withInlineContext(context, requestText),\n                );\n          const operation =',
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.ts",
      before:
        "                    ? {}\n                    : { inlineContextLength: text.length - userText.length }),\n                });",
      after:
        "                    ? {}\n                    : {\n                        inlineContextLength: presetInlineContextLength(\n                          withInlineContext(context, requestText),\n                          requestText,\n                        ),\n                      }),\n                });",
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.ts",
      before:
        "      );\n      const deliverySession = carriesPendingContext\n        ? makeDeliverySession(session, startWithHandoffs)\n        : session;\n      return runExecution.startRootRun({",
      after:
        "      );\n      const deliverySession =\n        carriesPendingContext || providerMessage.context?.forkRunPreset !== undefined\n          ? makeDeliverySession(session, startWithHandoffs)\n          : session;\n      return runExecution.startRootRun({",
      count: 1,
    },
  ],
  "apps/server/src/orchestration-v2/ProviderTurnStartService.test.ts": [
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.test.ts",
      before: 'import * as NodeCrypto from "@effect/platform-node/NodeCrypto";',
      after:
        'import { worktreeFixturePaths } from "../extensions/prompt-modifiers/worktreeFixturePaths.testkit.ts";\nimport * as NodeCrypto from "@effect/platform-node/NodeCrypto";',
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnStartService.test.ts",
      before: "  Layer.mergeAll(\n    Path.layer,\n    NodeCrypto.layer,",
      after: "  Layer.mergeAll(\n    worktreeFixturePaths(worktreesDir),\n    NodeCrypto.layer,",
      count: 1,
    },
  ],
  "apps/server/src/orchestration-v2/ProviderTurnControlService.ts": [
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnControlService.ts",
      before:
        'import type * as DateTime from "effect/DateTime";\nimport * as Context from "effect/Context";',
      after:
        'import type * as DateTime from "effect/DateTime";\nimport { makePresetCompilation } from "../extensions/prompt-modifiers/acceptPreset.ts";\nimport * as Context from "effect/Context";',
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnControlService.ts",
      before:
        "    const eventSink = yield* EventSink.EventSinkV2;\n    const projections = yield* ProjectionStore.ProjectionStoreV2;",
      after:
        "    const eventSink = yield* EventSink.EventSinkV2;\n    const compileRunPreset = yield* makePresetCompilation;\n    const projections = yield* ProjectionStore.ProjectionStoreV2;",
      count: 1,
    },
    {
      file: "apps/server/src/orchestration-v2/ProviderTurnControlService.ts",
      before:
        "                messageId: message.id,\n                text: withMessageSenderNote(\n                  message,\n                  projectComposerContextForProvider({\n                    text: message.text,\n                    records: message.context?.records ?? [],\n                  }),\n                ),",
      after:
        '                messageId: message.id,\n                text: yield* compileRunPreset(\n                  message,\n                  loaded.providerThread.providerInstanceId,\n                  withMessageSenderNote(\n                    message,\n                    projectComposerContextForProvider({\n                      text: message.text,\n                      records: message.context?.records ?? [],\n                    }),\n                  ),\n                ).pipe(\n                  Effect.mapError(\n                    (cause) =>\n                      new ProviderTurnControlError({\n                        threadId: input.threadId,\n                        operation: "steer",\n                        providerTurnId: input.providerTurnId,\n                        cause,\n                      }),\n                  ),\n                ),',
      count: 1,
    },
  ],
  "apps/server/src/mcp/OrchestratorMcpService.ts": [
    {
      file: "apps/server/src/mcp/OrchestratorMcpService.ts",
      before: "import {",
      after:
        'import { presetDelegateDefaults } from "../extensions/prompt-modifiers/delegateDefaults.ts";\nimport {',
      count: 1,
    },
    {
      file: "apps/server/src/mcp/OrchestratorMcpService.ts",
      before:
        "      const providers = yield* loadProviders;\n      const key = yield* requestKey(input.clientRequestId);",
      after:
        '      const providers = yield* loadProviders;\n      input = yield* presetDelegateDefaults(\n        input,\n        parentRun.providerInstanceId,\n        providers,\n        () =>\n          threadManagement\n            .getThreadRecords(parent.thread.id, ["messages"], {\n              messageIds: [parentRun.userMessageId],\n            })\n            .pipe(\n              Effect.map(\n                (records) =>\n                  records.messages?.find((message) => message.id === parentRun.userMessageId)\n                    ?.context,\n              ),\n              Effect.mapError(threadManagementFailure),\n            ),\n        parent.thread.id,\n      );\n      const key = yield* requestKey(input.clientRequestId);',
      count: 1,
    },
  ],
  "apps/web/src/components/settings/KeybindingsSettings.tsx": [
    {
      file: "apps/web/src/components/settings/KeybindingsSettings.tsx",
      before:
        'import { useEnvironmentScope } from "../../state/session";\nimport { useEnvironmentsWithScope, readEnvironmentScope } from "../../state/session";',
      after:
        'import { useEnvironmentScope } from "../../state/session";\nimport { useForkExtensionGates } from "../../extensions/serverGates";\nimport {\n  tracesKeybindings,\n  tracesCommandOptions,\n} from "../../extensions/traces-surface/keybindings";\nimport { useEnvironmentsWithScope, readEnvironmentScope } from "../../state/session";',
      count: 1,
    },
    {
      file: "apps/web/src/components/settings/KeybindingsSettings.tsx",
      before:
        "  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);\n  const serverKeybindings = useSettingsScope().environment?.serverConfig?.keybindings;\n  const merged = mergeWithDefaultKeybindings(serverKeybindings ?? []);\n  const m = useMessages();\n  return {\n    commandOptions: buildKeybindingCommandOptions(merged, m),\n    allRows: buildKeybindingRows(merged, navigator.platform, sendShortcut, m),",
      after:
        "  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);\n  const environment = useSettingsScope().environment;\n  const gates = useForkExtensionGates(environment?.environmentId ?? null);\n  const merged = tracesKeybindings(\n    mergeWithDefaultKeybindings(environment?.serverConfig?.keybindings ?? []),\n    gates.tracesSurfaceEnabled,\n  );\n  const m = useMessages();\n  return {\n    commandOptions: tracesCommandOptions(\n      buildKeybindingCommandOptions(merged, m),\n      gates.tracesSurfaceEnabled,\n    ),\n    allRows: buildKeybindingRows(merged, navigator.platform, sendShortcut, m),",
      count: 1,
    },
  ],
  "packages/contracts/src/composerContext.ts": [
    {
      file: "packages/contracts/src/composerContext.ts",
      before: 'import * as Schema from "effect/Schema";',
      after:
        'import * as Schema from "effect/Schema";\nimport { ForkRunPreset } from "./extensions/prompt-modifiers/contracts.ts";',
      count: 1,
    },
    {
      file: "packages/contracts/src/composerContext.ts",
      before:
        "export const OrchestrationMessageContext = Schema.Struct({\n  version: Schema.Literal(1),",
      after:
        "export const OrchestrationMessageContext = Schema.Struct({\n  forkRunPreset: Schema.optional(ForkRunPreset),\n  version: Schema.Literal(1),",
      count: 1,
    },
  ],
  "packages/contracts/src/environmentHttp.ts": [
    {
      file: "packages/contracts/src/environmentHttp.ts",
      before:
        'import * as Context from "effect/Context";\nimport type * as DateTime from "effect/DateTime";',
      after:
        'import * as Context from "effect/Context";\nimport { tracesHttpApi } from "./extensions/traces-surface/contracts.ts";\nimport type * as DateTime from "effect/DateTime";',
      count: 1,
    },
    {
      file: "packages/contracts/src/environmentHttp.ts",
      before:
        'export class EnvironmentHttpApi extends HttpApi.make("environment")\n  .add(EnvironmentMetadataHttpApi)',
      after:
        'export class EnvironmentHttpApi extends HttpApi.make("environment")\n  .add(tracesHttpApi.middleware(EnvironmentAuthenticatedAuth))\n  .add(EnvironmentMetadataHttpApi)',
      count: 1,
    },
  ],
  "packages/contracts/src/index.ts": [
    {
      file: "packages/contracts/src/index.ts",
      before: 'export * from "./readAloud.ts";',
      after:
        'export * from "./readAloud.ts";\nexport * from "./extensions/traces-surface/contracts.ts";',
      count: 1,
    },
  ],
  "packages/contracts/src/keybindings.ts": [
    {
      file: "packages/contracts/src/keybindings.ts",
      before: 'export const STATIC_KEYBINDING_COMMANDS = [\n  "workspace.focusNext",',
      after:
        'export const STATIC_KEYBINDING_COMMANDS = [\n  "traces.open",\n  "workspace.focusNext",',
      count: 1,
    },
  ],
  "packages/shared/src/keybindings.ts": [
    {
      file: "packages/shared/src/keybindings.ts",
      before:
        'export const DEFAULT_KEYBINDINGS: ReadonlyArray<KeybindingRule> = [\n  { key: "mod+b", command: "sidebar.toggle" },',
      after:
        'export const DEFAULT_KEYBINDINGS: ReadonlyArray<KeybindingRule> = [\n  { key: "mod+shift+y", command: "traces.open", when: "!terminalFocus" },\n  { key: "mod+b", command: "sidebar.toggle" },',
      count: 1,
    },
  ],
};
