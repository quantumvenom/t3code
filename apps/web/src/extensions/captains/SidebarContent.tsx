import { useAtom, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { Button } from "../../components/ui/button";
import { MessagesSquareIcon, PlusIcon } from "lucide-react";
import { lazy, memo, Suspense, useId, useState, type ComponentProps, type ReactNode } from "react";
import { SidebarContent as ThreadContent } from "../../components/ui/sidebar";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { captainsEnabled } from "../forkExtensions";
import { useForkExtensionGates } from "../serverGates";
import { CaptainsButton } from "./CaptainsButton";
import captainsMark from "./captains.svg?inline";

const loadPanel = () => import("./CaptainsPanel");
const CaptainsPanel = lazy(loadPanel);
export const creatingCaptainAtom = Atom.family((_environmentId: EnvironmentId) => Atom.make(false));

export function SidebarContent(props: ComponentProps<typeof ThreadContent>) {
  const threads = <ThreadContent {...props} />;
  return captainsEnabled ? <LocalSections>{threads}</LocalSections> : threads;
}

// The WSL board belongs to this host, independently of the currently displayed thread.
function LocalSections({ children }: { children: ReactNode }) {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const gates = useForkExtensionGates(environmentId);
  return (
    <SidebarSections environmentId={gates.captainsEnabled ? environmentId : null}>
      {children}
    </SidebarSections>
  );
}

function SidebarSections({
  environmentId,
  children,
}: {
  environmentId: EnvironmentId | null;
  children: ReactNode;
}) {
  const id = useId();
  const [collapsedThreads, setCollapsedThreads] = useState<EnvironmentId | null>(null);
  const threadsOpen = !environmentId || collapsedThreads !== environmentId;
  return (
    <>
      {environmentId && (
        <SectionNavigation
          id={id}
          environmentId={environmentId}
          key={environmentId}
          threadsOpen={threadsOpen}
          setCollapsedThreads={setCollapsedThreads}
        />
      )}
      {/* Preserve the thread search, selection and scroll position across section switches. */}
      <div id={id + "-threads"} className={threadsOpen ? "contents" : "hidden"}>
        {children}
      </div>
    </>
  );
}

// Thread rows change on every navigation. Keep them outside this boundary.
const SectionNavigation = memo(function SectionNavigation({
  id,
  environmentId,
  threadsOpen,
  setCollapsedThreads,
}: {
  id: string;
  environmentId: EnvironmentId;
  threadsOpen: boolean;
  setCollapsedThreads: (next: EnvironmentId | null) => void;
}) {
  const gt = useGT();
  // Keep the panel and its last snapshot in memory only after the first visit.
  const [open, setOpen] = useState<boolean | null>(null);
  const [creating, setCreating] = useAtom(creatingCaptainAtom(environmentId));
  return (
    <>
      <CaptainsButton
        action={
          <Button
            variant="ghost"
            size="icon-xs"
            title={gt`New Captain`}
            aria-label={gt`New Captain`}
            onClick={() => {
              setOpen(true);
              setCreating(true);
            }}
          >
            <PlusIcon />
          </Button>
        }
        label={gt`Captains`}
        controls={id + "-captains"}
        expanded={!!open}
        onClick={() => setOpen(!open)}
        icon={<img src={captainsMark} alt="" className="size-5" />}
      />
      <div
        id={id + "-captains"}
        className={
          open
            ? threadsOpen
              ? "flex min-h-0 max-h-[45%] flex-col"
              : "flex min-h-0 flex-1 flex-col"
            : "hidden"
        }
      >
        {open !== null && (
          <Suspense
            fallback={<div className="h-52" aria-label={gt`Opening Captains…`} aria-busy="true" />}
          >
            <CaptainsPanel
              environmentId={environmentId}
              open={open}
              creating={creating}
              onClose={() => setCreating(false)}
            />
          </Suspense>
        )}
      </div>
      <CaptainsButton
        label={gt`Threads`}
        controls={id + "-threads"}
        expanded={threadsOpen}
        onClick={() => setCollapsedThreads(threadsOpen ? environmentId : null)}
        icon={<MessagesSquareIcon className="size-[17px]" />}
      />
      {!threadsOpen && !open && <div className="flex-1" />}
    </>
  );
});
