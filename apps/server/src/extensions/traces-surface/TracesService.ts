// oxlint-disable effecttsgo/node-builtin-import -- bounded handle-based reads and canonical filesystem identity checks.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parseTree, type Node as JsonNode } from "jsonc-parser";
import {
  TracePointerRegistry,
  TraceReviewConflict,
  TraceReviewSave,
  type TraceReviewState,
  TracesUnavailable,
  type TraceResolution,
  type TracePage,
  type TraceDetail,
  type TraceSource,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { forkExtensions } from "../forkExtensions.ts";
import { tracesCardWriteEnabled } from "./cardWriteGate.ts";
import { traceDetail } from "./traceRows.ts";
import { readReview, saveReview } from "./reviewOverlays.ts";

export const TRACE_READ_LIMITS = {
  registryBytes: 64 * 1024,
  lineBytes: 64 * 1024,
  requestBytes: 8 * 1024 * 1024,
  entries: 2048,
  pageSize: 50,
  depth: 4,
} as const;
const decodeRegistry = Schema.decodeUnknownSync(TracePointerRegistry);
const decodeReviewSave = Schema.decodeSync(TraceReviewSave);
const isReviewConflict = Schema.is(TraceReviewConflict);
const isJson = Schema.is(Schema.Json);
const isTracesUnavailable = Schema.is(TracesUnavailable);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const digest = (value: string | Buffer) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, 32);
const inside = (root: string, target: string) => {
  const relative = NodePath.relative(root, target);
  return (
    relative !== ".." && !relative.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relative)
  );
};
const fail = (reason: TracesUnavailable["reason"]): never => {
  throw new TracesUnavailable({ reason });
};
const assertEnabled = () => {
  if (!forkExtensions().tracesSurfaceEnabled) fail("disabled");
};
const safePath = (value: string) => {
  if (/[\x00-\x1f\x7f]/.test(value) || value.includes("://")) fail("invalid_request");
};
// Read authorization is independent of any future card/overlay write permission.
const localPath = (path: string) => !/^[\\/]{2}/.test(path) && !path.includes("://");
const configuredRoots = () => {
  try {
    const value: unknown = JSON.parse(process.env.T3_FORK_TRACES_ALLOWED_ROOTS ?? "[]");
    return Array.isArray(value)
      ? value.filter(
          (path): path is string =>
            typeof path === "string" && localPath(path) && NodePath.isAbsolute(path),
        )
      : [];
  } catch {
    return [];
  }
};
interface ApprovedAnchor {
  readonly canonicalPath: string;
  readonly dev: number;
  readonly ino: number;
}
async function loadAnchors(): Promise<ReadonlyArray<ApprovedAnchor>> {
  const anchors: ApprovedAnchor[] = [];
  for (const entry of configuredRoots()) {
    try {
      if (entry !== entry.trim()) continue;
      safePath(entry);
      const canonicalPath = await NodeFSP.realpath(entry);
      const driveCase = (path: string) => path.replace(/^[a-z]:/i, (drive) => drive.toUpperCase());
      if (driveCase(entry) !== driveCase(canonicalPath) || !localPath(canonicalPath)) continue;
      const info = await NodeFSP.stat(canonicalPath);
      if (info.isDirectory()) anchors.push({ canonicalPath, dev: info.dev, ino: info.ino });
    } catch {
      // An invalid configured anchor grants no access until the service is initialized again.
    }
  }
  return anchors;
}
async function verifyAnchor(anchor: ApprovedAnchor) {
  try {
    const canonical = await NodeFSP.realpath(anchor.canonicalPath);
    const info = await NodeFSP.stat(anchor.canonicalPath);
    if (canonical === anchor.canonicalPath && info.dev === anchor.dev && info.ino === anchor.ino)
      return;
  } catch {
    return fail("invalid_request");
  }
  return fail("invalid_request");
}
const sameFile = (a: import("node:fs").Stats, b: import("node:fs").Stats) =>
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.mode === b.mode &&
  a.size === b.size &&
  a.mtimeMs === b.mtimeMs &&
  a.ctimeMs === b.ctimeMs;
const token = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function decodeToken(value: string): unknown[] {
  if (value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) return fail("invalid_request");
  const decoded: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  return Array.isArray(decoded) ? decoded : fail("invalid_request");
}

