import type {
  CaptainBoard,
  CaptainConversation,
  CaptainHermesMessage,
  CaptainHermesToolCall,
  CaptainProfile,
  EnvironmentId,
} from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArrowUpIcon,
  BookOpenIcon,
  BotIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  SquareIcon,
  WrenchIcon,
} from "lucide-react";
import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { DeckNotice, stripDeckBlocks } from "./Deck";
import { Gateway, Picture } from "./Profiles";
import { useDraft, type BoardRequest } from "./useBoard";

const ChatMarkdown = lazy(() => import("../../components/ChatMarkdown"));

function AssistantMessageBody({
  text,
  workspace,
  environmentId,
  deckTitle,
  onOpenDeck,
  isStreaming = false,
  streamingId,
}: {
  text: string;
  workspace?: string | undefined;
  environmentId: EnvironmentId;
  deckTitle?: string | undefined;
  onOpenDeck: () => void;
  isStreaming?: boolean;
  streamingId?: string | undefined;
}) {
  const parsed = stripDeckBlocks(text);
  return (
    <div className="min-w-0 flex-1 space-y-2">
      {parsed.text && (
        <Suspense
          fallback={
            <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
              {parsed.text}
            </p>
          }
        >
          <ChatMarkdown
            text={parsed.text}
            cwd={workspace}
            environmentId={environmentId}
            isStreaming={isStreaming}
            streamingId={streamingId}
          />
        </Suspense>
      )}
      {parsed.hasDeck && <DeckNotice title={deckTitle} onOpen={onOpenDeck} />}
    </div>
  );
}

