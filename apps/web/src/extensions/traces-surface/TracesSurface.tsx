import { useAtomValue } from "@effect/atom-react";
import type {
  ScopedThreadRef,
  ServerProvider,
  TracePage,
  TraceSource,
  TraceReviewState,
  TraceReviewStatus,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState, useEffect, lazy, Suspense } from "react";
import { useForkExtensionGates } from "../serverGates";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { DatasetPicker, PrimeSetup } from "./TraceSettings";
import { useTraceView } from "./traceView";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells, threadFamilies, useEnvironmentThread } from "../../state/threads";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { tracesSurfaceEnabled } from "../forkExtensions";
import { ModelDisplay, formatExactTimestamp, formatHumanDate } from "../modelDisplay";
import { nativeTraces, type NativeTraceRow } from "./nativeTraces";
import {
  capabilitiesQuery,
  resolutionQuery,
  tracesQuery,
  traceDetailQuery,
  primeRunsQuery,
  primeTracesQuery,
} from "./workingTraces";
import ReviewStatusBadge from "./ReviewStatusBadge";

const LocalCardEditor = lazy(() => import("./LocalCardEditor"));

const primeViewerUrl = (runId: string) =>
  `https://app.primeintellect.ai/dashboard/training/viewer/${encodeURIComponent(runId)}/traces`;

function ReadState({ failed }: { failed: boolean }) {
  return (
    <p className="p-4 text-sm text-muted-foreground" role="status">
      {failed ? (
        <T>
          Traces unavailable. Check the environment connection and permissions, then reopen this
          tab.
        </T>
      ) : (
        <T>Loading traces…</T>
      )}
    </p>
  );
}

function TimestampLabel({ iso }: { iso: string }) {
  const human = formatHumanDate(iso);
  const exact = formatExactTimestamp(iso);
  return (
    <SharedTooltipTrigger
      side="top"
      render={
        <span
          tabIndex={0}
          className="cursor-default underline decoration-dotted decoration-muted-foreground/50 underline-offset-2"
        />
      }
      label={
        <div className="flex flex-col gap-0.5 tabular-nums">
          <span>{exact}</span>
          <span className="font-mono text-3xs opacity-75">{iso}</span>
        </div>
      }
    >
      {human}
    </SharedTooltipTrigger>
  );
}

function OriginBadge({ origin }: { origin: NativeTraceRow["origin"] }) {
  const gt = useGT();
  const label =
    origin === "app_owned"
      ? gt`T3 managed`
      : origin === "provider_native"
        ? gt`Provider native`
        : gt`Native`;
  const detail =
    origin === "app_owned"
      ? gt`Delegated and managed by T3 Code's orchestrator`
      : origin === "provider_native"
        ? gt`Spawned internally by the model provider`
        : gt`Direct thread or turn in this conversation`;
  return (
    <SharedTooltipTrigger
      side="top"
      render={<span tabIndex={0} className="inline-flex cursor-default" />}
      label={detail}
    >
      <Badge variant="outline">{label}</Badge>
    </SharedTooltipTrigger>
  );
}