function uniqueKeys(node: JsonNode | undefined): boolean {
  if (!node) return false;
  if (node.type === "object") {
    const keys = node.children?.map((property) => property.children?.[0]?.value as string) ?? [];
    if (new Set(keys).size !== keys.length) return false;
  }
  return (node.children ?? []).every(uniqueKeys);
}

interface AuthorizedSource {
  readonly rootPath: string;
  readonly pinnedAnchor?: ApprovedAnchor;
}
async function verifySource(source: AuthorizedSource) {
  if (source.pinnedAnchor) await verifyAnchor(source.pinnedAnchor);
  if ((await NodeFSP.realpath(source.rootPath)) !== source.rootPath) fail("invalid_request");
}

async function readAt(
  source: AuthorizedSource,
  file: string,
  offset: number,
  limit: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  await verifySource(source);
  const root = source.rootPath;
  const candidate = NodePath.resolve(root, file);
  if (!inside(root, candidate)) return fail("invalid_request");
  const canonical = await NodeFSP.realpath(candidate);
  const before = await NodeFSP.lstat(canonical);
  const candidateBefore = await NodeFSP.lstat(candidate);
  if (
    !inside(root, canonical) ||
    candidateBefore.isSymbolicLink() ||
    !sameFile(before, candidateBefore)
  )
    return fail("invalid_request");
  const handle = await NodeFSP.open(canonical, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || !sameFile(info, before) || offset > info.size)
      return fail("invalid_request");
    const buffer = Buffer.alloc(Math.min(limit, Math.max(0, info.size - offset)));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    signal.throwIfAborted();
    await verifySource(source);
    if (
      (await NodeFSP.realpath(candidate)) !== canonical ||
      (await NodeFSP.realpath(root)) !== root ||
      !sameFile(info, await handle.stat()) ||
      !sameFile(info, await NodeFSP.lstat(canonical)) ||
      !sameFile(info, await NodeFSP.lstat(candidate))
    )
      return fail("unavailable");
    return {
      bytes: buffer.subarray(0, bytesRead),
      size: info.size,
      mtime: info.mtimeMs,
      canonicalFile: NodePath.relative(root, canonical),
    };
  } finally {
    await handle.close();
  }
}

interface ResolvedRegistry {
  readonly resolution: TraceResolution;
  readonly roots: ReadonlyMap<string, AuthorizedSource>;
  readonly configuredRoots: ReadonlyArray<string>;
}

async function resolveRegistry(
  workspace: string,
  signal: AbortSignal,
  anchors: ReadonlyArray<ApprovedAnchor>,
  selectedSourceId?: string,
  protectAll = false,
): Promise<ResolvedRegistry> {
  assertEnabled();
  safePath(workspace);
  if (!localPath(workspace)) return fail("invalid_request");
  const root = await NodeFSP.realpath(workspace);
  const absent = {
    resolution: {
      status: "absent",
      active: null,
      sources: [],
      diagnostic: "Register datasets in .t3/trace-pointers.json in this workspace.",
    },
    roots: new Map(),
    configuredRoots: [],
  } as const;
  const file = NodePath.join(root, ".t3", "trace-pointers.json");
  try {
    await NodeFSP.lstat(file);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return absent;
    throw cause;
  }
  try {
    const control = await NodeFSP.realpath(NodePath.join(root, ".t3"));
    if (!inside(root, control) || control !== NodePath.join(root, ".t3"))
      return fail("invalid_request");
    const read = await readAt(
      { rootPath: root },
      ".t3/trace-pointers.json",
      0,
      TRACE_READ_LIMITS.registryBytes + 1,
      signal,
    );
    if (read.size > TRACE_READ_LIMITS.registryBytes) return fail("invalid_request");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
    const json: unknown = JSON.parse(text);
    if (!uniqueKeys(parseTree(text))) return fail("invalid_request");
    const registry = decodeRegistry(json, { onExcessProperty: "error" });
    if (registry.active !== null && !Object.hasOwn(registry.datasets, registry.active))
      return fail("invalid_request");
    const sources: TraceSource[] = [];
    const roots = new Map<string, AuthorizedSource>();
    const configuredRoots: string[] = [];
    for (const [name, dataset] of Object.entries(registry.datasets)) {
      safePath(dataset.root);
      const requested = NodePath.resolve(root, dataset.root);
      if (localPath(dataset.root)) configuredRoots.push(requested);
      const sourceId = digest(`${root}\0${name}\0${dataset.root}`);
      const hosts = anchors.filter((host) => inside(host.canonicalPath, requested));
      const authorized = localPath(dataset.root) && (inside(root, requested) || hosts.length > 0);
      let status: TraceSource["status"] = authorized ? "ready" : "forbidden";
      if (
        authorized &&
        (protectAll ||
          (selectedSourceId ? sourceId === selectedSourceId : name === registry.active))
      ) {
        try {
          const canonical = await NodeFSP.realpath(requested);
          let approved = inside(root, canonical);
          let pinnedAnchor: ApprovedAnchor | undefined;
          for (const host of hosts) {
            await verifyAnchor(host);
            if (inside(host.canonicalPath, canonical)) {
              approved = true;
              pinnedAnchor = host;
            }
          }
          if (!localPath(canonical) || !approved) status = "forbidden";
          else if (!(await NodeFSP.stat(canonical)).isDirectory()) status = "unavailable";
          else
            roots.set(sourceId, { rootPath: canonical, ...(pinnedAnchor ? { pinnedAnchor } : {}) });
        } catch (cause) {
          status = isTracesUnavailable(cause) ? "forbidden" : "unavailable";
        }
      }
      sources.push({ sourceId, name, status, primeRunId: dataset.prime_run_id ?? null });
    }
    return {
      resolution: {
        status: registry.active === null ? "no_selection" : "ready",
        active: registry.active,
        sources,
        diagnostic: null,
      },
      roots,
      configuredRoots,
    };
  } catch (cause) {
    if (signal.aborted) throw cause;
    return {
      resolution: {
        status: "invalid",
        active: null,
        sources: [],
        diagnostic:
          "Invalid trace registry. Check version 1, unique dataset names, active selection, and local paths. The file was preserved.",
      },
      roots: new Map(),
      configuredRoots: [],
    };
  }
}

