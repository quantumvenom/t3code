// @effect-diagnostics nodeBuiltinImport:off - bounded handle-based reads and canonical filesystem identity checks.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parseTree, type Node as JsonNode } from "jsonc-parser";
import {
  TracePointerRegistry,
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
import { traceDetail } from "./traceRows.ts";

export const TRACE_READ_LIMITS = {
  registryBytes: 64 * 1024,
  lineBytes: 64 * 1024,
  requestBytes: 8 * 1024 * 1024,
  entries: 2048,
  pageSize: 50,
  depth: 4,
} as const;
const decodeRegistry = Schema.decodeUnknownSync(TracePointerRegistry);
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

async function readAt(
  root: string,
  file: string,
  offset: number,
  limit: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const candidate = NodePath.resolve(root, file);
  if (!inside(root, candidate)) return fail("invalid_request");
  const canonical = await NodeFSP.realpath(candidate);
  if (!inside(root, canonical) || (await NodeFSP.lstat(candidate)).isSymbolicLink())
    return fail("invalid_request");
  const handle = await NodeFSP.open(canonical, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || offset > info.size) return fail("invalid_request");
    const buffer = Buffer.alloc(Math.min(limit, Math.max(0, info.size - offset)));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    signal.throwIfAborted();
    if ((await NodeFSP.realpath(candidate)) !== canonical) return fail("unavailable");
    return { bytes: buffer.subarray(0, bytesRead), size: info.size, mtime: info.mtimeMs };
  } finally {
    await handle.close();
  }
}

interface ResolvedRegistry {
  readonly resolution: TraceResolution;
  readonly roots: ReadonlyMap<string, string>;
}

async function resolveRegistry(workspace: string, signal: AbortSignal): Promise<ResolvedRegistry> {
  assertEnabled();
  safePath(workspace);
  const root = await NodeFSP.realpath(workspace);
  const absent = {
    resolution: {
      status: "absent",
      active: null,
      sources: [],
      diagnostic: "Register datasets in .t3/trace-pointers.json in this workspace.",
    },
    roots: new Map(),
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
      root,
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
    const roots = new Map<string, string>();
    for (const [name, dataset] of Object.entries(registry.datasets)) {
      safePath(dataset.root);
      const requested = NodePath.resolve(root, dataset.root);
      const absolute = NodePath.isAbsolute(dataset.root);
      const sourceId = digest(`${root}\0${name}\0${dataset.root}`);
      let status: TraceSource["status"] = "ready";
      if (!absolute && !inside(root, requested)) status = "forbidden";
      else {
        try {
          const canonical = await NodeFSP.realpath(requested);
          if (!absolute && !inside(root, canonical)) status = "forbidden";
          else if (!(await NodeFSP.stat(canonical)).isDirectory()) status = "unavailable";
          else roots.set(sourceId, canonical);
        } catch {
          status = "unavailable";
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
    };
  }
}

async function sourceRoot(workspace: string, sourceId: string, signal: AbortSignal) {
  const registry = await resolveRegistry(workspace, signal);
  return registry.roots.get(sourceId) ?? fail("not_found");
}

async function inventory(root: string, signal: AbortSignal) {
  const files: { name: string; size: number; mtime: number }[] = [];
  let entries = 0;
  async function visit(relative: string, depth: number): Promise<void> {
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
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { files, fingerprint: digest(JSON.stringify(files)) };
}

async function list(
  workspace: string,
  sourceId: string,
  cursor: string | undefined,
  signal: AbortSignal,
): Promise<TracePage> {
  const root = await sourceRoot(workspace, sourceId, signal);
  const { files, fingerprint } = await inventory(root, signal);
  let fileIndex = 0;
  let offset = 0;
  if (cursor) {
    const [revision, index, start] = decodeToken(cursor);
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
        return {
          items,
          nextCursor: null,
          diagnostic:
            "Read budget reached in a large record. Split oversized JSONL records before browsing.",
        };
      }
      const line = bytes.subarray(start, end);
      const lineOffset = offset + start;
      const nextOffset = offset + end + (newline === -1 ? 0 : 1);
      start = end + 1;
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
          items,
          nextCursor: next === null ? null : token(next),
          diagnostic: skipped ? "Malformed or oversized records were skipped." : null,
        };
      }
    }
    if (remaining <= 0)
      return {
        items,
        nextCursor: fileIndex + 1 < files.length ? token([fingerprint, fileIndex + 1, 0]) : null,
        diagnostic: "Read budget reached. Continue to the next page.",
      };
  }
  return {
    items,
    nextCursor: null,
    diagnostic: skipped ? "Malformed or oversized records were skipped." : null,
  };
}

async function detail(
  workspace: string,
  sourceId: string,
  traceId: string,
  signal: AbortSignal,
): Promise<TraceDetail> {
  const root = await sourceRoot(workspace, sourceId, signal);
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
  const { bytes } = await readAt(root, file, offset, length, signal);
  if (digest(bytes) !== hash) return fail("unavailable");
  const value = decodeJson(bytes.toString("utf8"));
  return traceDetail(value, traceId, { dataset: sourceId, file, byteOffset: offset, digest: hash });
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

export const layer = Layer.succeed(TracesService, {
  resolve: Effect.fn("TracesService.resolve")((workspace) =>
    read((signal) => resolveRegistry(workspace, signal).then((result) => result.resolution)),
  ),
  list: Effect.fn("TracesService.list")((workspace, sourceId, cursor) =>
    read((signal) => list(workspace, sourceId, cursor, signal)),
  ),
  detail: Effect.fn("TracesService.detail")((workspace, sourceId, traceId) =>
    read((signal) => detail(workspace, sourceId, traceId, signal)),
  ),
});