export function NativeTracesView({
  rows,
  providers,
  connected,
  onOpen,
}: {
  rows: ReadonlyArray<NativeTraceRow>;
  providers: ReadonlyArray<ServerProvider>;
  connected: boolean;
  onOpen: (row: NativeTraceRow) => void;
}) {
  const gt = useGT();
  return (
    <div className="space-y-3 p-4">
      <p className="text-xs text-muted-foreground">
        <T>Native thread and delegated task history</T>
      </p>
      {!connected && (
        <p role="status" className="text-sm text-muted-foreground">
          <T>Environment unavailable. Recorded rows may be out of date.</T>
        </p>
      )}
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          <T>No orchestration records yet.</T>
        </p>
      )}
      {rows.map((row) => (
        <article
          key={row.id}
          data-parent-id={row.parentId ?? undefined}
          className="space-y-2 rounded-lg border border-border p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-medium">
                {row.title ||
                  (row.ordinal !== null ? gt`Run #${{ ordinal: row.ordinal }}` : gt`Run`)}
              </p>
            </div>
            {row.target && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onOpen(row)}
                aria-label={gt`Open thread`}
              >
                <T>Open</T>
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant="secondary">{row.roleTag}</Badge>
            <OriginBadge origin={row.origin} />
            <Badge variant="outline">{row.status}</Badge>
            {row.target?.remote && <Badge variant="secondary">{row.target.label}</Badge>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">
              <T>Requested</T>
            </dt>
            <dd className="min-w-0">
              {row.requestedModel ? (
                <ModelDisplay
                  model={row.requestedModel}
                  providerInstanceId={row.providerInstanceId}
                  driver={row.driver}
                  options={row.options}
                  providers={providers}
                />
              ) : (
                <T>Not reported</T>
              )}
            </dd>
            {row.executedModel && (
              <>
                <dt className="text-muted-foreground">
                  <T>Executed</T>
                </dt>
                <dd className="min-w-0">
                  <ModelDisplay
                    model={row.executedModel}
                    providerInstanceId={row.providerInstanceId}
                    driver={row.driver}
                    providers={providers}
                  />
                </dd>
              </>
            )}
            {row.startedAt && (
              <>
                <dt className="text-muted-foreground">
                  <T>Started</T>
                </dt>
                <dd>
                  <TimestampLabel iso={row.startedAt} />
                </dd>
              </>
            )}
            {row.completedAt && (
              <>
                <dt className="text-muted-foreground">
                  <T>Completed</T>
                </dt>
                <dd>
                  <TimestampLabel iso={row.completedAt} />
                </dd>
              </>
            )}
          </dl>
          {(row.promptOmitted || row.resultOmitted) && (
            <p className="text-xs text-muted-foreground">
              <T>Compacted body. Open the child thread to inspect its full activity.</T>
            </p>
          )}
          {(row.prompt || row.result) && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                <T>Task and result</T>
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono">
                {row.prompt}
                {row.prompt && row.result ? "\n\n" : ""}
                {row.result}
              </pre>
            </details>
          )}
        </article>
      ))}
    </div>
  );
}

function Orchestration({ threadRef }: { threadRef: ScopedThreadRef }) {
  const state = useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  const family = useAtomValue(
    threadFamilies.familyAtom(threadRef.environmentId, threadRef.threadId),
  );
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(threadRef.environmentId)) ?? [];
  const projection = Option.getOrNull(state.data);
  const shell = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const rows = nativeTraces({
    threadRef,
    thread: projection?.thread ?? null,
    family: AsyncResult.isSuccess(family) ? family.value.threads : [],
    runs: projection?.runs ?? [],
    subagents: projection?.subagents ?? [],
    messages: projection?.messages ?? [],
    pendingBackgroundTasks: shell?.pendingBackgroundTasks ?? [],
    connected: state.status === "live",
  });
  return (
    <NativeTracesView
      rows={rows}
      providers={providers}
      connected={state.status === "live"}
      onOpen={(row) => {
        const target = row.target;
        if (!target) return;
        if (target.remote)
          useRightPanelStore
            .getState()
            .openLinkedThread(threadRef, { ...target, viaEnvironmentId: threadRef.environmentId });
        else useRightPanelStore.getState().openThread(threadRef, target.threadId);
      }}
    />
  );
}

function Detail({
  threadRef,
  source,
  traceId,
  cardWrite,
  onSaved,
  onPrevious,
  onNext,
  saved,
}: {
  threadRef: ScopedThreadRef;
  source: TraceSource;
  traceId: string;
  cardWrite: boolean;
  onSaved: (value: TraceReviewState) => void;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  saved?: TraceReviewState | undefined;
}) {
  const result = useAtomValue(
    traceDetailQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, sourceId: source.sourceId, traceId },
    }),
  );
  return AsyncResult.isSuccess(result) ? (
    <Suspense fallback={<ReadState failed={false} />}>
      <LocalCardEditor
        threadRef={threadRef}
        sourceId={source.sourceId}
        cardWrite={cardWrite}
        detail={
          saved ? { ...result.value, summary: { ...result.value.summary, ...saved } } : result.value
        }
        onSaved={onSaved}
        onPrevious={onPrevious}
        onNext={onNext}
      />
    </Suspense>
  ) : (
    <ReadState failed={AsyncResult.isFailure(result)} />
  );
}

