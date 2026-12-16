import { useAtomValue } from "@effect/atom-react";
import {
  ThreadId,
  type CaptainConversation,
  type CaptainProfile,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  CheckCircle2Icon,
  ChevronRightIcon,
  ClipboardListIcon,
  CircleDotIcon,
  CircleIcon,
  CirclePauseIcon,
  FileCheck2Icon,
  LayoutDashboardIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  Settings2Icon,
  ShipWheelIcon,
  SquarePenIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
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
import {
  CaptainChatPane,
  readStoredCaptainThreadId,
  writeStoredCaptainThreadId,
} from "./CaptainChatPane";
import { CaptainSettings } from "./CaptainSettings";
import { DeckNotice, DeckPanel, stripDeckBlocks } from "./Deck";
import { Picture, useLabels, useProfiles } from "./Profiles";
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
        <p className="px-3 pt-1 pb-3 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
          {parsed.text}
        </p>
      )}
      {parsed.hasDeck && <DeckNotice title={deckTitle} onOpen={onOpenDeck} />}
    </>
  );
}

function CrewAssignmentCard({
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
    <article
      id={"handoff-" + entry.id}
      className="space-y-2.5 rounded-xl border bg-card p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{entry.brief}</p>
          <span className="block text-2xs text-muted-foreground">
            {automation} {new Date(entry.created * 1000).toLocaleString()}
          </span>
        </div>
        <Status value={entry.status} />
      </div>
      <div className="divide-y rounded-lg border bg-background/60">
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
                  "flex list-none items-center gap-2 px-2.5 py-1.5 text-xs",
                  step.message ? "cursor-pointer hover:bg-muted/40" : "pointer-events-none",
                )}
                tabIndex={step.message ? 0 : -1}
              >
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="me-auto truncate">{labels[step.role]}</span>
                <Status value={step.status} />
                <ChevronRightIcon
                  className={cn(
                    "size-3 shrink-0 text-muted-foreground group-open/step:rotate-90",
                    !step.message && "invisible",
                  )}
                />
              </summary>
              {step.message && (
                <StepBody message={step.message} deckTitle={deckTitle} onOpenDeck={onOpenDeck} />
              )}
            </details>
          );
        })}
      </div>
      {entry.replies.map((replyText) => (
        <p
          key={replyText.id}
          className="ms-auto w-fit rounded-lg bg-muted px-2.5 py-1.5 text-xs whitespace-pre-wrap wrap-anywhere"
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
      {!closed && (
        <div className="flex justify-end">
          <Button
            size="xs"
            variant="ghost"
            disabled={writing}
            onClick={() => void cancel()}
          >{gt`Cancel assignment`}</Button>
        </div>
      )}
    </article>
  );
}

function CrewAssignmentComposer({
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
  const { draft, change, confirm } = useDraft(environmentId, `${profile.id}:crew`);
  const value = draft?.text.trim() ?? "";
  const enabled = !!chat && !writing && online && !!value;

  async function startAssignment() {
    if (!enabled || !draft) return;
    const ok = await request({
      action: "start",
      id: draft.requestId(),
      brief: value,
      profileId: profile.id,
      role: profile.role,
      revision: profile.revision,
    });
    if (ok) confirm();
  }

  return (
    <div className="space-y-2 rounded-xl border bg-card p-3">
      <p className="text-xs font-medium">{gt`New Crew assignment`}</p>
      <Textarea
        rows={2}
        maxLength={6000}
        aria-label={gt`Crew assignment brief`}
        placeholder={gt`Start a 3-stage specialist, review, and operations handoff…`}
        value={draft?.text ?? ""}
        disabled={writing}
        onChange={(e) => change(e.currentTarget.value)}
      />
      <div className="flex justify-end">
        <Button size="sm" disabled={!enabled} onClick={() => void startAssignment()}>
          {gt`Start assignment`}
        </Button>
      </div>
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

  const [localThreadState, setLocalThreadState] = useState<{
    profileId: string;
    threadId: ThreadId | null;
    explicit: boolean;
  }>(() => ({
    profileId,
    threadId: readStoredCaptainThreadId(environmentId, profileId),
    explicit: false,
  }));

  const serverThreadId = chat?.chatThreadId ? ThreadId.make(chat.chatThreadId) : null;
  const localMatches = localThreadState.profileId === profileId;
  const activeThreadId =
    localMatches && localThreadState.explicit
      ? localThreadState.threadId
      : (serverThreadId ?? (localMatches ? localThreadState.threadId : null));

  async function bindThread(next: ThreadId | null) {
    setLocalThreadState({ profileId, threadId: next, explicit: true });
    writeStoredCaptainThreadId(environmentId, profileId, next);
    await request({ action: "setChatThread", profileId, threadId: next }).catch(() => false);
  }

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
  function toggleDeck() {
    setRail(deckOpen ? "closed" : "deck", deckOpen ? deckExtended : deck?.attention === "extended");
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
      toggleDeck();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bind the local Alt+D Deck toggle shortcut to window while Captains is mounted.
  useEffect(() => {
    window.addEventListener("keydown", onDeckShortcut);
    return () => window.removeEventListener("keydown", onDeckShortcut);
  }, []);

  const blockedCount = entries.filter((entry) => entry.status === "blocked").length;
  const activeCrewCount = entries.filter(
    (entry) => entry.status !== "done" && entry.status !== "archived",
  ).length;

  function controls(top: boolean) {
    return (
      <div className={cn("flex items-center gap-1.5", !top && "flex-row-reverse")}>
        {top && activeThreadId && (
          <Button
            variant="ghost"
            size="sm"
            disabled={writing}
            onClick={() => void bindThread(null)}
          >
            <SquarePenIcon />
            {gt`New chat`}
          </Button>
        )}
        <Button
          variant={top ? "ghost" : "outline"}
          size="sm"
          aria-pressed={deckOpen}
          title={gt`Deck (Alt+D)`}
          onClick={toggleDeck}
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
          {activeCrewCount > 0 && (
            <span
              className={cn(
                "ms-0.5 rounded-full px-1.5 py-0.5 text-3xs leading-none font-medium",
                blockedCount > 0 ? "bg-warning/20 text-warning" : "bg-muted text-muted-foreground",
              )}
            >
              {activeCrewCount}
            </span>
          )}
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
          <CaptainChatPane
            environmentId={environmentId}
            profile={profile}
            board={board}
            chat={chat}
            failed={failed}
            writing={writing}
            activeThreadId={activeThreadId}
            onBindThread={bindThread}
            request={request}
            heroControls={controls(false)}
          />
          {crew && (
            <aside
              aria-label={gt`Crew`}
              className="flex max-h-[45%] shrink-0 flex-col gap-3 overflow-y-auto border-b bg-muted/20 p-3 md:max-h-none md:w-96 md:border-s md:border-b-0"
            >
              <div className="flex items-center justify-between px-1">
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
              <CrewAssignmentComposer
                environmentId={environmentId}
                profile={profile}
                chat={chat}
                online={!!board?.online}
                writing={writing}
                request={request}
              />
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
              {!entries.length && (
                <p className="px-1 text-xs text-muted-foreground">{gt`Assignments and their handoffs will appear here.`}</p>
              )}
              {entries.toReversed().map((entry) => (
                <CrewAssignmentCard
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
