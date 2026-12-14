import { useAtomValue } from "@effect/atom-react";
import type { CaptainBoard, CaptainRequest, EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { requestCaptains } from "./commands";

const summaries = Atom.family((_id: EnvironmentId) => Atom.make<CaptainBoard | null>(null));

export function useBoard(
  environmentId: EnvironmentId,
  visible: boolean,
  poll: boolean,
  profileId?: string,
) {
  const gt = useGT();
  const summary = useAtomValue(summaries(environmentId));
  const [snapshot, setSnapshot] = useState<CaptainBoard | null>(null);
  const board = profileId ? snapshot : summary;
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [before, setBefore] = useState<string>();
  const sequence = useRef(0);
  const busy = useRef<"read" | "write" | null>(null);
  const checked = useRef(0);

  async function request(input: CaptainRequest) {
    const read = input.action === "list";
    if (busy.current === "write" || (busy.current && read)) return false;
    const version = ++sequence.current;
    busy.current = read ? "read" : "write";
    if (!read) setWriting(true);
    const next = await requestCaptains(environmentId, input).catch(() => null);
    if (version !== sequence.current) return false;
    busy.current = null;
    setWriting(false);
    setFailed(!next);
    if (!next) return false;
    checked.current = Date.now();
    if (profileId) {
      setSnapshot(next);
      setBefore(input.action === "list" ? input.before : undefined);
    }
    if (!profileId || !read || next.conversation?.profileId === profileId) {
      appAtomRegistry.set(summaries(environmentId), { ...next, conversation: null, detail: null });
    }
    if (read && board && !document.hidden) {
      const changed = next.jobs.find(
        (job) =>
          (!profileId || job.profileId === profileId) &&
          (job.status === "done" || job.status === "blocked") &&
          board.jobs.some((old) => old.id === job.id && old.status !== job.status),
      );
      const owner = next.profiles.find((p) => p.id === changed?.profileId);
      if (owner?.notifications && changed)
        toastManager.add({
          type: "info",
          title: owner.name,
          description: changed.status === "done" ? gt`Completed` : gt`Needs input`,
        });
    }
    return true;
  }
  function refresh(cursor?: string) {
    return request({
      action: "list",
      ...(profileId ? { profileId } : {}),
      ...(cursor ? { before: cursor } : {}),
    });
  }
  const active =
    !!board?.online &&
    board.jobs.some(
      (job) =>
        (!profileId || profileId === job.profileId) &&
        ["ready", "running", "todo", "review", "scheduled"].includes(job.status),
    );
  const shouldPoll = visible && poll && !failed && !writing && active;
  const reload = useEffectEvent((force: boolean) => {
    if (
      !document.hidden &&
      visible &&
      (force || !checked.current || Date.now() - checked.current >= 15000)
    )
      void refresh(before);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read on explicit expansion or view mount, and own one interval only for visible work.
  useEffect(() => {
    if (!visible || (!shouldPoll && !document.hidden)) return;
    let timer: number | undefined;
    function stop() {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    }
    function sync() {
      stop();
      if (document.hidden) return;
      if (shouldPoll || !checked.current) reload(shouldPoll);
      if (shouldPoll) timer = window.setInterval(() => reload(true), 10000);
    }
    if (!document.hidden && shouldPoll) timer = window.setInterval(() => reload(true), 10000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [visible, shouldPoll]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the surface is distinct from an active job starting or finishing.
  useEffect(() => {
    if (visible) reload(false);
  }, [visible]);
  return { board, request, refresh, writing, failed, before };
}
export type BoardRequest = ReturnType<typeof useBoard>["request"];