async function sourceRoot(
  workspace: string,
  sourceId: string,
  signal: AbortSignal,
  anchors: ReadonlyArray<ApprovedAnchor>,
) {
  const registry = await resolveRegistry(workspace, signal, anchors, sourceId);
  return authorizedRoot(registry, sourceId);
}

function authorizedRoot(registry: ResolvedRegistry, sourceId: string) {
  if (
    registry.resolution.sources.some(
      (source) => source.sourceId === sourceId && source.status === "forbidden",
    )
  )
    return fail("invalid_request");
  return registry.roots.get(sourceId) ?? fail("not_found");
}

async function inventory(source: AuthorizedSource, signal: AbortSignal) {
  await verifySource(source);
  const root = source.rootPath;
  const files: { name: string; size: number; mtime: number }[] = [];
  let entries = 0;
  async function visit(relative: string, depth: number): Promise<void> {
    await verifySource(source);
    const directory = NodePath.resolve(root, relative);
    const canonical = await NodeFSP.realpath(directory);
    if (!inside(root, canonical)) return fail("invalid_request");
    const dir = await NodeFSP.opendir(canonical);
    for await (const entry of dir) {
      signal.throwIfAborted();
      if (++entries > TRACE_READ_LIMITS.entries) return fail("unavailable");
      if (entry.isSymbolicLink()) continue;
      const name = NodePath.join(relative, entry.name);
      if (entry.isDirectory() && depth < TRACE_READ_LIMITS.depth && !entry.name.startsWith("."))
        await visit(name, depth + 1);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const stat = await NodeFSP.stat(NodePath.join(root, name));
        files.push({ name, size: stat.size, mtime: stat.mtimeMs });
      }
    }
  }
  await visit("", 0);
  await verifySource(source);
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { files, fingerprint: digest(JSON.stringify(files)) };
}

