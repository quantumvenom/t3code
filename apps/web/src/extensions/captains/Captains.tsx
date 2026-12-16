import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  HistoryIcon,
  LayoutDashboardIcon,
  RefreshCwIcon,
  Settings2Icon,
  SquarePenIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  SidebarInset,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebarVisibility,
} from "../../components/ui/sidebar";
import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import { CaptainChatPane } from "./CaptainChatPane";
import { CaptainSettings } from "./CaptainSettings";
import { DeckPanel } from "./Deck";
import { Picture, useProfiles } from "./Profiles";
import { creatingCaptainAtom } from "./SidebarContent";
import { useBoard } from "./useBoard";

const NEW_SESSION = "__new__";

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
  const { board, failed, writing, request, refresh } = useBoard(
    environmentId,
    !covered,
    !settings && !creating,
    profileId,
  );
  const profiles = useProfiles(board, environmentId);
  const profile = profiles.find((p) => p.id === profileId);
  const chat = board?.conversation ?? null;
  const deck = chat?.deck ?? null;
  const hermesSessionId = chat?.hermesSessionId ?? null;
  const hermesSessions = chat?.hermesSessions ?? [];
  const hasActiveChat = !!(hermesSessionId || chat?.hermesMessages?.length || chat?.activeTurn);

  async function selectSession(next: string | null) {
    await request({ action: "setHermesSession", profileId, sessionId: next });
  }

  const [railState, setRailState] = useState<{
    profileId: string;
    version: string | null;
    deckOpen: boolean;
    extended: boolean;
  }>({ profileId, version: null, deckOpen: false, extended: false });
  const activeVersion = deck?.version ?? null;
  const matchesState = railState.profileId === profileId && railState.version === activeVersion;
  const deckOpen = matchesState ? railState.deckOpen : !!(deck && deck.attention !== "collapsed");
  const deckExtended = matchesState ? railState.extended : deck?.attention === "extended";

  function setDeckState(nextOpen: boolean, nextExtended = deckExtended) {
    setRailState({
      profileId,
      version: activeVersion,
      deckOpen: nextOpen,
      extended: nextExtended,
    });
  }
  function toggleDeck() {
    setDeckState(!deckOpen, deckOpen ? deckExtended : deck?.attention === "extended");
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

  const currentSession = hermesSessionId
    ? hermesSessions.find((session) => session.id === hermesSessionId)
    : undefined;

  function controls(top: boolean) {
    return (
      <div className={cn("flex items-center gap-1.5", !top && "flex-row-reverse")}>
        {top && hermesSessions.length > 0 && (
          <div className="max-w-44">
            <Select
              value={hermesSessionId ?? NEW_SESSION}
              disabled={writing}
              onValueChange={(value) => {
                if (!value || value === NEW_SESSION) void selectSession(null);
                else void selectSession(value);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Chat history`}>
                <HistoryIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue>
                  <span className="truncate">
                    {currentSession?.title ?? (hermesSessionId ? hermesSessionId : gt`New chat`)}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={NEW_SESSION}>{gt`New chat`}</SelectItem>
                {hermesSessions.map((session) => (
                  <SelectItem key={session.id} value={session.id}>
                    {session.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {top && hasActiveChat && (
          <Button
            variant="ghost"
            size="sm"
            disabled={writing}
            onClick={() => void selectSession(null)}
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
            onClick={() => void refresh()}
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
            request={request}
            onOpenDeck={() => setDeckState(true, deck?.attention === "extended")}
            heroControls={controls(false)}
          />
          {deckOpen && (
            <DeckPanel
              profileId={profile.id}
              deck={deck}
              extended={deckExtended}
              writing={writing}
              request={request}
              onToggleExtended={() => setDeckState(true, !deckExtended)}
              onClose={() => setDeckState(false)}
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