function TraceList({
  page,
  onSelect,
  selected,
}: {
  page: TracePage;
  onSelect?: (id: string) => void;
  selected?: string | undefined;
}) {
  return (
    <div className="space-y-1 p-3">
      {page.diagnostic && (
        <p role="status" className="p-1 text-xs text-muted-foreground">
          {page.diagnostic}
        </p>
      )}
      {page.items.length === 0 && (
        <p className="p-2 text-sm text-muted-foreground">
          <T>No traces in this page.</T>
        </p>
      )}
      {page.items.map((trace) => {
        if (!onSelect)
          return (
            <article
              className="space-y-1 rounded-md border border-border p-3 text-xs"
              key={trace.id}
            >
              <p className="break-words font-medium">{trace.snippet || trace.trace_id}</p>
              {trace.snippet && (
                <p className="break-all font-mono text-muted-foreground">{trace.trace_id}</p>
              )}
              {trace.as_of && <TimestampLabel iso={trace.as_of} />}
            </article>
          );
        return (
          <button
            key={trace.id}
            type="button"
            onClick={() => onSelect(trace.id)}
            aria-pressed={selected === trace.id}
            className="w-full space-y-1 rounded-md border border-transparent p-2 text-left hover:bg-accent aria-pressed:border-border aria-pressed:bg-accent"
          >
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 break-all font-mono text-xs">{trace.trace_id}</span>
              <ReviewStatusBadge status={trace.overlay?.status ?? "pending"} />
              {[trace.split, trace.competency, trace.action, trace.conflict]
                .filter((value) => value !== null)
                .map((value) => (
                  <Badge key={value} variant="outline">
                    {value}
                  </Badge>
                ))}
            </div>
            <p className="line-clamp-2 text-xs text-muted-foreground">
              {trace.answerOnly ? (
                <T>Answer only. This record has no prompt.</T>
              ) : !trace.snippet || trace.snippet === "null" || trace.snippet === "[]" ? (
                <T>No preview available</T>
              ) : (
                trace.snippet
              )}
            </p>
            {trace.as_of && <p className="text-3xs text-muted-foreground">{trace.as_of}</p>}
          </button>
        );
      })}
    </div>
  );
}

function WorkingDataset({
  threadRef,
  source,
}: {
  threadRef: ScopedThreadRef;
  source: TraceSource;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>();
  const gt = useGT();
  const [filter, setFilter] = useState<TraceReviewStatus | "all">("all");
  const [reviews, setReviews] = useState<Record<string, TraceReviewState>>({});
  const capabilities = useAtomValue(
    capabilitiesQuery({ environmentId: threadRef.environmentId, input: {} }),
  );
  const cardWrite = AsyncResult.isSuccess(capabilities) && capabilities.value.cardWrite;
  const cursor = cursors.at(-1);
  const result = useAtomValue(
    tracesQuery({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        sourceId: source.sourceId,
        ...(cursor ? { cursor } : {}),
      },
    }),
  );
  if (source.status !== "ready")
    return (
      <p className="p-4 text-sm text-muted-foreground">
        <T>
          Dataset unavailable. Locate the folder or repair this pointer on its owning environment.
        </T>
      </p>
    );
  if (!AsyncResult.isSuccess(result)) return <ReadState failed={AsyncResult.isFailure(result)} />;
  const page = {
    ...result.value,
    items: result.value.items.map((item) => ({ ...item, ...reviews[item.id] })),
  };
  const reviewedCount = page.items.filter(
    (item) => item.overlay && item.overlay.status !== "pending",
  ).length;
  const visible = page.items.filter(
    (item) => filter === "all" || (item.overlay?.status ?? "pending") === filter,
  );
  const index = visible.findIndex((item) => item.id === selected);
  return (
    <>
      {source.primeRunId && (
        <div className="px-4 pt-3">
          <a
            href={primeViewerUrl(source.primeRunId)}
            target="_blank"
            rel="noreferrer"
            className="text-xs underline"
          >
            <T>Open linked run in Prime Traces</T>
          </a>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <label className="text-xs">
          <span className="sr-only">
            <T>Review status</T>
          </span>
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as typeof filter);
              setSelected(undefined);
            }}
            className="rounded border border-border bg-background p-1"
            aria-label={gt`Review status`}
          >
            <option value="all">{gt`All`}</option>
            <option value="pending">{gt`Pending`}</option>
            <option value="approved">{gt`Approved`}</option>
            <option value="revise">{gt`Revise`}</option>
            <option value="rejected">{gt`Rejected`}</option>
          </select>
        </label>
        <p
          role="status"
          className="text-xs text-muted-foreground"
        >{gt`${{ reviewed: reviewedCount }} / ${{ total: page.items.length }} reviewed on this page`}</p>
      </div>
      <TraceList page={{ ...page, items: visible }} onSelect={setSelected} selected={selected} />
      <div className="flex gap-2 px-4 pb-3">
        <Button
          size="xs"
          variant="ghost"
          disabled={cursors.length === 0}
          onClick={() => {
            setCursors(cursors.slice(0, -1));
            setSelected(undefined);
          }}
        >
          <T>Previous</T>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={page.nextCursor === null}
          onClick={() => {
            if (page.nextCursor) setCursors([...cursors, page.nextCursor]);
            setSelected(undefined);
          }}
        >
          <T>Next</T>
        </Button>
      </div>
      {selected && (
        <Detail
          key={selected}
          threadRef={threadRef}
          source={source}
          traceId={selected}
          cardWrite={cardWrite}
          saved={reviews[selected]}
          onSaved={(value) => {
            setReviews((current) => ({ ...current, [selected]: value }));
            if (filter !== "all" && (value.overlay?.status ?? "pending") !== filter) {
              const remaining = visible.filter((item) => item.id !== selected);
              const next = remaining[Math.min(Math.max(index, 0), remaining.length - 1)]?.id;
              setSelected((current) => (current === selected ? next : current));
            }
          }}
          onPrevious={index > 0 ? () => setSelected(visible[index - 1]!.id) : undefined}
          onNext={
            index >= 0 && index + 1 < visible.length
              ? () => setSelected(visible[index + 1]!.id)
              : undefined
          }
        />
      )}
    </>
  );
}

