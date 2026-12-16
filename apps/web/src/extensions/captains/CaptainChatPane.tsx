import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_RUNTIME_MODE,
  ThreadId,
  type CaptainBoard,
  type CaptainConversation,
  type CaptainProfile,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";
import { ArrowUpIcon, FolderIcon } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { sortScopedProjectsForSidebar } from "../../components/Sidebar.logic";
import { BackgroundThreadContext } from "../../components/chat/backgroundThread";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../../components/chat/TraitsPicker";
import { Button } from "../../components/ui/button";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useProjects, useQuietThreadShell, useVisibleThreadShells } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { ModelDisplay } from "../modelDisplay";
import {
  buildCaptainModelCatalog,
  findReasoningDescriptor,
  pickEffortForEntryModel,
  resolveCaptainModelSelection,
} from "./captainModels";
import { Gateway, Picture } from "./Profiles";
import { useDraft, type BoardRequest } from "./useBoard";

const ChatView = lazy(() => import("../../components/ChatView"));

const chatThreadStoragePrefix = "t3-captains-chat-thread:";

export function readStoredCaptainThreadId(
  environmentId: EnvironmentId,
  profileId: string,
): ThreadId | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${chatThreadStoragePrefix}${environmentId}:${profileId}`);
    return raw && /^[a-zA-Z0-9:_-]{1,128}$/.test(raw) ? ThreadId.make(raw) : null;
  } catch {
    return null;
  }
}

export function writeStoredCaptainThreadId(
  environmentId: EnvironmentId,
  profileId: string,
  threadId: ThreadId | null,
): void {
  if (typeof localStorage === "undefined") return;
  try {
    const key = `${chatThreadStoragePrefix}${environmentId}:${profileId}`;
    if (threadId) localStorage.setItem(key, threadId);
    else localStorage.removeItem(key);
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export function CaptainChatPane({
  environmentId,
  profile,
  board,
  chat,
  failed,
  writing,
  activeThreadId,
  onBindThread,
  request,
  heroControls,
}: {
  environmentId: EnvironmentId;
  profile: CaptainProfile;
  board: CaptainBoard | null;
  chat: CaptainConversation | null;
  failed: boolean;
  writing: boolean;
  activeThreadId: ThreadId | null;
  onBindThread: (threadId: ThreadId | null) => Promise<void>;
  request: BoardRequest;
  heroControls: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const settings = useEnvironmentSettings(environmentId);
  const projects = useProjects();
  const visibleThreads = useVisibleThreadShells();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const localProjects = projects.filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const targetProject =
    sortScopedProjectsForSidebar(localProjects, visibleThreads, "updated_at")[0] ?? null;

  const activeThreadRef = activeThreadId ? scopeThreadRef(environmentId, activeThreadId) : null;
  const activeShell = useQuietThreadShell(activeThreadRef);

  const defaultSelection = resolveCaptainModelSelection(
    profile.defaultModel,
    providers,
    settings,
    targetProject?.id ?? null,
  );
  const defaultSig = JSON.stringify(profile.defaultModel);
  const [pickedState, setPickedState] = useState<{
    defaultSig: string;
    selection: ModelSelection;
  } | null>(null);
  const pickedSelection = pickedState?.defaultSig === defaultSig ? pickedState.selection : null;
  const setPickedSelection = (selection: ModelSelection) =>
    setPickedState({ defaultSig, selection });
  const selectedModel = pickedSelection ?? defaultSelection;
  const pinned = selectedModel
    ? new Map([[selectedModel.instanceId, selectedModel.model]])
    : undefined;
  const { entries, modelOptionsByInstance } = buildCaptainModelCatalog(
    providers,
    settings,
    targetProject?.id ?? null,
    pinned,
  );
  const selectedEntry = selectedModel
    ? entries.find((entry) => entry.instanceId === selectedModel.instanceId)
    : undefined;
  const hasTraits =
    !!selectedEntry &&
    !!selectedModel &&
    !!findReasoningDescriptor(selectedEntry, selectedModel.model);

  const { draft, change, confirm } = useDraft(environmentId, profile.id);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [savedInstruction, setSavedInstruction] = useState<string | null>(null);

  if (activeThreadRef && activeShell !== null) {
    const openFull = () =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(activeThreadRef),
      });
    const panel: SideChatParentPanel = {
      hostRef: activeThreadRef,
      openToolDiff: openFull,
      runShellCommand: openFull,
    };
    return (
      <div data-side-chat-pane className="flex min-h-0 min-w-0 flex-1 flex-col">
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <Suspense fallback={<div className="flex-1" aria-busy="true" />}>
              <ChatView
                key={activeThreadRef.threadId}
                environmentId={activeThreadRef.environmentId}
                threadId={activeThreadRef.threadId}
                routeKind="server"
                embedded={panel}
              />
            </Suspense>
          </ComposerHandleContext>
        </BackgroundThreadContext>
      </div>
    );
  }

  const value = draft?.text.trim() ?? "";
  const command = /^\/(agents|crew)(?:\.md)?(?:\s+|$)/i.exec(value);
  const file = command?.[1]?.toLowerCase() === "agents" ? "AGENTS.md" : "CREW.md";
  const instruction = chat?.instructions[file];
  const addition = command ? value.slice(command[0].length) : "";
  const instructionText = instruction?.text ? instruction.text + "\n\n" + addition : addition;
  const canSendInstruction =
    !!command && !!instruction && !!addition && instructionText.length <= 8000 && !writing;
  const canSendChat = !command && !!value && !!targetProject && !!selectedModel && !sending;
  const enabled = command ? canSendInstruction : canSendChat;

  async function send() {
    if (!enabled) return;
    if (command && instruction) {
      const ok = await request({
        action: "saveInstruction",
        profileId: profile.id,
        file,
        text: instructionText,
        version: instruction.version,
      });
      if (ok) {
        confirm();
        setSavedInstruction(file);
      }
      return;
    }
    if (!targetProject || !selectedModel) return;
    setSending(true);
    setSendError(null);
    const threadId = newThreadId();
    const messageId = newMessageId();
    const createdAt = new Date().toISOString();
    try {
      await onBindThread(threadId);
      const result = await startThreadTurn({
        environmentId,
        input: {
          threadId,
          message: {
            messageId,
            role: "user",
            text: value,
            attachments: [],
          },
          modelSelection: selectedModel,
          titleSeed: value.slice(0, 96),
          runtimeMode: settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode: DEFAULT_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: targetProject.id,
              title: profile.name,
              modelSelection: selectedModel,
              runtimeMode: settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE,
              interactionMode: DEFAULT_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
        },
      });
      if (result._tag === "Success") {
        confirm();
      } else {
        await onBindThread(null);
        setSendError(
          gt`Couldn’t start a chat with this Captain. Check your selected model and try again.`,
        );
      }
    } catch {
      await onBindThread(null);
      setSendError(
        gt`Couldn’t start a chat with this Captain. Check your selected model and try again.`,
      );
    } finally {
      setSending(false);
    }
  }

  const workspace = chat?.workspace;
  const subagentCount = profile.authorizedSubagents.length;
  const placeholder = gt`Message ${{ name: profile.name }}`;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-8">
        <div className="flex max-w-xl flex-col items-center gap-3 text-center">
          <Picture profile={profile} large />
          <div className="max-w-full space-y-1">
            <h1 className="text-xl font-semibold tracking-tight wrap-anywhere">{profile.name}</h1>
            {profile.alias && <p className="text-xs text-muted-foreground">@{profile.alias}</p>}
            {profile.description && (
              <p className="max-w-md text-sm wrap-anywhere text-muted-foreground">
                {profile.description}
              </p>
            )}
          </div>
          <div className="flex max-w-full flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex max-w-52 items-center gap-1 rounded-md bg-muted/60 px-2 py-1">
              <FolderIcon className="size-3.5 shrink-0" />
              <span className="truncate">
                {targetProject?.title ?? workspace?.split("/").slice(-2).join("/") ?? gt`Project`}
              </span>
            </span>
            <span className="inline-flex items-center rounded-md bg-muted/60 px-2 py-1">
              <ModelDisplay
                model={selectedModel?.model ?? profile.defaultModel.model}
                providerInstanceId={
                  selectedModel?.instanceId ?? (profile.defaultModel.provider || undefined)
                }
                options={selectedModel?.options}
                effort={selectedModel ? undefined : profile.defaultModel.effort || undefined}
                providers={providers}
              />
            </span>
            {subagentCount > 0 && (
              <span className="rounded-md bg-muted/60 px-2 py-1">
                {gt`${plural(
                  { count: subagentCount },
                  {
                    one: part`${{ count: subagentCount }} subagent`,
                    other: part`${{ count: subagentCount }} subagents`,
                  },
                )}`}
              </span>
            )}
            <Gateway board={board} failed={failed} />
          </div>
          {heroControls}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-2 pb-5">
        {savedInstruction && (
          <p className="pb-2 text-center text-xs text-success" role="status">
            {gt`Saved to ${{ file: savedInstruction }}`}
          </p>
        )}
        {sendError && (
          <p className="pb-2 text-center text-xs text-destructive" role="alert">
            {sendError}
          </p>
        )}
        {command && (
          <p className="pb-2 text-center text-xs text-muted-foreground" role="status">
            {instructionText.length > 8000
              ? gt`This file would exceed 8,000 characters.`
              : gt`Append these instructions to ${{ file }}`}
          </p>
        )}
        {!targetProject && (
          <p className="pb-2 text-center text-xs text-muted-foreground" role="status">
            {gt`Add a project in T3 Code to chat with this Captain.`}
          </p>
        )}
        <div className="rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring">
          <textarea
            rows={2}
            aria-label={placeholder}
            placeholder={placeholder}
            maxLength={6000}
            value={draft?.text ?? ""}
            disabled={sending || writing}
            className="field-sizing-content max-h-48 min-h-10 w-full resize-none px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
            onChange={(e) => {
              setSavedInstruction(null);
              setSendError(null);
              change(e.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {selectedModel && entries.length > 0 && (
                <>
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={selectedModel.instanceId}
                    model={selectedModel.model}
                    lockedProvider={null}
                    instanceEntries={entries}
                    modelOptionsByInstance={modelOptionsByInstance}
                    disabled={sending}
                    onInstanceModelChange={(instanceId, model) => {
                      const nextEntry = entries.find((entry) => entry.instanceId === instanceId);
                      const descriptor = findReasoningDescriptor(nextEntry, model);
                      const effort = pickEffortForEntryModel(
                        nextEntry,
                        model,
                        profile.defaultModel.effort || "low",
                      );
                      setPickedSelection(
                        createModelSelection(
                          instanceId,
                          model,
                          descriptor && effort ? [{ id: descriptor.id, value: effort }] : [],
                        ),
                      );
                    }}
                  />
                  {hasTraits && selectedEntry && (
                    <TraitsPicker
                      provider={selectedEntry.driverKind}
                      models={selectedEntry.models}
                      model={selectedModel.model}
                      modelOptions={selectedModel.options ?? []}
                      allowPromptInjectedEffort={false}
                      disabled={sending}
                      onModelOptionsChange={(options) => {
                        setPickedSelection(
                          createModelSelection(
                            selectedModel.instanceId,
                            selectedModel.model,
                            options,
                          ),
                        );
                      }}
                    />
                  )}
                </>
              )}
            </div>
            <Button
              size="icon-sm"
              disabled={!enabled}
              aria-label={command ? gt`Save instructions` : gt`Send message`}
              onClick={() => void send()}
            >
              <ArrowUpIcon />
            </Button>
          </div>
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          {gt`Chat directly without starting Crew assignments. Open Crew to launch a 3-stage handoff, or use /agents and /crew to update instructions.`}
        </p>
      </div>
    </div>
  );
}