async function list(
  workspace: string,
  sourceId: string,
  cursor: string | undefined,
  signal: AbortSignal,
  anchors: ReadonlyArray<ApprovedAnchor>,
): Promise<TracePage> {
  const root = await sourceRoot(workspace, sourceId, signal, anchors);
  const { files, fingerprint } = await inventory(root, signal);
  let fileIndex = 0;
  let offset = 0;
  let discarding = false;
  if (cursor) {
    const [revision, index, start, skip] = decodeToken(cursor);
    if (
      revision !== fingerprint ||
      typeof index !== "number" ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= files.length ||
      typeof start !== "number" ||
      !Number.isSafeInteger(start) ||
      start < 0
    )
      return fail("invalid_request");
    fileIndex = index;
    offset = start;
    discarding = skip === true;
  }
  const items: TracePage["items"][number][] = [];
  let remaining: number = TRACE_READ_LIMITS.requestBytes;
  let skipped = 0;
  for (; fileIndex < files.length; fileIndex++, offset = 0) {
    const file = files[fileIndex]!;
    const { bytes, size } = await readAt(root, file.name, offset, remaining, signal);
    remaining -= bytes.length;
    let start = 0;
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start);
      const end = newline === -1 ? bytes.length : newline;
      if (newline === -1 && offset + bytes.length < size) {
        const retry =
          !discarding &&
          (start > 0 || remaining + bytes.length < TRACE_READ_LIMITS.requestBytes) &&
          bytes.length - start <= TRACE_READ_LIMITS.lineBytes;
        return {
          items: await reviewed(items, workspace, sourceId),
          nextCursor: token([
            fingerprint,
            fileIndex,
            offset + (retry ? start : bytes.length),
            !retry,
          ]),
          diagnostic: retry
            ? "Read budget reached. Continue to the next page."
            : "Oversized record skipped within the read budget. Continue to the next page.",
        };
      }
      const rawLine = bytes.subarray(start, end);
      const line =
        rawLine.length > 0 && rawLine[rawLine.length - 1] === 13
          ? rawLine.subarray(0, rawLine.length - 1)
          : rawLine;
      const lineOffset = offset + start;
      const nextOffset = offset + end + (newline === -1 ? 0 : 1);
      start = end + 1;
      if (discarding) {
        discarding = false;
        skipped++;
        continue;
      }
      if (line.length === 0) continue;
      if (line.length > TRACE_READ_LIMITS.lineBytes) {
        skipped++;
        continue;
      }
      try {
        const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
        if (!isJson(value) || !value || typeof value !== "object" || Array.isArray(value)) {
          skipped++;
          continue;
        }
        const id = token([file.name, lineOffset, line.length, digest(line)]);
        items.push(
          traceDetail(value, id, { dataset: sourceId, file: file.name, byteOffset: lineOffset })
            .summary,
        );
      } catch {
        skipped++;
      }
      if (items.length === TRACE_READ_LIMITS.pageSize) {
        const next =
          nextOffset < size
            ? [fingerprint, fileIndex, nextOffset]
            : fileIndex + 1 < files.length
              ? [fingerprint, fileIndex + 1, 0]
              : null;
        return {
          items: await reviewed(items, workspace, sourceId),
          nextCursor: next === null ? null : token(next),
          diagnostic: skipped ? "Malformed or oversized records were skipped." : null,
        };
      }
    }
    if (remaining <= 0)
      return {
        items: await reviewed(items, workspace, sourceId),
        nextCursor:
          offset + bytes.length < size
            ? token([fingerprint, fileIndex, offset + bytes.length])
            : fileIndex + 1 < files.length
              ? token([fingerprint, fileIndex + 1, 0])
              : null,
        diagnostic: "Read budget reached. Continue to the next page.",
      };
  }
  return {
    items: await reviewed(items, workspace, sourceId),
    nextCursor: null,
    diagnostic: skipped ? "Malformed or oversized records were skipped." : null,
  };
}

async function verifyCardRow(
  workspace: string,
  sourceId: string,
  traceId: string,
  signal: AbortSignal,
  anchors: ReadonlyArray<ApprovedAnchor>,
  registry?: ResolvedRegistry,
): Promise<{ readonly canonicalCardId: string; readonly card: TraceDetail }> {
  const root = registry
    ? authorizedRoot(registry, sourceId)
    : await sourceRoot(workspace, sourceId, signal, anchors);
  const [file, offset, length, hash] = decodeToken(traceId);
  if (
    typeof file !== "string" ||
    !file.endsWith(".jsonl") ||
    NodePath.isAbsolute(file) ||
    typeof offset !== "number" ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof length !== "number" ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > TRACE_READ_LIMITS.lineBytes
  )
    return fail("invalid_request");
  const windowStart = offset > 0 ? offset - 1 : 0;
  const prefix = offset - windowStart;
  const { bytes: window, canonicalFile } = await readAt(
    root,
    file,
    windowStart,
    prefix + length + 2,
    signal,
  );
  if (prefix === 1 && window[0] !== 10) return fail("unavailable");
  if (window.length < prefix + length) return fail("unavailable");
  const bytes = window.subarray(prefix, prefix + length);
  const tail = window.subarray(prefix + length);
  const validTerminator =
    tail.length === 0 ||
    tail[0] === 10 ||
    (tail[0] === 13 && (tail.length === 1 || tail[1] === 10));
  if (
    !validTerminator ||
    bytes.includes(10) ||
    bytes[bytes.length - 1] === 13 ||
    digest(bytes) !== hash
  )
    return fail("unavailable");
  const canonicalCardId = token([canonicalFile, offset, bytes.length, digest(bytes)]);
  const value = decodeJson(bytes.toString("utf8"));
  const card = traceDetail(value, canonicalCardId, {
    dataset: sourceId,
    file: canonicalFile,
    byteOffset: offset,
    digest: hash,
  });
  return { canonicalCardId, card };
}