function Working({ threadRef }: { threadRef: ScopedThreadRef }) {
  const [view, setView] = useTraceView(threadRef);
  const result = useAtomValue(
    resolutionQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );

  if (!AsyncResult.isSuccess(result)) return <ReadState failed={AsyncResult.isFailure(result)} />;
  const resolution = result.value;
  const source = resolution.sources.find(
    (entry) => entry.name === (view.dataset ?? resolution.active),
  );
  return (
    <>
      <div className="space-y-2 border-b border-border p-3">
        <p className="text-xs text-muted-foreground">
          <T>Local files in this workspace. Linked runs open separately in Prime.</T>
        </p>
        <DatasetPicker
          resolution={resolution}
          selection={view.dataset}
          onChange={(dataset) => setView({ ...view, dataset })}
        />
      </div>
      {source && <WorkingDataset key={source.sourceId} threadRef={threadRef} source={source} />}
    </>
  );
}

function PrimeRunTraces({ threadRef, runId }: { threadRef: ScopedThreadRef; runId: string }) {
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const result = useAtomValue(
    primeTracesQuery({
      environmentId: threadRef.environmentId,
      input: { runId, ...(cursor ? { cursor } : {}) },
    }),
  );
  if (!AsyncResult.isSuccess(result)) return <ReadState failed={AsyncResult.isFailure(result)} />;
  return (
    <>
      <div className="p-3">
        <a
          href={primeViewerUrl(runId)}
          target="_blank"
          rel="noreferrer"
          className="text-xs underline"
        >
          <T>Open in Prime Traces</T>
        </a>
      </div>
      <TraceList page={result.value} />
      <div className="flex gap-2 px-4">
        <Button
          size="xs"
          variant="ghost"
          disabled={!cursors.length}
          onClick={() => setCursors(cursors.slice(0, -1))}
        >
          <T>Previous</T>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!result.value.nextCursor}
          onClick={() => {
            if (result.value.nextCursor) setCursors([...cursors, result.value.nextCursor]);
          }}
        >
          <T>Next</T>
        </Button>
      </div>
    </>
  );
}

function Prime({ threadRef }: { threadRef: ScopedThreadRef }) {
  const result = useAtomValue(
    capabilitiesQuery({ environmentId: threadRef.environmentId, input: {} }),
  );
  if (AsyncResult.isSuccess(result) && !result.value.primeConfigured)
    return (
      <div className="p-4">
        <PrimeSetup />
      </div>
    );
  if (AsyncResult.isInitial(result)) return <ReadState failed={false} />;
  return <PrimeRuns threadRef={threadRef} />;
}

