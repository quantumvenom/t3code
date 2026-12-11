import { useAtom } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

type TraceView = {
  readonly source: "native" | "local" | "prime";
  readonly dataset: string | null;
};

// Keep the choice through the handoff from the dialog to the lazy panel, never across workspaces.
const views = Atom.family((_key: string) =>
  Atom.make<TraceView>({ source: "native", dataset: null }).pipe(Atom.setIdleTTL(300_000)),
);

export function useTraceView(threadRef: ScopedThreadRef) {
  return useAtom(views(scopedThreadKey(threadRef)));
}