function ToolCallList({ tools }: { tools: readonly CaptainHermesToolCall[] }) {
  const gt = useGT();
  if (!tools.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {tools.map((tool) => (
        <span
          key={tool.id}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-2xs",
            tool.status === "error"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : tool.status === "done"
                ? "border-border bg-muted/50 text-muted-foreground"
                : "border-info/40 bg-info/10 text-info",
          )}
        >
          {tool.status === "done" ? (
            <CheckCircle2Icon className="size-3 shrink-0 text-success" />
          ) : tool.status === "error" ? (
            <AlertCircleIcon className="size-3 shrink-0" />
          ) : (
            <CircleDotIcon className="size-3 shrink-0" />
          )}
          <WrenchIcon className="size-2.5 shrink-0 opacity-70" />
          <span className="max-w-48 truncate">{tool.name}</span>
          {tool.durationMs !== undefined ? (
            <span className="opacity-70">{(tool.durationMs / 1000).toFixed(1)}s</span>
          ) : tool.status === "running" ? (
            <span className="opacity-70">{gt`running`}</span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

export function CaptainChatPane({
  environmentId,
  profile,
  board,
  chat,
  failed,
  writing,
  request,
  onOpenDeck,
  heroControls,
}: {
  environmentId: EnvironmentId;
  profile: CaptainProfile;
  board: CaptainBoard | null;
  chat: CaptainConversation | null;
  failed: boolean;
  writing: boolean;
  request: BoardRequest;
  onOpenDeck: () => void;
  heroControls: ReactNode;
}) {
  const gt = useGT();
  const { draft, change, confirm } = useDraft(environmentId, profile.id);
  const [savedInstruction, setSavedInstruction] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const messages: readonly CaptainHermesMessage[] = chat?.hermesMessages ?? [];
  const activeTurn = chat?.activeTurn ?? null;
  const isRunning = activeTurn?.status === "running";
  const deckTitle = chat?.deck?.title;
  const workspace = chat?.workspace;

  const viewportRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastSignal = `${messages.length}:${activeTurn?.turnId ?? ""}:${activeTurn?.text.length ?? 0}:${activeTurn?.tools.length ?? 0}`;

  const prevSignalRef = useRef("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep chat scrolled to the newest message while pinned near bottom.
  useLayoutEffect(() => {
    if (prevSignalRef.current === lastSignal) return;
    prevSignalRef.current = lastSignal;
    const node = viewportRef.current;
    if (node && pinnedRef.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [lastSignal]);

  const value = draft?.text.trim() ?? "";
  const command = /^\/(agents|crew)(?:\.md)?(?:\s+|$)/i.exec(value);
  const file = command?.[1]?.toLowerCase() === "agents" ? "AGENTS.md" : "CREW.md";
  const instruction = chat?.instructions[file];
  const addition = command ? value.slice(command[0].length) : "";
  const instructionText = instruction?.text ? instruction.text + "\n\n" + addition : addition;
  const canSendInstruction =
    !!command && !!instruction && !!addition && instructionText.length <= 8000 && !writing;
  const hasHermesBot = !!profile.hermesProfile;
  const canSendChat = !command && !!value && hasHermesBot && !isRunning && !writing;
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
    setSendError(null);
    const ok = await request({
      action: "sendChat",
      profileId: profile.id,
      message: value,
    });
    if (ok) {
      confirm();
    } else {
      setSendError(gt`Couldn’t reach this Hermes bot. Check WSL and try again.`);
    }
  }

  async function stop() {
    await request({ action: "stopChat", profileId: profile.id });
  }

  const showConversation = messages.length > 0 || !!activeTurn;
  const lastPersisted = messages.at(-1);
  const showOptimisticUser =
    !!activeTurn &&
    !(
      lastPersisted?.role === "user" &&
      lastPersisted.content.trim() === activeTurn.userMessage.trim()
    );
  const placeholder = gt`Message ${{ name: profile.name }}`;
  const skillCount = profile.skills.length;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!showConversation ? (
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
              {profile.hermesProfile && (
                <span className="inline-flex max-w-52 items-center gap-1 rounded-md bg-muted/60 px-2 py-1 font-mono">
                  <BotIcon className="size-3.5 shrink-0" />
                  <span className="truncate">{profile.hermesProfile}</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-2 py-1">
                <BookOpenIcon className="size-3.5 shrink-0" />
                {gt`${plural(
                  { count: skillCount },
                  {
                    one: part`${{ count: skillCount }} skill`,
                    other: part`${{ count: skillCount }} skills`,
                  },
                )}`}
              </span>
              <Gateway board={board} failed={failed} />
            </div>
            {heroControls}
          </div>
        </div>
      ) : (
        <div
          ref={viewportRef}
          onScroll={(event) => {
            const node = event.currentTarget;
            pinnedRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 64;
          }}
          className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6"
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            {messages.map((msg) =>
              msg.role === "user" ? (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl bg-muted px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                    {msg.content}
                  </div>
                </div>
              ) : (
                <div key={msg.id} className="flex items-start gap-3">
                  <Picture profile={profile} size="sm" />
                  <AssistantMessageBody
                    text={msg.content}
                    workspace={workspace}
                    environmentId={environmentId}
                    deckTitle={deckTitle}
                    onOpenDeck={onOpenDeck}
                  />
                </div>
              ),
            )}

            {activeTurn && (
              <>
                {showOptimisticUser && (
                  <div className="flex justify-end">
                    <div className="max-w-[82%] rounded-2xl bg-muted px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                      {activeTurn.userMessage}
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-3">
                  <Picture profile={profile} size="sm" />
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <ToolCallList tools={activeTurn.tools} />
                    {activeTurn.text ? (
                      <AssistantMessageBody
                        text={activeTurn.text}
                        workspace={workspace}
                        environmentId={environmentId}
                        deckTitle={deckTitle}
                        onOpenDeck={onOpenDeck}
                        isStreaming={isRunning}
                        streamingId={activeTurn.turnId}
                      />
                    ) : isRunning ? (
                      <p className="text-sm text-muted-foreground" role="status">
                        {gt`Thinking…`}
                      </p>
                    ) : null}
                    {activeTurn.status === "error" && activeTurn.error && (
                      <p
                        role="alert"
                        className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                      >
                        {activeTurn.error}
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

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
        {!hasHermesBot && (
          <p className="pb-2 text-center text-xs text-muted-foreground" role="status">
            {gt`Link a Hermes bot profile in Settings to chat directly.`}
          </p>
        )}
        <div className="rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring">
          <textarea
            rows={2}
            aria-label={placeholder}
            placeholder={placeholder}
            maxLength={6000}
            value={draft?.text ?? ""}
            disabled={writing}
            className="field-sizing-content max-h-48 min-h-10 w-full resize-none px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
            onChange={(e) => {
              setSavedInstruction(null);
              setSendError(null);
              change(e.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!isRunning) void send();
              }
            }}
          />
          <div className="flex items-center justify-between gap-2 pt-1.5">
            <span className="truncate ps-2 text-2xs text-muted-foreground">
              {profile.hermesProfile
                ? gt`Hermes bot · ${{ profile: profile.hermesProfile }}`
                : gt`No Hermes bot linked`}
            </span>
            {isRunning ? (
              <Button
                size="icon-sm"
                variant="destructive-outline"
                aria-label={gt`Stop`}
                onClick={() => void stop()}
              >
                <SquareIcon className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                size="icon-sm"
                disabled={!enabled}
                aria-label={command ? gt`Save instructions` : gt`Send message`}
                onClick={() => void send()}
              >
                <ArrowUpIcon />
              </Button>
            )}
          </div>
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          {gt`Chat directly with this Hermes bot. Use /agents or /crew to update instructions.`}
        </p>
      </div>
    </div>
  );
}