function PrimeRuns({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const [runId, setRunId] = useState<string>();
  const result = useAtomValue(
    primeRunsQuery({ environmentId: threadRef.environmentId, input: cursor ? { cursor } : {} }),
  );
  if (!AsyncResult.isSuccess(result)) return <ReadState failed={AsyncResult.isFailure(result)} />;
  return (
    <div className="space-y-3 p-3">
      {result.value.diagnostic && (
        <p role="status" className="text-xs text-muted-foreground">
          {result.value.diagnostic}
        </p>
      )}
      {result.value.items.map((run) => (
        <div
          key={run.runId}
          className="flex items-center justify-between gap-2 rounded-md border border-border p-2"
        >
          <div className="min-w-0 text-xs">
            <p className="break-all font-mono">{run.runId}</p>
            <p className="text-muted-foreground">{run.models.join(" · ")}</p>
            <p className="text-muted-foreground">
              {gt`Traces`} · {run.traceCount}
            </p>
          </div>
          <Button size="xs" variant="ghost" onClick={() => setRunId(run.runId)}>
            <T>View traces</T>
          </Button>
        </div>
      ))}
      {cursors.length > 0 && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setRunId(undefined);
            setCursors(cursors.slice(0, -1));
          }}
        >
          <T>Previous</T>
        </Button>
      )}
      {result.value.nextCursor && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            if (result.value.nextCursor) {
              setRunId(undefined);
              setCursors([...cursors, result.value.nextCursor]);
            }
          }}
        >
          <T>Next runs</T>
        </Button>
      )}
      {runId && <PrimeRunTraces key={runId} threadRef={threadRef} runId={runId} />}
    </div>
  );
}

export default function TracesSurface({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const [view, setView] = useTraceView(threadRef);
  const gates = useForkExtensionGates(threadRef.environmentId);
  const isDraft = useComposerDraftStore((state) => state.getDraftSessionByRef(threadRef) !== null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes a persisted surface only after an authoritative disable or build cutoff.
  useEffect(() => {
    if ((!tracesSurfaceEnabled || gates.resolved) && !gates.tracesSurfaceEnabled)
      useRightPanelStore.getState().closeSurface(threadRef, "traces");
  }, [gates.resolved, gates.tracesSurfaceEnabled, threadRef]);
  if (!tracesSurfaceEnabled || !gates.tracesSurfaceEnabled) return null;
  if (isDraft) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center bg-background p-6 text-center">
        <p className="text-sm text-muted-foreground" role="status">
          <T>Open a thread to display traces.</T>
        </p>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div
        className="flex shrink-0 gap-1 border-b border-border p-2"
        role="tablist"
        aria-label={gt`Traces`}
      >
        <Button
          role="tab"
          aria-selected={view.source === "native"}
          size="sm"
          variant={view.source === "native" ? "secondary" : "ghost"}
          onClick={() => setView({ ...view, source: "native" })}
        >
          <T>Orchestration</T>
        </Button>
        <Button
          role="tab"
          aria-selected={view.source !== "native"}
          size="sm"
          variant={view.source !== "native" ? "secondary" : "ghost"}
          onClick={() => setView({ ...view, source: view.source === "prime" ? "prime" : "local" })}
        >
          <T>Working &amp; Prime Traces</T>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" role="tabpanel">
        {view.source === "native" ? (
          <Orchestration threadRef={threadRef} />
        ) : (
          <>
            <div className="flex gap-1 px-3 pt-2">
              <Button
                size="xs"
                variant={view.source === "local" ? "secondary" : "ghost"}
                onClick={() => setView({ ...view, source: "local" })}
              >
                <T>Working datasets</T>
              </Button>
              <Button
                size="xs"
                variant={view.source === "prime" ? "secondary" : "ghost"}
                onClick={() => setView({ ...view, source: "prime" })}
              >
                <T>Prime Traces</T>
              </Button>
            </div>
            {view.source === "local" ? (
              <Working threadRef={threadRef} />
            ) : (
              <Prime threadRef={threadRef} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
