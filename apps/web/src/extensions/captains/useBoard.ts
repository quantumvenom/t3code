import { useAtomValue } from "@effect/atom-react";
import type {
  CaptainBoard,
  CaptainProfile,
  CaptainRequest,
  EnvironmentId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { requestCaptains } from "./commands";

const versions = new Map<EnvironmentId, number>();
function nextVersion(environmentId: EnvironmentId) {
  const version = (versions.get(environmentId) ?? 0) + 1;
  versions.set(environmentId, version);
  return version;
}

const summaries = Atom.family((_id: EnvironmentId) =>
  Atom.make<{ version: number; board: CaptainBoard } | null>(null),
);
const profileCachePrefix = "t3-captains-profiles:";
function isCachedProfile(value: unknown): value is CaptainProfile {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const dm = row.defaultModel as Record<string, unknown> | undefined;
  return (
    typeof row.id === "string" &&
    typeof row.name === "string" &&
    (row.role === "accounting" || row.role === "procurement" || row.role === "maintenance") &&
    typeof row.revision === "number" &&
    (row.avatar === null ||
      (typeof row.avatar === "string" &&
        /^data:image\/(?:jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(row.avatar))) &&
    Array.isArray(row.skills) &&
    !!dm &&
    typeof dm === "object" &&
    typeof dm.provider === "string" &&
    typeof dm.model === "string" &&
    typeof dm.effort === "string" &&
    Array.isArray(row.authorizedSubagents) &&
    (row.hermesProfile === undefined ||
      row.hermesProfile === null ||
      typeof row.hermesProfile === "string")
  );
}
export function readCachedProfiles(
  environmentId?: EnvironmentId,
): readonly CaptainProfile[] | null {
  if (!environmentId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(profileCachePrefix + environmentId);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every(isCachedProfile)) return null;
    return parsed;
  } catch {
    return null;
  }
}
function writeCachedProfiles(environmentId: EnvironmentId, profiles: readonly CaptainProfile[]) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(profileCachePrefix + environmentId, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}
const writeListeners = new Map<EnvironmentId, Set<() => void>>();
function notifyCommittedWrite(environmentId: EnvironmentId) {
  for (const listener of writeListeners.get(environmentId) ?? []) listener();
}

function createDraft(text: string) {
  let id: string | undefined;
  return { text, requestId: () => (id ??= randomUUID()) };
}

// Profile IDs and assignment UUIDs have disjoint formats. Keep only nonempty drafts.
const drafts = Atom.family((_id: EnvironmentId) =>
  Atom.make<ReadonlyMap<string, ReturnType<typeof createDraft>>>(new Map()).pipe(Atom.keepAlive),
);

export function useDraft(environmentId: EnvironmentId, key: string) {
  const atom = drafts(environmentId);
  const draft = useAtomValue(atom, (values) => values.get(key));
  function change(text: string) {
    const next = new Map(appAtomRegistry.get(atom));
    if (text) next.set(key, createDraft(text));
    else next.delete(key);
    appAtomRegistry.set(atom, next);
  }
  function confirm() {
    if (draft && appAtomRegistry.get(atom).get(key) === draft) change("");
  }
  return { draft, change, confirm };
}

export function useBoard(
  environmentId: EnvironmentId,
  visible: boolean,
  poll: boolean,
  profileId?: string,
) {
  const gt = useGT();
  const summary = useAtomValue(summaries(environmentId));
  const [snapshot, setSnapshot] = useState<CaptainBoard | null>(null);
  const board = profileId ? (snapshot ?? summary?.board ?? null) : (summary?.board ?? null);
  const editing = useAtomValue(
    drafts(environmentId),
    (values) =>
      !!profileId &&
      (values.has(profileId) ||
        values.has(`${profileId}:crew`) ||
        !!snapshot?.conversation?.entries.some(
          (entry) => entry.status === "blocked" && values.has(entry.id),
        )),
  );
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [before, setBefore] = useState<string>();
  const sequence = useRef(0);
  const busy = useRef<"read" | "write" | null>(null);
  const checked = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire pending reads before a different view can publish its board.
  useLayoutEffect(
    () => () => {
      sequence.current = 0;
      busy.current = null;
    },
    [],
  );

  async function request(input: CaptainRequest, preempt = false) {
    const read = input.action === "list";
    if (busy.current === "write" || (busy.current && read && !preempt)) return false;
    const version = nextVersion(environmentId);
    sequence.current = version;
    busy.current = read ? "read" : "write";
    if (!read) setWriting(true);
    const next = await requestCaptains(environmentId, input).catch(() => null);
    if (version !== sequence.current) {
      if (!read && next) {
        const shared = summaries(environmentId);
        if (version >= (appAtomRegistry.get(shared)?.version ?? 0)) {
          appAtomRegistry.set(shared, {
            version,
            board: { ...next, conversation: null, detail: null },
          });
          writeCachedProfiles(environmentId, next.profiles);
        }
        notifyCommittedWrite(environmentId);
      }
      return !read && !!next;
    }
    busy.current = null;
    setWriting(false);
    setFailed(!next);
    if (!next) return false;
    checked.current = Date.now();
    if (profileId) {
      setSnapshot(next);
      setBefore(input.action === "list" ? input.before : undefined);
    }
    if (next.timerCleanupFailed) {
      toastManager.add({
        type: "warning",
        title: gt`Couldn’t confirm the Ubuntu timer stopped.`,
        description: gt`Your changes were saved. Check t3-captains.timer in Ubuntu or retry from Automations.`,
      });
    }
    const shared = summaries(environmentId);
    if (version < (appAtomRegistry.get(shared)?.version ?? 0)) return true;
    if (!profileId || !read || next.conversation?.profileId === profileId) {
      appAtomRegistry.set(shared, {
        version,
        board: { ...next, conversation: null, detail: null },
      });
      writeCachedProfiles(environmentId, next.profiles);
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
  function refresh(cursor?: string, preempt = false) {
    return request(
      {
        action: "list",
        ...(profileId ? { profileId } : {}),
        ...(cursor ? { before: cursor } : {}),
      },
      preempt,
    );
  }
  const active =
    !!board?.online &&
    board.jobs.some(
      (job) =>
        (!profileId || profileId === job.profileId) &&
        ["ready", "running", "todo", "review", "scheduled"].includes(job.status),
    );
  const shouldPoll = visible && poll && !editing && !failed && !writing && active;
  const reload = useEffectEvent((force: boolean) => {
    if (
      !document.hidden &&
      visible &&
      (!force || shouldPoll) &&
      (force || failed || !checked.current || Date.now() - checked.current >= 15000)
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
  const onCommittedWrite = useEffectEvent(() => {
    checked.current = 0;
    if (visible && !document.hidden && busy.current !== "write") void refresh(before, true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to committed cross-mount writes so visible views refresh immediately and hidden views refresh on reveal.
  useEffect(() => {
    const listeners = writeListeners.get(environmentId) ?? new Set<() => void>();
    writeListeners.set(environmentId, listeners);
    const listener = () => onCommittedWrite();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) writeListeners.delete(environmentId);
    };
  }, [environmentId]);
  const retryUnavailable = useEffectEvent(() => {
    if (!document.hidden && visible && failed && !writing) void refresh(before);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- briefly auto-recover from cold WSL startup failures while visible.
  useEffect(() => {
    if (!failed || !visible || writing) return;
    const delays = [2500, 5000, 10000];
    let attempt = 0;
    let timer: number | undefined;
    function schedule() {
      if (document.hidden || attempt >= delays.length) return;
      timer = window.setTimeout(() => {
        attempt += 1;
        retryUnavailable();
        schedule();
      }, delays[attempt]);
    }
    function onVisibility() {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      if (!document.hidden) {
        retryUnavailable();
        schedule();
      }
    }
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [failed, visible, writing]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the surface is distinct from an active job starting or finishing.
  useEffect(() => {
    if (visible) reload(false);
  }, [visible]);
  return { board, request, refresh, writing, failed, before };
}
export type BoardRequest = ReturnType<typeof useBoard>["request"];
