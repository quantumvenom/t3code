import { useAtomValue } from "@effect/atom-react";
import type { CaptainConversation, CaptainProfile, EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ClipboardListIcon,
  CircleIcon,
  CirclePauseIcon,
  CircleDotIcon,
  FileCheck2Icon,
  FolderIcon,
  LayoutDashboardIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  Settings2Icon,
  ShipWheelIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Button } from "../../components/ui/button";
import {
  SidebarInset,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebarVisibility,
} from "../../components/ui/sidebar";
import { Textarea } from "../../components/ui/textarea";
import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import { CaptainSettings } from "./CaptainSettings";
import { DeckNotice, DeckPanel, stripDeckBlocks } from "./Deck";
import { Gateway, Picture, useLabels, useProfiles } from "./Profiles";
import { creatingCaptainAtom } from "./SidebarContent";
import { useBoard, useDraft, type BoardRequest } from "./useBoard";
type Entry = CaptainConversation["entries"][number];
const icons = {
  procurement: ClipboardListIcon,
  accounting: ReceiptTextIcon,
  maintenance: WrenchIcon,
  review: FileCheck2Icon,
  operations: ShipWheelIcon,
};
function Status({ value }: { value: string }) {
  const gt = useGT();
  const statuses: Record<string, string> = {
    triage: gt`Needs attention`,
    scheduled: gt`Scheduled`,
    ready: gt`Queued`,
    todo: gt`Waiting`,
    running: gt`Running`,
    blocked: gt`Needs input`,
    review: gt`In review`,
    done: gt`Completed`,
    archived: gt`Cancelled`,
  };
  const Icon =
    value === "done"
      ? CheckCircle2Icon
      : value === "blocked"
        ? CirclePauseIcon
        : value === "running"
          ? CircleDotIcon
          : CircleIcon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-xs",
        value === "done"
          ? "text-success"
          : value === "blocked"
            ? "text-warning"
            : value === "running"
              ? "text-info"
              : "text-muted-foreground",
      )}
    >
      <Icon className="size-3.5" />
      {statuses[value] ?? value}
    </span>
  );
}

function StepBody({
  message,
  deckTitle,
  onOpenDeck,
}: {
  message: string;
  deckTitle?: string | undefined;
  onOpenDeck: () => void;
}) {
  const parsed = stripDeckBlocks(message);
  return (
    <>
      {parsed.text && (
        <p className="px-4 pt-1 pb-4 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
          {parsed.text}
        </p>
      )}
      {parsed.hasDeck && <DeckNotice title={deckTitle} onOpen={onOpenDeck} />}
    </>
  );
}

