// oxlint-disable effecttsgo/node-builtin-import -- workspace-owned atomic overlay storage with pinned filesystem identities.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import {
  TraceReviewConflict,
  TraceReviewOverlay,
  TraceReviewSave,
  TracesUnavailable,
  type TraceReviewState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { tracesCardWriteEnabled } from "./cardWriteGate.ts";

const invalid = (): never => {
  throw new TracesUnavailable({ reason: "invalid_request" });
};
const sha256 = (bytes: string | Buffer) =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const decodeOverlay = Schema.decodeUnknownSync(TraceReviewOverlay);
const decodeSave = Schema.decodeUnknownSync(TraceReviewSave);
const absent: TraceReviewState = { overlay: null, reviewRevision: null };
const identity = (a: NodeFS.Stats, b: NodeFS.Stats) =>
  a.dev === b.dev && a.ino === b.ino && a.mode === b.mode;
const unchanged = (a: NodeFS.Stats, b: NodeFS.Stats) =>
  identity(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  return JSON.stringify(value);
};
interface DirectoryPin {
  path: string;
  info: NodeFS.Stats;
}
async function verify(pins: ReadonlyArray<DirectoryPin>) {
  for (const pin of pins) {
    const info = await NodeFSP.lstat(pin.path);
    if (
      info.isSymbolicLink() ||
      !info.isDirectory() ||
      !identity(pin.info, info) ||
      (await NodeFSP.realpath(pin.path)) !== pin.path
    )
      invalid();
  }
}
async function directories(workspace: string, sourceId: string, create: boolean) {
  if (!/^[a-f0-9]{32}$/.test(sourceId)) invalid();
  const root = await NodeFSP.realpath(workspace);
  const paths = [
    root,
    NodePath.join(root, ".t3"),
    NodePath.join(root, ".t3", "trace-review"),
    NodePath.join(root, ".t3", "trace-review", sourceId),
  ];
  const pins: DirectoryPin[] = [];
  // Inspect every existing component before creating any missing directory.
  for (const path of paths) {
    try {
      const info = await NodeFSP.lstat(path);
      if (info.isSymbolicLink() || !info.isDirectory() || (await NodeFSP.realpath(path)) !== path)
        invalid();
      pins.push({ path, info });
    } catch (error) {
      if (!missing(error)) throw error;
      break;
    }
  }
  if (pins.length < paths.length && !create) return null;
  while (pins.length < paths.length) {
    await verify(pins);
    const path = paths[pins.length]!;
    try {
      await NodeFSP.mkdir(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    pins.push({ path, info: await NodeFSP.lstat(path) });
    await verify(pins);
  }
  await verify(pins);
  return pins;
}
function overlayFile(pins: ReadonlyArray<DirectoryPin>, cardId: string) {
  if (!/^[A-Za-z0-9_-]{1,2048}$/.test(cardId)) invalid();
  return NodePath.join(pins.at(-1)!.path, `${sha256(cardId)}.json`);
}
async function readFile(
  pins: ReadonlyArray<DirectoryPin>,
  file: string,
): Promise<TraceReviewState> {
  await verify(pins);
  let before: NodeFS.Stats;
  try {
    before = await NodeFSP.lstat(file);
  } catch (error) {
    if (missing(error)) return absent;
    throw error;
  }
  if (before.isSymbolicLink() || !before.isFile() || before.nlink !== 1 || before.size > 48000)
    invalid();
  if ((await NodeFSP.realpath(file)) !== file) invalid();
  const handle = await NodeFSP.open(file, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW);
  try {
    if (!unchanged(before, await handle.stat())) invalid();
    const bytes = Buffer.alloc(before.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    await verify(pins);
    if (
      bytesRead !== before.size ||
      !unchanged(before, await handle.stat()) ||
      !unchanged(before, await NodeFSP.lstat(file)) ||
      (await NodeFSP.realpath(file)) !== file
    )
      invalid();
    const content = bytes.subarray(0, bytesRead);
    const overlay = decodeOverlay(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content)),
      { onExcessProperty: "error" },
    );
    return { overlay, reviewRevision: sha256(content) };
  } finally {
    await handle.close();
  }
}
export async function readReview(workspace: string, sourceId: string, cardId: string) {
  const pins = await directories(workspace, sourceId, false);
  return pins === null ? absent : readFile(pins, overlayFile(pins, cardId));
}
const inside = (root: string, target: string) => {
  const relative = NodePath.relative(root, target);
  return (
    relative !== ".." && !relative.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relative)
  );
};
async function canonicalConfigured(target: string): Promise<string> {
  const resolved = NodePath.resolve(target);
  const tail: string[] = [];
  let cursor = resolved;
  for (;;) {
    try {
      const real = await NodeFSP.realpath(cursor);
      return tail.length ? NodePath.join(real, ...tail.reverse()) : real;
    } catch (error) {
      if (!missing(error)) invalid();
      const parent = NodePath.dirname(cursor);
      if (parent === cursor) return resolved;
      tail.push(NodePath.basename(cursor));
      cursor = parent;
    }
  }
}

