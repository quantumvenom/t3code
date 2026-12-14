import { useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import { lazy, Suspense, type ReactNode } from "react";
import { SidebarInset } from "../../components/ui/sidebar";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { captainsEnabled } from "../forkExtensions";
import { useForkExtensionGates } from "../serverGates";

const Chat = lazy(() => import("./Captains"));

export function useCaptainId() {
  return useLocation({
    select: ({ pathname, hash }) =>
      pathname === "/"
        ? (/^captain\/(agk-controller|accounting|procurement|maintenance|p-[0-9a-f]{12})$/.exec(
            hash,
          )?.[1] ?? null)
        : null,
  });
}

export function CaptainLanding({ fallback }: { fallback: ReactNode }) {
  const id = useCaptainId();
  return captainsEnabled && id ? <LocalCaptain id={id} fallback={fallback} /> : fallback;
}

function LocalCaptain({ id, fallback }: { id: string; fallback: ReactNode }) {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const gates = useForkExtensionGates(environmentId);
  const loading = <SidebarInset className="h-dvh" aria-busy="true" />;
  if (!environmentId || !gates.resolved) return gates.failed ? fallback : loading;
  if (!gates.captainsEnabled) return fallback;
  return (
    <Suspense fallback={loading}>
      <Chat key={environmentId + "/" + id} profileId={id} environmentId={environmentId} />
    </Suspense>
  );
}
