import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, TraceDetail, TracePage, TraceSource } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState, useEffect } from "react";
import { useForkExtensionGates } from "../serverGates";
import { Button } from "../../components/ui/button";
import { Badge } from "../../components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "../../components/ui/select";
import { environmentThreadShells, threadFamilies, useEnvironmentThread } from "../../state/threads";
import { useRightPanelStore } from "../../rightPanelStore";
import { tracesSurfaceEnabled } from "../forkExtensions";
import { nativeTraces, type NativeTraceRow } from "./nativeTraces";
import {
  resolutionQuery,
  tracesQuery,
  traceDetailQuery,
  primeRunsQuery,
  primeTracesQuery,
} from "./workingTraces";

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

function NativeTracesView({
  rows,
  connected,
  onOpen,
}: {
  rows: ReadonlyArray<NativeTraceRow>;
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
        <article key={row.id} className="space-y-2 rounded-lg border border-border p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="break-words text-sm font-medium">{row.title}</p>
              <p className="break-all font-mono text-3xs text-muted-foreground">{row.parentId}</p>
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
          <div className="flex flex-wrap gap-1">
            <Badge variant="secondary">{row.kind}</Badge>
            <Badge variant="outline">{row.origin}</Badge>
            <Badge variant="outline">{row.status}</Badge>
            {row.target?.remote && <Badge variant="secondary">{row.target.label}</Badge>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">
              <T>Requested</T>
            </dt>
            <dd className="break-all">
              {row.requestedModel ?? <T>Not reported</T>}{" "}
              {row.options.map(({ id, value }) => `${id}=${value}`).join(" · ")}
            </dd>
            <dt className="text-muted-foreground">
              <T>Executed</T>
            </dt>
            <dd>{row.executedModel ?? <T>Not reported</T>}</dd>
            {row.startedAt && (
              <>
                <dt className="text-muted-foreground">
                  <T>Started</T>
                </dt>
                <dd>{row.startedAt}</dd>
              </>
            )}
            {row.completedAt && (
              <>
                <dt className="text-muted-foreground">
                  <T>Completed</T>
                </dt>
                <dd>{row.completedAt}</dd>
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
  const projection = Option.getOrNull(state.data);
  const shell = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const rows = nativeTraces({
    threadRef,
    thread: projection?.thread ?? null,
    family: AsyncResult.isSuccess(family) ? family.value.threads : [],
    runs: projection?.runs ?? [],
    subagents: projection?.subagents ?? [],
    pendingBackgroundTasks: shell?.pendingBackgroundTasks ?? [],
    connected: state.status === "live",
  });
  return (
    <NativeTracesView
      rows={rows}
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

function TraceInspector({ detail }: { detail: TraceDetail }) {
  const gt = useGT();
  return (
    <section className="space-y-3 border-t border-border p-4" aria-label={gt`Trace inspector`}>
      <h3 className="break-all text-sm font-medium">{detail.summary.trace_id}</h3>
      <p className="text-xs text-muted-foreground">
        <T>Card Editor (read-only in Phase 1)</T>
      </p>
      <div className="space-y-3">
        <JsonSection
          title={<T>Pre-reply observations and verbatim quotes</T>}
          value={detail.observations}
        />
        <JsonSection title={<T>Decision / draft question</T>} value={detail.decision} />
        <JsonSection
          title={<T>Metadata · authority and execution status</T>}
          value={detail.metadata}
        />
        <JsonSection title={<T>Provenance</T>} value={detail.provenance} />
      </div>
    </section>
  );
}

function JsonSection({ title, value }: { title: React.ReactNode; value: unknown }) {
  return (
    <details open className="text-xs">
      <summary className="cursor-pointer font-medium text-muted-foreground">{title}</summary>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono">
        {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

function Detail({
  threadRef,
  source,
  traceId,
}: {
  threadRef: ScopedThreadRef;
  source: TraceSource;
  traceId: string;
}) {
  const result = useAtomValue(
    traceDetailQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, sourceId: source.sourceId, traceId },
    }),
  );
  return AsyncResult.isSuccess(result) ? (
    <TraceInspector detail={result.value} />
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
      {page.items.map((trace) => (
        <button
          key={trace.id}
          type="button"
          onClick={() => onSelect?.(trace.id)}
          aria-pressed={selected === trace.id}
          className="w-full space-y-1 rounded-md border border-transparent p-2 text-left hover:bg-accent aria-pressed:border-border aria-pressed:bg-accent"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 break-all font-mono text-xs">{trace.trace_id}</span>
            {[trace.split, trace.competency, trace.action, trace.conflict]
              .filter((value) => value !== null)
              .map((value) => (
                <Badge key={value} variant="outline">
                  {value}
                </Badge>
              ))}
          </div>
          <p className="line-clamp-2 text-xs text-muted-foreground">{trace.snippet}</p>
          {trace.as_of && <p className="text-3xs text-muted-foreground">{trace.as_of}</p>}
        </button>
      ))}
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
  const page = result.value;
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
      <TraceList page={page} onSelect={setSelected} selected={selected} />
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
        <Detail key={selected} threadRef={threadRef} source={source} traceId={selected} />
      )}
    </>
  );
}

function Working({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const result = useAtomValue(
    resolutionQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const [selection, setSelection] = useState<string | null>(null);
  if (!AsyncResult.isSuccess(result)) return <ReadState failed={AsyncResult.isFailure(result)} />;
  const resolution = result.value;
  const source = resolution.sources.find(
    (entry) => entry.name === (selection ?? resolution.active),
  );
  return (
    <>
      <div className="space-y-2 border-b border-border p-3">
        <Select value={source?.name ?? null} onValueChange={setSelection}>
          <SelectTrigger size="compact" aria-label={gt`Trace dataset`}>
            <SelectValue placeholder={gt`Select dataset`} />
          </SelectTrigger>
          <SelectPopup>
            {resolution.sources.map((entry) => (
              <SelectItem key={entry.sourceId} value={entry.name}>
                {entry.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <p className="text-3xs text-muted-foreground">
          <T>Card Editor (read-only in Phase 1)</T>
        </p>
        {resolution.diagnostic && (
          <p className="text-xs text-muted-foreground" role="status">
            {resolution.diagnostic}
          </p>
        )}
      </div>
      {source && <WorkingDataset key={source.sourceId} threadRef={threadRef} source={source} />}
    </>
  );
}

function PrimeRunTraces({ threadRef, runId }: { threadRef: ScopedThreadRef; runId: string }) {
  const [cursor, setCursor] = useState<string>();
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
      <div className="px-4">
        <Button
          size="xs"
          variant="ghost"
          disabled={!result.value.nextCursor}
          onClick={() => setCursor(result.value.nextCursor ?? undefined)}
        >
          <T>Next</T>
        </Button>
      </div>
    </>
  );
}

function Prime({ threadRef }: { threadRef: ScopedThreadRef }) {
  const [cursor, setCursor] = useState<string>();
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
          </div>
          <Button size="xs" variant="ghost" onClick={() => setRunId(run.runId)}>
            <T>View traces</T>
          </Button>
        </div>
      ))}
      {result.value.nextCursor && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setCursor(result.value.nextCursor ?? undefined)}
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
  const [prong, setProng] = useState<"native" | "working">("native");
  const [workingView, setWorkingView] = useState<"local" | "prime">("local");
  const gates = useForkExtensionGates(threadRef.environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes a persisted surface only after an authoritative disable or build cutoff.
  useEffect(() => {
    if ((!tracesSurfaceEnabled || gates.resolved) && !gates.tracesSurfaceEnabled)
      useRightPanelStore.getState().closeSurface(threadRef, "traces");
  }, [gates.resolved, gates.tracesSurfaceEnabled, threadRef]);
  if (!tracesSurfaceEnabled || !gates.tracesSurfaceEnabled) return null;
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex gap-1 border-b border-border p-2" role="tablist" aria-label={gt`Traces`}>
        <Button
          role="tab"
          aria-selected={prong === "native"}
          size="sm"
          variant={prong === "native" ? "secondary" : "ghost"}
          onClick={() => setProng("native")}
        >
          <T>Orchestration</T>
        </Button>
        <Button
          role="tab"
          aria-selected={prong === "working"}
          size="sm"
          variant={prong === "working" ? "secondary" : "ghost"}
          onClick={() => setProng("working")}
        >
          <T>Working &amp; Prime Traces</T>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" role="tabpanel">
        {prong === "native" ? (
          <Orchestration threadRef={threadRef} />
        ) : (
          <>
            <div className="flex gap-1 px-3 pt-2">
              <Button
                size="xs"
                variant={workingView === "local" ? "secondary" : "ghost"}
                onClick={() => setWorkingView("local")}
              >
                <T>Working datasets</T>
              </Button>
              <Button
                size="xs"
                variant={workingView === "prime" ? "secondary" : "ghost"}
                onClick={() => setWorkingView("prime")}
              >
                <T>Prime Traces</T>
              </Button>
            </div>
            {workingView === "local" ? (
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
