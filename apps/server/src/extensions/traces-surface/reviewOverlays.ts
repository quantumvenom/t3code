// @effect-diagnostics nodeBuiltinImport:off - workspace-owned atomic overlay storage with pinned filesystem identities.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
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
const writers = new Map<string, Promise<void>>();
async function serialized<A>(key: string, run: () => Promise<A>): Promise<A> {
  const previous = writers.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  writers.set(key, current);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (writers.get(key) === current) writers.delete(key);
  }
}
function assertWrite() {
  if (!tracesCardWriteEnabled()) throw new TracesUnavailable({ reason: "disabled" });
}
export async function saveReview(workspace: string, input: TraceReviewSave, signal: AbortSignal) {
  assertWrite();
  const payload = decodeSave(input, { onExcessProperty: "error" });
  const root = await NodeFSP.realpath(workspace);
  const key = `${root}\0${payload.sourceId}\0${sha256(payload.cardId)}`;
  return serialized(key, async () => {
    assertWrite();
    signal.throwIfAborted();
    let pins = await directories(root, payload.sourceId, false);
    const current = pins ? await readFile(pins, overlayFile(pins, payload.cardId)) : absent;
    const checkRevision = (value: TraceReviewState) => {
      if (payload.expectedRevision !== value.reviewRevision)
        throw new TraceReviewConflict({
          currentRevision: value.reviewRevision,
          currentOverlay: value.overlay,
        });
    };
    checkRevision(current);
    pins ??= await directories(root, payload.sourceId, true);
    if (!pins) return invalid();
    const pinned = pins;
    const target = overlayFile(pinned, payload.cardId);
    const overlay = decodeOverlay({
      status: payload.status,
      notes: payload.notes ?? "",
      editedDecision: payload.editedDecision ?? null,
      revisionPrompt: payload.revisionPrompt ?? "",
      updatedAt: DateTime.formatIso(DateTime.nowUnsafe()),
    });
    const bytes = canonicalJson(overlay);
    const temporary = NodePath.join(pinned.at(-1)!.path, `.${NodeCrypto.randomUUID()}.tmp`);
    await verify(pinned);
    const handle = await NodeFSP.open(temporary, "wx+", 0o600);
    let closed = false;
    try {
      const opened = await handle.stat();
      const verifyTemporary = async () => {
        await verify(pinned);
        const live = await NodeFSP.lstat(temporary);
        if (
          !opened.isFile() ||
          opened.nlink !== 1 ||
          live.isSymbolicLink() ||
          !identity(opened, await handle.stat()) ||
          !identity(opened, live) ||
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
      await verify(pinned);
      const temporaryInfo = await NodeFSP.lstat(temporary);
      if (!identity(opened, temporaryInfo) || temporaryInfo.isSymbolicLink()) invalid();
      await NodeFSP.rename(temporary, target);
      const saved = await readFile(pinned, target);
      if (saved.reviewRevision !== sha256(bytes)) invalid();
      return saved;
    } finally {
      if (!closed) await handle.close();
      // A swapped parent is never followed even for cleanup.
      try {
        await verify(pinned);
        await NodeFSP.unlink(temporary);
      } catch {
        /* missing temp or changed ownership: leave it untouched */
      }
    }
  });
}