async function detail(
  workspace: string,
  sourceId: string,
  traceId: string,
  signal: AbortSignal,
  anchors: ReadonlyArray<ApprovedAnchor>,
  registry?: ResolvedRegistry,
): Promise<TraceDetail> {
  const { canonicalCardId, card } = await verifyCardRow(
    workspace,
    sourceId,
    traceId,
    signal,
    anchors,
    registry,
  );
  const review = await readReview(workspace, sourceId, canonicalCardId);
  return { ...card, ...review, summary: { ...card.summary, ...review } };
}

async function reviewed(items: TracePage["items"], workspace: string, sourceId: string) {
  return Promise.all(
    items.map(async (item) => ({ ...item, ...(await readReview(workspace, sourceId, item.id)) })),
  );
}

export class TracesService extends Context.Service<
  TracesService,
  {
    readonly resolve: (workspace: string) => Effect.Effect<TraceResolution, TracesUnavailable>;
    readonly list: (
      workspace: string,
      sourceId: string,
      cursor?: string,
    ) => Effect.Effect<TracePage, TracesUnavailable>;
    readonly detail: (
      workspace: string,
      sourceId: string,
      traceId: string,
    ) => Effect.Effect<TraceDetail, TracesUnavailable>;
    readonly saveReview: (
      workspace: string,
      payload: TraceReviewSave,
    ) => Effect.Effect<TraceReviewState, TracesUnavailable | TraceReviewConflict>;
  }
>()("t3/extensions/traces-surface/TracesService") {}

const read = <A>(operation: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: (signal) => {
      assertEnabled();
      return operation(signal);
    },
    catch: (cause) =>
      isTracesUnavailable(cause) ? cause : new TracesUnavailable({ reason: "unavailable" }),
  });

export const layer = Layer.effect(
  TracesService,
  Effect.gen(function* () {
    const anchors = yield* Effect.promise(loadAnchors);
    return TracesService.of({
      resolve: Effect.fn("TracesService.resolve")((workspace) =>
        read((signal) =>
          resolveRegistry(workspace, signal, anchors).then((result) => result.resolution),
        ),
      ),
      list: Effect.fn("TracesService.list")((workspace, sourceId, cursor) =>
        read((signal) => list(workspace, sourceId, cursor, signal, anchors)),
      ),
      detail: Effect.fn("TracesService.detail")((workspace, sourceId, traceId) =>
        read((signal) => detail(workspace, sourceId, traceId, signal, anchors)),
      ),
      saveReview: Effect.fn("TracesService.saveReview")((workspace, payload) =>
        Effect.tryPromise({
          try: async (signal) => {
            if (!tracesCardWriteEnabled()) return fail("disabled");
            const input = decodeReviewSave(payload, { onExcessProperty: "error" });
            const registry = await resolveRegistry(
              workspace,
              signal,
              anchors,
              input.sourceId,
              true,
            );
            const { canonicalCardId } = await verifyCardRow(
              workspace,
              input.sourceId,
              input.cardId,
              signal,
              anchors,
              registry,
            );
            for (const anchor of anchors) await verifyAnchor(anchor);
            const protectedRoots = [
              ...[...registry.roots.values()].map((source) => source.rootPath),
              ...anchors.map((anchor) => anchor.canonicalPath),
            ];
            return saveReview(
              workspace,
              protectedRoots,
              { ...input, cardId: canonicalCardId },
              signal,
              registry.configuredRoots,
            );
          },
          catch: (cause) =>
            isReviewConflict(cause) || isTracesUnavailable(cause)
              ? cause
              : new TracesUnavailable({ reason: "invalid_request" }),
        }),
      ),
    });
  }),
);
