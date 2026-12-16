import { useAtomValue } from "@effect/atom-react";
import type {
  CaptainBoard,
  CaptainProfile,
  CaptainRequest,
  EnvironmentId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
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
  const summary = useAtomValue(summaries(environmentId));
  const [snapshot, setSnapshot] = useState<CaptainBoard | null>(null);
  const board = profileId ? (snapshot ?? summary?.board ?? null) : (summary?.board ?? null);
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState(false);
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
    const isPoll = input.action === "pollChat";
    const isChatControl = input.action === "sendChat" || input.action === "stopChat";
    const read = input.action === "list" || isPoll;
    if (busy.current === "write" || (busy.current && read && !preempt)) return false;
    const version = nextVersion(environmentId);
    sequence.current = version;
    busy.current = read ? "read" : "write";
    if (!read && !isChatControl) setWriting(true);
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
        if (!isChatControl) notifyCommittedWrite(environmentId);
      }
      return !read && !!next;
    }
    busy.current = null;
    if (!read && !isChatControl) setWriting(false);
    setFailed(!next);
    if (!next) return false;
    checked.current = Date.now();
    if (profileId) {
      setSnapshot(next);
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
    return true;
  }

  function refresh(preempt = false) {
    return request(
      {
        action: "list",
        ...(profileId ? { profileId } : {}),
      },
      preempt,
    );
  }

  const chatStreaming = !!profileId && board?.conversation?.activeTurn?.status === "running";
  const pollStream = useEffectEvent(() => {
    if (!profileId || document.hidden || !visible || failed || writing) return;
    void request({ action: "pollChat", profileId });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- poll live Hermes chat stream deltas while a turn is running.
  useEffect(() => {
    if (!visible || !poll || !chatStreaming || failed || writing) return;
    const timer = window.setInterval(() => pollStream(), 350);
    return () => window.clearInterval(timer);
  }, [visible, poll, chatStreaming, failed, writing]);

  const reload = useEffectEvent(() => {
    if (
      !document.hidden &&
      visible &&
      (failed || !checked.current || Date.now() - checked.current >= 15000)
    )
      void refresh();
  });

  const onCommittedWrite = useEffectEvent(() => {
    checked.current = 0;
    if (visible && !document.hidden && busy.current !== "write") void refresh(true);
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
    if (!document.hidden && visible && failed && !writing) void refresh();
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load board snapshot when the Captains view becomes visible.
  useEffect(() => {
    if (visible) reload();
  }, [visible]);

  return { board, request, refresh, writing, failed };
}
export type BoardRequest = ReturnType<typeof useBoard>["request"];
