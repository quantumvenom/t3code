import type { TraceResolution } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";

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

export function PrimeSetup() {
  return (
    <div className="space-y-2 text-xs text-muted-foreground" role="status">
      <p>
        <T>Configure Prime on the server with a read-only key and approved run IDs.</T>
      </p>
      <p>
        <T>Only approved runs appear here. Local datasets stay in your workspace.</T>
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
