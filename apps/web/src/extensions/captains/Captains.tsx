import type { CaptainBoard, CaptainRequest, CaptainProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ClipboardListIcon,
  CircleIcon,
  CirclePauseIcon,
  CircleDotIcon,
  FileCheck2Icon,
  PlusIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  ShipWheelIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { cn, randomUUID } from "../../lib/utils";
import { Picture, useLabels, useProfiles } from "./Profiles";
import captainsMark from "./captains.svg?inline";

type Job = CaptainBoard["jobs"][number];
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

export function Queue({
  jobs,
  profiles,
  selected,
  onSelect,
  disabled,
  compact = false,
}: {
  jobs: CaptainBoard["jobs"];
  profiles: readonly CaptainProfile[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  disabled: boolean;
  compact?: boolean;
}) {
  const gt = useGT();
  const labels = useLabels();
  return (
    <aside
      className={
        compact
          ? "flex min-h-0 flex-col gap-1"
          : "flex min-h-0 flex-col gap-3 border-border/70 bg-muted/20 p-3 sm:w-64 sm:border-e"
      }
    >
      {!compact && (
        <Button variant="outline" disabled={disabled} onClick={() => onSelect(null)}>
          <PlusIcon />
          {gt`New assignment`}
        </Button>
      )}
      {!compact && (
        <div className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
          <span>{gt`Assignments`}</span>
          <span className="tabular-nums">{jobs.length}</span>
        </div>
      )}
      <div className="min-h-0 space-y-1 overflow-y-auto">
        {jobs.length === 0 && (
          <p className="px-1 text-xs leading-relaxed text-muted-foreground">{gt`Assignments and their handoffs will appear here.`}</p>
        )}
        {jobs.map((job) => (
          <button
            key={job.id}
            type="button"
            aria-current={selected === job.id ? "true" : undefined}
            disabled={disabled}
            onClick={() => onSelect(job.id)}
            className={cn(
              "flex w-full flex-col gap-1.5 rounded-lg p-2.5 text-start hover:bg-accent/60 focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
              selected === job.id && "bg-accent",
            )}
          >
            <span className="line-clamp-2 text-sm font-medium wrap-anywhere">{job.title}</span>
            <span className="flex w-full items-center justify-between gap-1">
              <Status value={job.status} />
              <span className="truncate text-xs text-muted-foreground">
                {profiles.find((p) => p.id === job.profileId)?.name ?? labels[job.role]}
              </span>
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
function active(job: Job) {
  return job.status !== "done" && job.status !== "archived" && job.status !== "blocked";
}

export function useBoardRefresh(board: CaptainBoard | null, enabled: boolean, reload: () => void) {
  const shouldRefresh = enabled && !!board?.online && board.jobs.some(active);
  const refresh = useEffectEvent(() => {
    if (!document.hidden && shouldRefresh) reload();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own a timer and visibility listener only while the visible board has active work.
  useEffect(() => {
    if (!shouldRefresh) return;
    let timer: number | undefined;
    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const start = () => {
      if (timer === undefined && !document.hidden) {
        timer = window.setInterval(refresh, 10000);
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop();
      } else {
        refresh();
        start();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [shouldRefresh]);
}

export default function Captains({
  board,
  selected,
  initialProfile,
  writing,
  failed,
  onSelect,
  onRequest,
}: {
  board: CaptainBoard | null;
  selected: string | null;
  initialProfile: string;
  writing: boolean;
  failed: boolean;
  onSelect: (id: string | null) => void;
  onRequest: (request: CaptainRequest) => Promise<boolean>;
}) {
  const gt = useGT();
  const labels = useLabels();
  const profiles = useProfiles(board);
  const [showQueue, setShowQueue] = useState(false);
  const [profileId, setProfileId] = useState(initialProfile);
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0]!;
  const role = profile.role;
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState("");
  const [confirm, setConfirm] = useState(false);
  const requestId = useRef<string | null>(null);
  function select(id: string | null) {
    onSelect(id);
    setShowQueue(false);
    setConfirm(false);
    setReply("");
  }
  async function submit(request: Exclude<CaptainRequest, { action: "list" | "saveProfile" }>) {
    if (!(await onRequest(request))) return;
    setConfirm(false);
    setReply("");
    if (request.action === "start") {
      setDraft("");
      requestId.current = null;
    }
  }

  const job = board?.jobs.find((j) => j.id === selected);
  const owner = profiles.find((p) => p.id === job?.profileId);
  const detail = board?.detail?.id === selected ? board.detail : null;
  const enabled = board?.online && !writing && !failed && profile.id === profileId;
  const placeholder = {
    procurement: gt`Paste the quote, order and receipt details. What should the team check?`,
    accounting: gt`Include the company, supplier, invoice lines and any allocation questions.`,
    maintenance: gt`Paste release notes or a diff. Which behavior must stay unchanged?`,
  };
  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b ps-5 pe-12">
        <img src={captainsMark} alt="" className="size-6" />
        <h2 className="text-base font-semibold">{gt`Captains`}</h2>
        <span
          className="ms-auto flex items-center gap-1.5 text-xs text-muted-foreground"
          role="status"
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              !failed && board?.online ? "bg-success" : "bg-muted-foreground",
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
          size="icon-sm"
          aria-label={gt`Refresh`}
          disabled={writing}
          onClick={() =>
            void onRequest(selected ? { action: "list", id: selected } : { action: "list" })
          }
        >
          <RefreshCwIcon />
        </Button>
      </header>
      {failed && (
        <div
          className="border-b bg-warning/10 px-5 py-3 text-sm"
          role="alert"
        >{gt`Couldn’t reach Captains. Check the Ubuntu bridge and your permissions, then refresh to confirm the latest state.`}</div>
      )}
      {board && !board.online && (
        <p className="border-b px-5 py-2 text-sm">{gt`Start the Hermes gateway in Ubuntu to resume work.`}</p>
      )}
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "min-h-0 max-sm:w-full sm:flex",
            showQueue ? "flex [&>aside]:w-full" : "hidden",
          )}
        >
          <Queue
            jobs={board?.jobs ?? []}
            profiles={profiles}
            selected={selected}
            onSelect={select}
            disabled={writing}
          />
        </div>
        <section
          className={cn(
            "min-w-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6",
            showQueue && "max-sm:hidden",
          )}
        >
          <div className="mb-4 sm:hidden">
            <Button variant="ghost" size="sm" disabled={writing} onClick={() => setShowQueue(true)}>
              <ArrowLeftIcon />
              {gt`Assignments`}
            </Button>
          </div>
          {!selected ? (
            <div className="space-y-5">
              <div className="space-y-1">
                <h3 className="text-lg font-semibold">{gt`New assignment`}</h3>
                <p className="text-sm text-muted-foreground">{gt`Choose a specialist. An independent reviewer checks the work before the Captain reports back.`}</p>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Profiles`}>
                {profiles.map((team) => {
                  return (
                    <Button
                      key={team.id}
                      size="sm"
                      variant={profileId === team.id ? "default" : "outline"}
                      aria-pressed={profileId === team.id}
                      disabled={writing}
                      onClick={() => {
                        setProfileId(team.id);
                        requestId.current = null;
                      }}
                    >
                      <Picture profile={team} />
                      <span className="truncate">{team.name}</span>
                    </Button>
                  );
                })}
              </div>
              {profile.skills.length > 0 && (
                <p className="text-xs text-muted-foreground">{profile.skills.join(" · ")}</p>
              )}
              <div className="space-y-2">
                <label
                  htmlFor="captains-brief"
                  className="text-sm font-medium"
                >{gt`Assignment brief`}</label>
                <Textarea
                  id="captains-brief"
                  rows={7}
                  maxLength={6000}
                  placeholder={placeholder[role]}
                  value={draft}
                  disabled={writing}
                  onChange={(e) => {
                    setDraft(e.currentTarget.value);
                    requestId.current = null;
                  }}
                />
                <p className="text-xs leading-relaxed text-muted-foreground">{gt`Advisory only. Workers use the information you provide. They cannot send, post, pay or merge.`}</p>
              </div>
              <div className="flex justify-end">
                <Button
                  disabled={!enabled || !draft.trim()}
                  onClick={() => {
                    if (requestId.current === null) requestId.current = randomUUID();
                    void submit({
                      action: "start",
                      role,
                      profileId,
                      revision: profile.revision,
                      id: requestId.current,
                      brief: draft.trim(),
                    });
                  }}
                >
                  {writing ? gt`Starting…` : gt`Start assignment`}
                  <ArrowRightIcon />
                </Button>
              </div>
            </div>
          ) : detail && job ? (
            <div className="space-y-5" key={selected}>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{owner?.name ?? labels[job.role]}</h3>
                  <span className="text-xs text-muted-foreground">
                    {new Date(job.created * 1000).toLocaleString()}
                  </span>
                </div>
                <p className="max-h-40 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere">
                  {detail.brief}
                </p>
              </div>
              <ol className="divide-y border-y">
                {detail.steps.map((step) => {
                  const Icon = icons[step.role];
                  return (
                    <li key={step.role} className="py-3">
                      <div className="flex items-center gap-2 text-sm">
                        <Icon className="size-4 text-muted-foreground" />
                        <span className="me-auto font-medium">
                          {step.role === job.role
                            ? (owner?.name ?? labels[step.role])
                            : labels[step.role]}
                        </span>
                        <Status value={step.status} />
                      </div>
                      {step.message && (
                        <p className="mt-2 ps-6 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                          {step.message}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
              {job.status === "blocked" && (
                <div className="space-y-2">
                  <Textarea
                    aria-label={gt`Reply`}
                    rows={3}
                    value={reply}
                    disabled={writing}
                    maxLength={6000}
                    placeholder={gt`Supply the missing information to resume…`}
                    onChange={(e) => setReply(e.currentTarget.value)}
                  />
                  <Button
                    disabled={!enabled || !reply.trim()}
                    onClick={() =>
                      void submit({ action: "reply", id: job.id, brief: reply.trim() })
                    }
                  >{gt`Reply and resume`}</Button>
                </div>
              )}
              {job.status !== "done" && job.status !== "archived" && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {confirm ? (
                    <>
                      <Button
                        disabled={writing}
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirm(false)}
                      >{gt`Keep running`}</Button>
                      <Button
                        disabled={writing}
                        variant="destructive"
                        size="sm"
                        onClick={() => void submit({ action: "cancel", id: job.id })}
                      >{gt`Confirm cancellation`}</Button>
                    </>
                  ) : (
                    <Button
                      disabled={writing}
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirm(true)}
                    >{gt`Cancel assignment`}</Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground" role="status">{gt`Loading assignment…`}</p>
          )}
        </section>
      </div>
    </>
  );
}