function Exchange({
  environmentId,
  entry,
  profile,
  request,
  writing,
  online,
  automation,
  deckTitle,
  onOpenDeck,
}: {
  environmentId: EnvironmentId;
  entry: Entry;
  profile: CaptainProfile;
  request: BoardRequest;
  writing: boolean;
  online: boolean;
  automation: string | undefined;
  deckTitle?: string | undefined;
  onOpenDeck: () => void;
}) {
  const gt = useGT();
  const labels = useLabels();
  const { draft, change, confirm } = useDraft(environmentId, entry.id);
  const answer = draft?.text ?? "";
  const closed = entry.status === "done" || entry.status === "archived";
  async function cancel() {
    if (await requestConfirmDialog(gt`Cancel assignment?`, { variant: "destructive" }))
      await request({ action: "cancel", id: entry.id, profileId: profile.id });
  }
  async function reply() {
    if (
      await request({ action: "reply", brief: answer.trim(), id: entry.id, profileId: profile.id })
    )
      confirm();
  }
  return (
    <article id={"handoff-" + entry.id} className="space-y-5 py-4">
      <div className="space-y-1 text-end">
        <span className="text-xs text-muted-foreground">
          {automation} {new Date(entry.created * 1000).toLocaleString()}
        </span>
        <p className="ms-auto w-fit max-w-[88%] rounded-2xl rounded-ee-md bg-muted px-4 py-2.5 text-start text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
          {entry.brief}
        </p>
      </div>
      <div className="flex items-start gap-3">
        <Picture profile={profile} />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex min-h-7 items-center justify-between gap-3">
            <span className="truncate text-sm font-medium">{profile.name}</span>
            {!closed && (
              <Button
                size="sm"
                variant="ghost"
                disabled={writing}
                onClick={() => void cancel()}
              >{gt`Cancel assignment`}</Button>
            )}
          </div>
          <div className="divide-y rounded-xl border bg-card/60">
            {entry.steps.map((step) => {
              const Icon = icons[step.role];
              return (
                <details
                  key={step.role}
                  open={!!step.message && (step.role === "operations" || step.status === "blocked")}
                  className="group/step"
                >
                  <summary
                    className={cn(
                      "flex list-none items-center gap-2 px-3 py-2 text-sm",
                      step.message ? "cursor-pointer hover:bg-muted/40" : "pointer-events-none",
                    )}
                    tabIndex={step.message ? 0 : -1}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="me-auto truncate">{labels[step.role]}</span>
                    <Status value={step.status} />
                    <ChevronRightIcon
                      className={cn(
                        "size-3.5 shrink-0 text-muted-foreground group-open/step:rotate-90",
                        !step.message && "invisible",
                      )}
                    />
                  </summary>
                  {step.message && (
                    <StepBody
                      message={step.message}
                      deckTitle={deckTitle}
                      onOpenDeck={onOpenDeck}
                    />
                  )}
                </details>
              );
            })}
          </div>
          {entry.replies.map((replyText) => (
            <p
              key={replyText.id}
              className="ms-auto w-fit rounded-xl bg-muted px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere"
            >
              {replyText.body}
            </p>
          ))}
          {entry.status === "blocked" && (
            <div className="space-y-2">
              <Textarea
                rows={2}
                maxLength={6000}
                value={answer}
                aria-label={gt`Reply`}
                disabled={writing}
                placeholder={gt`Supply the missing information to resume…`}
                onChange={(e) => change(e.currentTarget.value)}
              />
              <Button
                size="sm"
                disabled={!answer.trim() || writing || !online}
                onClick={() => void reply()}
              >{gt`Reply and resume`}</Button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function Composer({
  environmentId,
  profile,
  chat,
  online,
  writing,
  request,
}: {
  environmentId: EnvironmentId;
  profile: CaptainProfile;
  chat: CaptainConversation | null;
  online: boolean;
  writing: boolean;
  request: BoardRequest;
}) {
  const gt = useGT();
  const { draft, change, confirm } = useDraft(environmentId, profile.id);
  const [saved, setSaved] = useState<string | null>(null);
  const value = draft?.text.trim() ?? "";
  const command = /^\/(agents|crew)(?:\.md)?(?:\s+|$)/i.exec(value);
  const file = command?.[1]?.toLowerCase() === "agents" ? "AGENTS.md" : "CREW.md";
  const instruction = chat?.instructions[file];
  const addition = command ? value.slice(command[0].length) : "";
  const text = instruction?.text ? instruction.text + "\n\n" + addition : addition;
  const enabled =
    !!chat && !writing && (command ? !!addition && text.length <= 8000 : online && !!value);
  async function send() {
    if (!enabled || !draft) return;
    const ok =
      command && instruction
        ? await request({
            action: "saveInstruction",
            profileId: profile.id,
            file,
            text,
            version: instruction.version,
          })
        : await request({
            action: "start",
            id: draft.requestId(),
            brief: value,
            profileId: profile.id,
            role: profile.role,
            revision: profile.revision,
          });
    if (ok) {
      confirm();
      if (command) setSaved(file);
    }
  }
  const placeholder = gt`Message ${{ name: profile.name }}`;
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-2 pb-5">
      {saved && (
        <p
          className="pb-2 text-center text-xs text-success"
          role="status"
        >{gt`Saved to ${{ file: saved }}`}</p>
      )}
      {command && (
        <p className="pb-2 text-center text-xs text-muted-foreground" role="status">
          {text.length > 8000
            ? gt`This file would exceed 8,000 characters.`
            : gt`Append these instructions to ${{ file }}`}
        </p>
      )}
      <div className="flex items-end gap-2 rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring">
        <textarea
          rows={1}
          aria-label={placeholder}
          placeholder={placeholder}
          maxLength={6000}
          value={draft?.text ?? ""}
          disabled={writing}
          className="field-sizing-content max-h-48 min-h-8 min-w-0 flex-1 resize-none px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground"
          onChange={(e) => {
            setSaved(null);
            change(e.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <Button
          size="icon-sm"
          disabled={!enabled}
          aria-label={command ? gt`Save instructions` : gt`Send message`}
          onClick={() => void send()}
        >
          <ArrowUpIcon />
        </Button>
      </div>
      <p className="mt-2 text-center text-xs text-muted-foreground">{gt`Use /agents or /crew followed by instructions to update the Markdown files.`}</p>
    </div>
  );
}

export default function Captains({
  environmentId,
  profileId,
}: {
  environmentId: EnvironmentId;
  profileId: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const sidebarVisible = useSidebarVisibility();
  const covered = useMobileSidebarSheetMounted();
  const creating = useAtomValue(creatingCaptainAtom(environmentId));
  const [settings, setSettings] = useState(false);
  const { board, failed, writing, request, refresh, before } = useBoard(
    environmentId,
    !covered,
    !settings && !creating,
    profileId,
  );
  const profiles = useProfiles(board, environmentId);
  const profile = profiles.find((p) => p.id === profileId);
  const chat = board?.conversation ?? null;
  const entries = chat?.entries ?? [];
  const deck = chat?.deck ?? null;
  const [railState, setRailState] = useState<{
    profileId: string;
    version: string | null;
    rail: "closed" | "crew" | "deck";
    extended: boolean;
  }>({ profileId, version: null, rail: "closed", extended: false });
  const activeVersion = deck?.version ?? null;
  const matchesState = railState.profileId === profileId && railState.version === activeVersion;
  const rail: "closed" | "crew" | "deck" = matchesState
    ? railState.rail
    : deck && deck.attention !== "collapsed"
      ? "deck"
      : "closed";
  const deckExtended = matchesState ? railState.extended : deck?.attention === "extended";
  const crew = rail === "crew";
  const deckOpen = rail === "deck";
  function setRail(nextRail: "closed" | "crew" | "deck", nextExtended = deckExtended) {
    setRailState({ profileId, version: activeVersion, rail: nextRail, extended: nextExtended });
  }
  const onDeckShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "d"
    ) {
      event.preventDefault();
      setRail(
        deckOpen ? "closed" : "deck",
        deckOpen ? deckExtended : deck?.attention === "extended",
      );
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bind the local Alt+D Deck toggle shortcut to window while Captains is mounted.
  useEffect(() => {
    window.addEventListener("keydown", onDeckShortcut);
    return () => window.removeEventListener("keydown", onDeckShortcut);
  }, []);
  const viewport = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const previous = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the reader's position while earlier messages are inspected.
  useLayoutEffect(() => {
    const node = viewport.current;
    const lastId = entries.at(-1)?.id;
    if (node && (pinned.current || previous.current !== lastId))
      node.scrollTop = before ? 0 : node.scrollHeight;
    previous.current = lastId;
  }, [before, entries]);
  function controls(top: boolean) {
    return (
      <div className={cn("flex items-center gap-1.5", !top && "flex-row-reverse")}>
        <Button
          variant={top ? "ghost" : "outline"}
          size="sm"
          aria-pressed={deckOpen}
          title={gt`Deck (Alt+D)`}
          onClick={() =>
            setRail(
              deckOpen ? "closed" : "deck",
              deckOpen ? deckExtended : deck?.attention === "extended",
            )
          }
        >
          <LayoutDashboardIcon />
          {gt`Deck`}
        </Button>
        <Button
          variant={top ? "ghost" : "outline"}
          size="sm"
          aria-pressed={crew}
          onClick={() => setRail(crew ? "closed" : "crew")}
        >
          <UsersIcon />
          {gt`Crew`}
        </Button>
        <Button
          variant={top ? "ghost" : "outline"}
          size="sm"
          disabled={!chat || writing}
          onClick={() => setSettings(true)}
        >
          <Settings2Icon />
          {gt`Settings`}
        </Button>
      </div>
    );
  }
  const workspace = chat?.workspace;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        {!sidebarVisible && <SidebarTrigger />}
        {profile && (
          <div className="flex min-w-0 items-center gap-2">
            <Picture profile={profile} />
            <span className="truncate text-sm font-medium">{profile.name}</span>
          </div>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Refresh`}
            disabled={writing}
            onClick={() => void refresh(before)}
          >
            <RefreshCwIcon />
          </Button>
          {controls(true)}
        </div>
      </WorkspacePageHeader>
      {failed && !settings && (
        <p
          role="alert"
          className="bg-warning/10 px-5 py-2 text-sm"
        >{gt`Couldn’t reach Captains. Check the Ubuntu bridge and your permissions, then refresh to confirm the latest state.`}</p>
      )}
      {board && !board.online && (
        <p className="border-b px-5 py-2 text-sm">{gt`Start the Hermes gateway in Ubuntu to resume work.`}</p>
      )}
      {!profile ? (
        <div className="m-auto text-sm text-muted-foreground">
          {board ? gt`Captain unavailable` : gt`Opening Captains…`}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              ref={viewport}
              onScroll={(e) => {
                const node = e.currentTarget;
                pinned.current = node.scrollHeight - node.clientHeight - node.scrollTop < 60;
              }}
              className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
            >
              <div className="mx-auto max-w-3xl px-5 pb-5">
                <div className="flex flex-col items-center gap-3 pt-8 pb-7 text-center">
                  <Picture profile={profile} large />
                  <div className="max-w-full space-y-1">
                    <h1 className="text-xl font-semibold tracking-tight wrap-anywhere">
                      {profile.name}
                    </h1>
                    {profile.alias && (
                      <p className="text-xs text-muted-foreground">@{profile.alias}</p>
                    )}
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
                        {workspace?.split("/").slice(-2).join("/") ?? gt`Project`}
                      </span>
                    </span>
                    <span className="rounded-md bg-muted/60 px-2 py-1">{gt`Hermes WSL`}</span>
                    <Gateway board={board} failed={failed} />
                  </div>
                  {controls(false)}
                </div>
                {chat?.older && (
                  <div className="text-center">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={writing}
                      onClick={() => void refresh(entries[0]?.id)}
                    >{gt`Older messages`}</Button>
                  </div>
                )}
                {entries.map((entry) => (
                  <Exchange
                    key={entry.id}
                    environmentId={environmentId}
                    profile={profile}
                    entry={entry}
                    automation={chat?.automations.find((a) => a.id === entry.thread)?.name}
                    deckTitle={deck?.title}
                    onOpenDeck={() => setRail("deck", deck?.attention === "extended")}
                    request={request}
                    writing={writing}
                    online={!!board?.online}
                  />
                ))}
              </div>
            </div>
            {before && (
              <div className="text-center">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={writing}
                  onClick={() => void refresh()}
                >{gt`Latest messages`}</Button>
              </div>
            )}
            <Composer
              environmentId={environmentId}
              profile={profile}
              chat={chat}
              writing={writing}
              online={!!board?.online}
              request={request}
            />
          </div>
          {crew && (
            <aside
              aria-label={gt`Crew`}
              className="max-h-[32%] shrink-0 overflow-y-auto border-b bg-muted/20 p-3 md:max-h-none md:w-64 md:border-s md:border-b-0"
            >
              <div className="mb-3 flex items-center justify-between px-1">
                <h2 className="text-sm font-medium">{gt`Crew`}</h2>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Close`}
                  onClick={() => setRail("closed")}
                >
                  <XIcon />
                </Button>
              </div>
              {!entries.length && (
                <p className="text-xs text-muted-foreground">{gt`Assignments and their handoffs will appear here.`}</p>
              )}
              {entries.toReversed().map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="flex w-full flex-col gap-2 rounded-lg p-2.5 text-start hover:bg-accent/60"
                  onClick={() => {
                    document
                      .getElementById("handoff-" + entry.id)
                      ?.scrollIntoView({ block: "nearest" });
                  }}
                >
                  <span className="line-clamp-2 text-sm wrap-anywhere">{entry.brief}</span>
                  <Status value={entry.status} />
                  <span className="flex w-full gap-1">
                    {entry.steps.map((step) => (
                      <span
                        key={step.role}
                        className={cn(
                          "h-1 flex-1 rounded-full",
                          step.status === "done"
                            ? "bg-success"
                            : step.status === "running"
                              ? "bg-info"
                              : step.status === "blocked"
                                ? "bg-warning"
                                : "bg-border",
                        )}
                      />
                    ))}
                  </span>
                </button>
              ))}
            </aside>
          )}
          {deckOpen && (
            <DeckPanel
              profileId={profile.id}
              deck={deck}
              extended={deckExtended}
              writing={writing}
              request={request}
              onToggleExtended={() => setRail("deck", !deckExtended)}
              onClose={() => setRail("closed")}
            />
          )}
        </div>
      )}
      {settings && profile && board && chat && (
        <CaptainSettings
          environmentId={environmentId}
          initial={profile}
          board={board}
          request={request}
          writing={writing}
          onClose={() => setSettings(false)}
          onRemoved={() => void navigate({ to: "/", replace: true })}
        />
      )}
    </SidebarInset>
  );
}
