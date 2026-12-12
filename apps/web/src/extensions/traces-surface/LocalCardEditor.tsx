import type {
  ScopedThreadRef,
  TraceDetail,
  TraceReviewState,
  TraceReviewStatus,
} from "@t3tools/contracts";
import { TraceReviewSave } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState, type KeyboardEvent } from "react";
import { Button } from "../../components/ui/button";
import { useComposerDraftStore } from "../../composerDraftStore";
import { saveLocalReview } from "./workingTraces";
import ReviewStatusBadge from "./ReviewStatusBadge";

const parseDecision = Schema.decodeSync(Schema.fromJsonString(Schema.Json));
const validateReview = Schema.decodeSync(TraceReviewSave);
const focusEditor = (node: HTMLElement | null) => {
  node?.focus();
};

function JsonView({ value }: { value: unknown }) {
  if (value == null || (Array.isArray(value) && !value.length))
    return (
      <p className="text-xs text-muted-foreground">
        <T>None recorded</T>
      </p>
    );
  return (
    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-xs">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

export default function LocalCardEditor({
  detail,
  threadRef,
  sourceId,
  cardWrite,
  onSaved,
  onPrevious,
  onNext,
}: {
  detail: TraceDetail;
  threadRef: ScopedThreadRef;
  sourceId: string;
  cardWrite: boolean;
  onSaved: (value: TraceReviewState) => void;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [review, setReview] = useState<TraceReviewState>(detail.summary);
  const [notes, setNotes] = useState(detail.summary.overlay?.notes ?? "");
  const [decision, setDecision] = useState(
    detail.summary.overlay?.editedDecision === null || !detail.summary.overlay
      ? ""
      : JSON.stringify(detail.summary.overlay.editedDecision, null, 2),
  );
  const [revisionPrompt, setRevisionPrompt] = useState(
    detail.summary.overlay?.revisionPrompt ?? "",
  );
  const [conflict, setConflict] = useState<TraceReviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [staged, setStaged] = useState(false);
  const [pendingStage, setPendingStage] = useState<string | null>(null);
  let editedDecision: Schema.Json | undefined;
  let valid = true;
  try {
    editedDecision = decision.trim() ? parseDecision(decision) : undefined;
    validateReview({
      threadId: threadRef.threadId,
      sourceId,
      cardId: detail.summary.id,
      expectedRevision: review.reviewRevision,
      status: "pending",
      notes,
      ...(editedDecision === undefined ? {} : { editedDecision }),
      revisionPrompt,
    });
  } catch {
    valid = false;
  }

  const save = async (status: TraceReviewStatus) => {
    if (!cardWrite || busy || conflict || !valid) return;
    setBusy(true);
    setError(false);
    try {
      const result = await saveLocalReview(threadRef.environmentId, {
        threadId: threadRef.threadId,
        sourceId,
        cardId: detail.summary.id,
        expectedRevision: review.reviewRevision,
        status,
        notes,
        revisionPrompt,
        ...(editedDecision === undefined ? {} : { editedDecision }),
      });
      if (result._tag === "Success") {
        if (result.value.kind === "conflict") setConflict(result.value.value);
        else {
          setReview(result.value.value);
          onSaved(result.value.value);
        }
      } else setError(true);
    } catch {
      setError(true);
    }
    setBusy(false);
  };
  const keyboard = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.repeat ||
      event.nativeEvent.isComposing
    )
      return;
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')
    )
      return;
    const key = event.key.toLowerCase();
    if (!["a", "r", "x", "j", "k"].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "j" && !busy) onNext?.();
    else if (key === "k" && !busy) onPrevious?.();
    else if (key === "a") void save("approved");
    else if (key === "r") void save("revise");
    else if (key === "x") void save("rejected");
  };
  const stagePrompt = async (prompt: string, mode: "check" | "append" | "replace") => {
    setStaged(false);
    try {
      const store = useComposerDraftStore.getState();
      const existing = store.getComposerDraft(threadRef)?.prompt ?? "";
      if (mode === "check" && existing.trim()) {
        setPendingStage(prompt);
        return;
      }
      store.setPrompt(
        threadRef,
        mode === "append" && existing.trim() ? `${existing}\n\n${prompt}` : prompt,
      );
      setPendingStage(null);
      setStaged(true);
    } catch {
      try {
        await navigator.clipboard.writeText(prompt);
        setStaged(true);
      } catch {
        setError(true);
      }
    }
  };
  const stage = async () => {
    if (!valid) return;
    const prompt = `Revise card ${detail.summary.trace_id.replace(/[\x00-\x1f\x7f]/g, " ")}. Current decision: ${JSON.stringify(editedDecision ?? detail.decision).slice(0, 2500)}. Reviewer notes: ${notes.slice(0, 2500) || "None"}. Return an updated structured decision; preserve verbatim evidence and the pre-reply cutoff.`;
    setRevisionPrompt(prompt);
    await stagePrompt(prompt, "check");
  };
  return (
    <section
      ref={focusEditor}
      tabIndex={0}
      onKeyDown={keyboard}
      aria-label={gt`Local card editor`}
      className="space-y-3 border-t border-border p-4 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="break-all text-sm font-medium">{detail.summary.trace_id}</h3>
        <ReviewStatusBadge status={review.overlay?.status ?? "pending"} />
      </div>
      {!cardWrite && (
        <p role="status" className="text-xs text-muted-foreground">
          <T>Read-only mode. Card writes are disabled.</T>
        </p>
      )}
      <div className="grid gap-4 @2xl:grid-cols-2">
        <div className="space-y-3">
          <h4 className="text-xs font-medium">
            <T>Pre-reply observations and verbatim quotes</T>
          </h4>
          <JsonView value={detail.observations} />
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">
              <T>Reveal post-cutoff outcome</T>
            </summary>
            <JsonView value={detail.outcome} />
            <JsonView value={detail.metadata} />
            <JsonView value={detail.provenance} />
          </details>
        </div>
        <div className="space-y-3">
          <h4 className="text-xs font-medium">
            <T>Decision / draft question</T>
          </h4>
          <p className="text-xs text-muted-foreground">
            {[detail.summary.competency, detail.summary.action, detail.summary.conflict]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <JsonView value={detail.decision} />
          <h4 className="text-xs font-medium">
            <T>Review Overlay</T>
          </h4>
          <label className="block space-y-1 text-xs">
            <span>
              <T>Review notes</T>
            </span>
            <textarea
              value={notes}
              maxLength={8000}
              readOnly={!cardWrite}
              onChange={(event) => setNotes(event.target.value)}
              className="min-h-20 w-full rounded-md border border-border bg-background p-2"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span>
              <T>Decision override (JSON)</T>
            </span>
            <textarea
              value={decision}
              maxLength={16000}
              readOnly={!cardWrite}
              onChange={(event) => setDecision(event.target.value)}
              className="min-h-24 w-full rounded-md border border-border bg-background p-2 font-mono"
            />
          </label>
          {!valid && (
            <p role="alert" className="text-xs text-destructive">
              <T>Enter valid JSON and bounded text without control characters.</T>
            </p>
          )}
          {conflict && (
            <div role="alert" className="space-y-2 rounded-md border border-border p-2 text-xs">
              <p>
                <T>This card changed. Reload the latest saved overlay before saving.</T>
              </p>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setReview(conflict);
                  setNotes(conflict.overlay?.notes ?? "");
                  setDecision(
                    conflict.overlay?.editedDecision == null
                      ? ""
                      : JSON.stringify(conflict.overlay.editedDecision, null, 2),
                  );
                  setRevisionPrompt(conflict.overlay?.revisionPrompt ?? "");
                  onSaved(conflict);
                  setConflict(null);
                }}
              >
                <T>Reload saved overlay</T>
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              <T>Review unavailable. Check the connection and write permissions.</T>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              disabled={!cardWrite || busy || !valid || conflict !== null}
              onClick={() => void save("approved")}
            >
              <T>Approve (a)</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={!cardWrite || busy || !valid || conflict !== null}
              onClick={() => void save("revise")}
            >
              <T>Revise (r)</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={!cardWrite || busy || !valid || conflict !== null}
              onClick={() => void save("rejected")}
            >
              <T>Reject (x)</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={!cardWrite || busy || !valid || conflict !== null}
              onClick={() => void save("pending")}
            >
              <T>Mark pending</T>
            </Button>
          </div>
          <Button size="xs" variant="outline" disabled={!valid} onClick={() => void stage()}>
            <T>Stage revision prompt</T>
          </Button>
          {pendingStage && (
            <div role="status" className="space-y-2 rounded-md border border-border p-2 text-xs">
              <p>
                <T>The composer has an unsent draft. Choose how to stage this prompt.</T>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void stagePrompt(pendingStage, "append")}
                >
                  <T>Append to draft</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void stagePrompt(pendingStage, "replace")}
                >
                  <T>Replace draft</T>
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setPendingStage(null)}>
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          )}
          {staged && (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Revision prompt staged. Review it before sending.</T>
            </p>
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="xs" variant="ghost" disabled={!onPrevious || busy} onClick={onPrevious}>
          <T>Previous (k)</T>
        </Button>
        <Button size="xs" variant="ghost" disabled={!onNext || busy} onClick={onNext}>
          <T>Next (j)</T>
        </Button>
      </div>
    </section>
  );
}
