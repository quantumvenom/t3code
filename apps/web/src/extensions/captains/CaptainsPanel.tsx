import type { CaptainBoard, CaptainRequest, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon, PencilIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { SidebarMenuButton, useSidebarVisibility } from "../../components/ui/sidebar";
import { cn } from "../../lib/utils";
import Captains, { Queue, useBoardRefresh } from "./Captains";
import { Picture, ProfileEditor, useProfiles } from "./Profiles";
import { requestCaptains } from "./commands";

type View =
  | { kind: "profile"; id: string | null }
  | { kind: "job"; id: string | null; profileId: string };

export default function CaptainsPanel({
  environmentId,
  open,
}: {
  environmentId: EnvironmentId;
  open: boolean;
}) {
  const gt = useGT();
  const sidebarVisible = useSidebarVisibility();
  const visible = open && sidebarVisible;
  const [board, setBoard] = useState<CaptainBoard | null>(null);
  const profiles = useProfiles(board);
  const [view, setView] = useState<View | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [savingFailed, setSavingFailed] = useState(false);
  const [writing, setWriting] = useState(false);
  const sequence = useRef(0);
  const checkedAt = useRef(0);
  const pending = useRef(false);

  async function request(input: CaptainRequest) {
    if (writing || (input.action === "list" && !input.id && pending.current)) return false;
    const version = ++sequence.current;
    pending.current = true;
    if (input.action !== "list") setWriting(true);
    const next = await requestCaptains(environmentId, input).catch(() => null);
    if (version !== sequence.current) return false;
    pending.current = false;
    setWriting(false);
    if (input.action === "saveProfile") setSavingFailed(!next);
    else
      setFailed(!next || (input.action === "list" && !!input.id && next.detail?.id !== input.id));
    if (!next) return false;
    checkedAt.current = Date.now();
    setBoard(next);
    if (input.action === "saveProfile") setView(null);
    if (input.action === "start") {
      setView({ kind: "job", id: input.id, profileId: input.profileId ?? input.role });
      setExpanded(true);
    }
    return true;
  }
  const refreshOnOpen = useEffectEvent(() => {
    if (!board || failed || Date.now() - checkedAt.current >= 15000)
      void request({ action: "list" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- revalidate the local gateway on expansion or sidebar reveal, never on a thread change.
  useEffect(() => {
    if (visible) refreshOnOpen();
  }, [visible]);
  useBoardRefresh(board, visible && view?.kind !== "profile" && !writing && !failed, () => {
    if (!pending.current)
      void request(view?.id ? { action: "list", id: view.id } : { action: "list" });
  });

  function selectJob(id: string | null, profileId: string) {
    setView({ kind: "job", id, profileId });
    if (id) void request({ action: "list", id });
  }
  function edit(id: string | null) {
    setSavingFailed(false);
    setView({ kind: "profile", id });
  }

  return (
    <div className="flex min-h-0 flex-col overflow-y-auto px-2 pb-1.5">
      <div className="flex shrink-0 items-center gap-1.5 ps-2 text-xs text-muted-foreground">
        <h3 className="me-auto font-medium">{gt`Profiles`}</h3>
        <span role="status" className="inline-flex items-center gap-1.5">
          <span
            className={cn(
              "size-1.5 rounded-full",
              failed || (board && !board.online)
                ? "bg-warning"
                : board
                  ? "bg-success"
                  : "bg-muted-foreground",
            )}
          />
          {failed
            ? gt`Unavailable`
            : !board
              ? null
              : board.online
                ? gt`Hermes online`
                : gt`Gateway offline`}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Refresh`}
          disabled={writing}
          onClick={() => void request({ action: "list" })}
        >
          <RefreshCwIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`New profile`}
          title={gt`New profile`}
          disabled={!board || profiles.length >= 16}
          onClick={() => edit(null)}
        >
          <PlusIcon />
        </Button>
      </div>
      {failed ? (
        <p
          role="alert"
          className="px-2 text-xs leading-relaxed"
        >{gt`Couldn’t reach Captains. Check the Ubuntu bridge and your permissions, then refresh to confirm the latest state.`}</p>
      ) : (
        board &&
        !board.online && (
          <p className="px-2 text-xs leading-relaxed">{gt`Start the Hermes gateway in Ubuntu to resume work.`}</p>
        )
      )}
      <div className="shrink-0 space-y-0.5 py-1">
        {profiles.map((profile) => (
          <div key={profile.id} className="flex items-center gap-1">
            <SidebarMenuButton
              type="button"
              onClick={() => selectJob(null, profile.id)}
              title={gt`New assignment`}
              className="h-9 min-w-0 flex-1"
            >
              <Picture profile={profile} />
              <span className="truncate text-sidebar-foreground">{profile.name}</span>
            </SidebarMenuButton>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Edit profile` + " · " + profile.name}
              title={gt`Edit profile`}
              disabled={!board}
              onClick={() => edit(profile.id)}
            >
              <PencilIcon className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
        ))}
      </div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent/70 hover:text-foreground"
      >
        <ChevronRightIcon className={cn("size-3.5", expanded ? "rotate-90" : "rtl:rotate-180")} />
        {gt`Assignments`}
        <span className="ms-auto tabular-nums">{board?.jobs.length}</span>
      </button>
      {expanded && board && (
        <div className="shrink-0">
          <Queue
            compact
            jobs={board.jobs}
            profiles={profiles}
            selected={view?.kind === "job" ? view.id : null}
            disabled={writing}
            onSelect={(id) =>
              selectJob(id, board.jobs.find((j) => j.id === id)?.profileId ?? "procurement")
            }
          />
        </div>
      )}
      {view && open && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && !writing) setView(null);
          }}
        >
          {view.kind === "profile" && board ? (
            <DialogPopup className="max-h-[86dvh] max-w-md overflow-hidden">
              <ProfileEditor
                board={board}
                initial={profiles.find((p) => p.id === view.id) ?? null}
                saving={writing}
                failed={savingFailed}
                onSave={(profile) => void request({ action: "saveProfile", profile })}
              />
            </DialogPopup>
          ) : (
            view.kind === "job" && (
              <DialogPopup className="h-[min(660px,86dvh)] max-w-4xl overflow-hidden">
                <DialogTitle className="sr-only">{gt`Captains`}</DialogTitle>
                <Captains
                  board={board}
                  selected={view.id}
                  initialProfile={view.profileId}
                  writing={writing}
                  failed={failed}
                  onSelect={(id) => selectJob(id, view.profileId)}
                  onRequest={request}
                />
              </DialogPopup>
            )
          )}
        </Dialog>
      )}
    </div>
  );
}
