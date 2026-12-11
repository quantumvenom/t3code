import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, TraceResolution } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { DialogAction, DialogClose, DialogFooter, DialogPanel } from "../../components/ui/dialog";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { openTraces } from "./index";
import { useTraceView } from "./traceView";
import { capabilitiesQuery, resolutionQuery } from "./workingTraces";

export function DatasetPicker({
  resolution,
  selection,
  onChange,
}: {
  resolution: TraceResolution;
  selection: string | null;
  onChange: (name: string | null) => void;
}) {
  const gt = useGT();
  const source = resolution.sources.find(
    (entry) => entry.name === (selection ?? resolution.active),
  );
  return (
    <div className="space-y-2">
      {resolution.sources.length > 0 && (
        <Select value={source?.name ?? null} onValueChange={onChange}>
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
      )}
      {resolution.diagnostic && (
        <p className="text-xs text-muted-foreground" role="status">
          {resolution.diagnostic}
        </p>
      )}
    </div>
  );
}

function DatasetSettings({
  threadRef,
  selection,
  onChange,
}: {
  threadRef: ScopedThreadRef;
  selection: string | null;
  onChange: (name: string | null) => void;
}) {
  const result = useAtomValue(
    resolutionQuery({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  if (AsyncResult.isSuccess(result))
    return <DatasetPicker resolution={result.value} selection={selection} onChange={onChange} />;
  return (
    <p className="text-xs text-muted-foreground" role="status">
      {AsyncResult.isFailure(result) ? (
        <T>
          Dataset unavailable. Locate the folder or repair this pointer on its owning environment.
        </T>
      ) : (
        <T>Loading traces…</T>
      )}
    </p>
  );
}

export function PrimeSetup() {
  return (
    <div className="space-y-2 text-xs text-muted-foreground" role="status">
      <p>
        <T>Configure Prime on the server with a read-only key and approved run IDs.</T>
      </p>
      <code className="block break-all leading-5" dir="ltr">
        {"T3_FORK_TRACES_PRIME_ENABLED=on"}
        <br />
        {"T3_FORK_TRACES_PRIME_ALLOWED_RUNS"}
        <br />
        {"PRIME_API_KEY"}
      </code>
    </div>
  );
}

export default function TraceSettings({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const [view, setView] = useTraceView(threadRef);
  const [choice, setChoice] = useState(view);
  const result = useAtomValue(
    capabilitiesQuery({ environmentId: threadRef.environmentId, input: {} }),
  );
  const capabilities = AsyncResult.isSuccess(result) ? result.value : null;
  const options = [
    {
      id: "native",
      label: gt`Orchestration`,
      detail: gt`Native thread and delegated task history`,
    },
    {
      id: "local",
      label: gt`Working datasets`,
      detail: capabilities?.cardWrite
        ? gt`Review cards and save notes locally.`
        : gt`Review cards in this workspace.`,
    },
    {
      id: "prime",
      label: gt`Prime Traces`,
      detail:
        capabilities?.primeConfigured === false
          ? gt`Not configured`
          : gt`View approved Prime Intellect runs in read-only mode.`,
    },
  ] as const;
  return (
    <>
      <DialogPanel>
        <RadioGroup
          aria-label={gt`Traces`}
          value={choice.source}
          onValueChange={(source) => {
            if (source === "native" || source === "local" || source === "prime")
              setChoice({ ...choice, source });
          }}
        >
          {options.map(({ id, label, detail }) => (
            <label
              key={id}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 hover:bg-accent has-[[data-checked]]:border-foreground/40 has-[[data-checked]]:bg-accent/60"
            >
              <Radio value={id} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">{detail}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
        {choice.source === "local" && (
          <DatasetSettings
            threadRef={threadRef}
            selection={choice.dataset}
            onChange={(dataset) => setChoice({ ...choice, dataset })}
          />
        )}
        {choice.source === "prime" && capabilities?.primeConfigured === false && <PrimeSetup />}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>
          <T>Cancel</T>
        </DialogClose>
        <DialogClose
          render={
            <DialogAction
              onClick={() => {
                setView(choice);
                openTraces(threadRef);
              }}
            />
          }
        >
          <T>Open traces</T>
        </DialogClose>
      </DialogFooter>
    </>
  );
}