async function protectDatasets(
  root: string,
  protectedRoots: ReadonlyArray<string>,
  configuredRoots: ReadonlyArray<string> = [],
) {
  const control = NodePath.join(root, ".t3");
  for (const dataset of protectedRoots) {
    if ((await NodeFSP.realpath(dataset)) !== dataset) invalid();
    if (inside(dataset, control) || inside(control, dataset)) invalid();
  }
  for (const configured of configuredRoots) {
    const resolved = NodePath.resolve(configured);
    if (inside(resolved, control) || inside(control, resolved)) invalid();
    const canonical = await canonicalConfigured(resolved);
    if (inside(canonical, control) || inside(control, canonical)) invalid();
  }
}
async function commitLock(pins: ReadonlyArray<DirectoryPin>, target: string, signal: AbortSignal) {
  const path = target + ".lock";
  for (let attempt = 0; attempt < 80; attempt++) {
    assertWrite();
    signal.throwIfAborted();
    await verify(pins);
    let handle: NodeFSP.FileHandle;
    try {
      handle = await NodeFSP.open(path, "wx+", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const live = await NodeFSP.lstat(path).catch((cause: unknown) => {
        if (missing(cause)) return null;
        throw cause;
      });
      if (live && (live.isSymbolicLink() || !live.isFile() || live.nlink !== 1)) invalid();
      // Never age-steal an abandoned lock: a paused live writer or a reused PID is indistinguishable.
      await NodeTimersPromises.setTimeout(Math.min(10 * 2 ** attempt, 100), undefined, { signal });
      continue;
    }
    let opened: NodeFS.Stats | undefined;
    const check = async () => {
      await verify(pins);
      const live = await NodeFSP.lstat(path);
      if (
        !opened ||
        !opened.isFile() ||
        opened.nlink !== 1 ||
        live.isSymbolicLink() ||
        live.nlink !== 1 ||
        !identity(opened, await handle.stat()) ||
        !identity(opened, live) ||
        (await NodeFSP.realpath(path)) !== path
      )
        invalid();
    };
    const release = async () => {
      try {
        await check();
        await NodeFSP.unlink(path);
      } catch {
        /* Changed ownership: never remove another writer's lock. */
      } finally {
        await handle.close();
      }
    };
    try {
      opened = await handle.stat();
      await check();
      return { check, release };
    } catch (error) {
      await release();
      throw error;
    }
  }
  throw new TracesUnavailable({ reason: "unavailable" });
}
function assertWrite() {
  if (!tracesCardWriteEnabled()) throw new TracesUnavailable({ reason: "disabled" });
}
export async function saveReview(
  workspace: string,
  protectedRoots: ReadonlyArray<string>,
  input: TraceReviewSave,
  signal: AbortSignal,
  configuredRoots: ReadonlyArray<string> = [],
) {
  assertWrite();
  const payload = decodeSave(input, { onExcessProperty: "error" });
  signal.throwIfAborted();
  const root = await NodeFSP.realpath(workspace);
  await protectDatasets(root, protectedRoots, configuredRoots);
  const pinned = await directories(root, payload.sourceId, true);
  if (!pinned) return invalid();
  const target = overlayFile(pinned, payload.cardId);
  // wx is the kernel's cross-process lock authority on both platforms. On Windows its open child
  // handle pins sourceDir/ancestors across the commit window; initial directory creation and final
  // unlink remain userland Node.js pathname operations under the server OS user boundary.
  const lock = await commitLock(pinned, target, signal);
  try {
    assertWrite();
    signal.throwIfAborted();
    await lock.check();
    const current = await readFile(pinned, target);
    const checkRevision = (value: TraceReviewState) => {
      if (payload.expectedRevision !== value.reviewRevision)
        throw new TraceReviewConflict({
          currentRevision: value.reviewRevision,
          currentOverlay: value.overlay,
        });
    };
    checkRevision(current);
    const overlay = decodeOverlay({
      status: payload.status,
      notes: payload.notes ?? "",
      editedDecision: payload.editedDecision ?? null,
      revisionPrompt: payload.revisionPrompt ?? "",
      updatedAt: DateTime.formatIso(DateTime.nowUnsafe()),
    });
    const bytes = canonicalJson(overlay);
    const temporary = NodePath.join(pinned.at(-1)!.path, `.${NodeCrypto.randomUUID()}.tmp`);
    await lock.check();
    const handle = await NodeFSP.open(temporary, "wx+", 0o600);
    let closed = false;
    let opened: NodeFS.Stats | undefined;
    try {
      opened = await handle.stat();
      const original = opened;
      const verifyTemporary = async () => {
        await lock.check();
        const live = await NodeFSP.lstat(temporary);
        if (
          !original.isFile() ||
          original.nlink !== 1 ||
          live.isSymbolicLink() ||
          !identity(original, await handle.stat()) ||
          !identity(original, live) ||
          (await NodeFSP.realpath(temporary)) !== temporary
        )
          invalid();
      };
      await verifyTemporary();
      assertWrite();
      signal.throwIfAborted();
      await handle.writeFile(bytes, "utf8");
      await handle.sync();
      await verifyTemporary();
      await handle.close();
      closed = true;
      checkRevision(await readFile(pinned, target));
      assertWrite();
      signal.throwIfAborted();
      await lock.check();
      const temporaryInfo = await NodeFSP.lstat(temporary);
      if (!identity(opened, temporaryInfo) || temporaryInfo.isSymbolicLink()) invalid();
      if (payload.expectedRevision === null) {
        // Atomic no-replace publication: even a writer bypassing the lock cannot be clobbered.
        try {
          await NodeFSP.link(temporary, target);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          checkRevision(await readFile(pinned, target));
          return invalid();
        }
        await lock.check();
        await NodeFSP.unlink(temporary);
      } else await NodeFSP.rename(temporary, target);
      await lock.check();
      const saved = await readFile(pinned, target);
      if (saved.reviewRevision !== sha256(bytes)) invalid();
      return saved;
    } finally {
      if (!closed) await handle.close();
      // A swapped parent is never followed even for cleanup.
      try {
        await lock.check();
        const live = await NodeFSP.lstat(temporary);
        if (opened && identity(opened, live) && !live.isSymbolicLink())
          await NodeFSP.unlink(temporary);
      } catch {
        /* missing temp or changed ownership: leave it untouched */
      }
    }
  } finally {
    await lock.release();
  }
}
