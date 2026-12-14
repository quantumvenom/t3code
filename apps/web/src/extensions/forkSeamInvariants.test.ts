// oxlint-disable effecttsgo/node-builtin-import -- inspects the real Git diff and owned source files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { forkSeamManifest } from "@t3tools/shared/extensions/forkSeamManifest";
import {
  resolveCaptains,
  resolveForkExtensions,
  resolveTracesCardWrite,
} from "@t3tools/shared/extensions/forkExtensions";
import { forkSeamHooks, type ForkSeamHook } from "@t3tools/shared/extensions/forkSeamHooks";
import { transformSync } from "oxc-transform-react";

function syntax(source: string) {
  return source.replace(/\s+/g, "").replace(/,([}\])])/g, "$1");
}
function removeHook(source: string, hook: ForkSeamHook, path: string) {
  const { before, after, count } = hook;
  if (hook.file !== path || !Number.isSafeInteger(count) || count < 1)
    throw new Error(`Invalid hook declaration: ${path}`);
  const wanted = syntax(after.replace(/,\s*$/, ""));
  const matches = syntax(source).split(wanted).length - 1;
  if (!wanted || matches !== count)
    throw new Error(
      `Required hook count: ${path}: expected ${count}, received ${matches}: ${after}`,
    );
  for (let occurrence = 0; occurrence < count; occurrence++) {
    const positions: number[] = [];
    for (let index = 0; index < source.length; index++) {
      const character = source[index]!;
      if (/\s/.test(character)) continue;
      if (character === "," && /^[\s]*[}\])]/.test(source.slice(index + 1))) continue;
      positions.push(index);
    }
    const compact = positions.map((index) => source[index]).join("");
    const start = compact.indexOf(wanted);
    if (start < 0) throw new Error(`Missing required hook: ${path}`);
    let end = positions[start + wanted.length - 1]! + 1;
    if (after.trimEnd().endsWith(",")) {
      const comma = /^\s*,/.exec(source.slice(end));
      if (comma) end += comma[0].length;
    }
    let sourceStart = positions[start]!;
    const leadingWhitespace = /^\s*/.exec(after)![0];
    if (source.slice(sourceStart - leadingWhitespace.length, sourceStart) === leadingWhitespace)
      sourceStart -= leadingWhitespace.length;
    source = source.slice(0, sourceStart) + before + source.slice(end);
  }
  return source;
}

const root = NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const git = (...args: string[]) =>
  NodeChildProcess.execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
const snapshots = ["HEAD", ":", "working"] as const;
const remediationCatalogKeys = [
  "1c8cf147ce3a6d41",
  "1bbc8fa07f8aa484",
  "80b7841d3d76e4d2",
  "f21a2e24f146c0e4",
  "935dbc2ff53fb3b3",
  "b3259219594826c5",
  "970b6d4dd1d2b730",
  "9cde00748a68c9d8",
  "766435a71aff2ead",
  "19b5d94a256234ce",
  "87f5969b08c3c690",
  "23e0bf9ccdb21980",
  "79b0864aa8274031",
];
// Git starts a separate process per "show" on Windows. Read the immutable blobs and
// the index together, retaining byte lengths for non-ASCII catalogs.
function readSnapshots(paths: readonly string[]) {
  const specs = [forkSeamManifest.baselineSha, "HEAD", ""].flatMap((ref) =>
    paths.map((path) => ref + ":" + path),
  );
  const blobs = NodeChildProcess.execFileSync("git", ["-C", root, "cat-file", "--batch"], {
    input: specs.join("\n") + "\n",
    maxBuffer: 96 * 1024 * 1024,
  });
  let offset = 0;
  const files = new Map<string, string>();
  for (const spec of specs) {
    const end = blobs.indexOf(10, offset);
    const header = blobs.toString("ascii", offset, end);
    const match = /^[0-9a-f]+ blob (\d+)$/.exec(header);
    if (!match) throw new Error("Missing seam blob: " + spec + " " + header);
    const size = Number(match[1]);
    offset = end + 1;
    files.set(spec, blobs.toString("utf8", offset, offset + size));
    offset += size + 1;
  }
  return (snapshot: string, path: string) => {
    if (snapshot === "working") return NodeFS.readFileSync(NodePath.resolve(root, path), "utf8");
    const spec = (snapshot === ":" ? "" : snapshot) + ":" + path;
    const source = files.get(spec);
    if (source === undefined) throw new Error("Unrequested seam blob: " + spec);
    return source;
  };
}

function restoreHooks(path: string, source: string) {
  for (const hook of forkSeamHooks[path] ?? []) source = removeHook(source, hook, path);
  return source;
}

describe("fork extension boundaries", () => {
  it("adds no Phase 2 upstream seams and keeps overlay writes independently opt-in", () => {
    const remediationPaths = git(
      "diff",
      "--name-only",
      "d86ade51680e60928a4755df50ea2b657c7e770a..4c50b60ef2c92b98aad8a4c3758e8f52125cfc82",
    )
      .trim()
      .split("\n")
      .filter(Boolean);
    for (const path of remediationPaths)
      expect(
        ["packages/contracts", "apps/server", "apps/web"].some((owner) =>
          path.startsWith(`${owner}/src/extensions/traces-surface/`),
        ) ||
          path === "apps/web/src/extensions/forkSeamInvariants.test.ts" ||
          forkSeamManifest.generatedCatalogs.includes(path),
        `Remediation changed an upstream seam: ${path}`,
      ).toBe(true);
    const paths = git(
      "diff",
      "--name-only",
      "1b6ffe2a4c031a116ee3d9d39ab7844a4681fa23..4c50b60ef2c92b98aad8a4c3758e8f52125cfc82",
    )
      .trim()
      .split("\n")
      .filter(Boolean);
    for (const path of paths)
      expect(
        [
          "packages/shared/src/extensions/",
          "packages/contracts/src/extensions/traces-surface/",
          "apps/server/src/extensions/traces-surface/",
          "apps/web/src/extensions/traces-surface/",
        ].some((prefix) => path.startsWith(prefix)) ||
          path === "apps/web/src/extensions/forkSeamInvariants.test.ts" ||
          forkSeamManifest.generatedCatalogs.includes(path),
      ).toBe(true);
    expect(resolveTracesCardWrite({})).toBe(false);
    expect(resolveTracesCardWrite({ T3_FORK_TRACES_CARD_WRITE: "on" })).toBe(true);
    for (const flag of ["T3_FORK_EXTENSIONS", "T3_FORK_TRACES_ENABLED"])
      expect(resolveTracesCardWrite({ T3_FORK_TRACES_CARD_WRITE: "on", [flag]: "off" })).toBe(
        false,
      );
  });
  it("restores the baseline exactly after removing declared seam syntax", () => {
    expect(forkSeamManifest.baselineSha).toBe("45efddad33c26f5c7afcf73f34bb479a725df64a");
    expect(Object.keys(forkSeamHooks).sort()).toEqual(
      forkSeamManifest.upstreamSeams.filter((path) => !path.endsWith(".json")).toSorted(),
    );
    const sourceAt = readSnapshots(forkSeamManifest.upstreamSeams);
    for (const path of Object.keys(forkSeamHooks)) {
      const original = sourceAt(forkSeamManifest.baselineSha, path);
      const baseline = syntax(original);
      const options = { reactCompiler: false, jsx: "preserve" as const };
      const expected = transformSync(path, original, options);
      expect(expected.errors, path).toEqual([]);
      // All three copies are usually identical. Only share work after byte equality.
      const checked = new Set<string>();
      for (const snapshot of snapshots) {
        const raw = sourceAt(snapshot, path);
        if (checked.has(raw)) continue;
        const source = restoreHooks(path, raw);
        const candidate = syntax(source);
        const label = snapshot + ":" + path;
        expect(candidate === baseline, "Unreviewed syntax next to a declared hook: " + label).toBe(
          true,
        );
        const restored = transformSync(path, source, options);
        expect(restored.errors, label).toEqual([]);
        expect(restored.code === expected.code, label).toBe(true);
        checked.add(raw);
      }
    }
    const path = "packages/shared/package.json";
    const baseline = JSON.parse(sourceAt(forkSeamManifest.baselineSha, path));
    for (const snapshot of snapshots) {
      const candidate = JSON.parse(sourceAt(snapshot, path));
      expect(candidate.exports["./extensions/*"]).toBe("./src/extensions/*.ts");
      delete candidate.exports["./extensions/*"];
      expect(candidate).toEqual(baseline);
    }
    expect(git("diff", "--name-only", "--diff-filter=D", forkSeamManifest.baselineSha).trim()).toBe(
      "",
    );
  });
  it("rejects a removed required launcher registration", () => {
    const path = "apps/web/src/components/RightPanelTabs.tsx";
    const source = NodeFS.readFileSync(NodePath.resolve(root, path), "utf8");
    const removed = source.replace("...tracesLauncherActions(props.onAddTraces),", "");
    expect(removed).not.toBe(source);
    expect(() => restoreHooks(path, removed)).toThrow(/Required hook count/);
  });
  it("admits only owned additions and declared upstream seams, including unstaged and untracked files", () => {
    const { baselineSha, ownedPrefixes, upstreamSeams, generatedCatalogs } = forkSeamManifest;
    const paths = new Set(
      [
        ...git("diff", "--name-only", "--no-renames", baselineSha, "HEAD").trim().split("\n"),
        ...git("diff", "--cached", "--name-only", "--no-renames", baselineSha).trim().split("\n"),
        ...git("diff", "--name-only", "--no-renames").trim().split("\n"),
        ...git("ls-files", "--others", "--exclude-standard").trim().split("\n"),
      ].filter(Boolean),
    );
    const status = git("status", "--porcelain=v1", "-z").split("\0");
    for (let index = 0; index < status.length; index++) {
      const entry = status[index]!;
      if (!entry) continue;
      paths.add(entry.slice(3));
      if (/[RC]/.test(entry.slice(0, 2))) paths.add(status[++index]!);
    }
    for (const args of [[baselineSha, "HEAD"], ["--cached", baselineSha], []]) {
      for (const line of git("diff", "--raw", "--no-abbrev", "--no-renames", ...args)
        .trim()
        .split("\n")
        .filter(Boolean)) {
        const [metadata] = line.split("\t");
        const [oldMode, newMode, , , status] = metadata!.slice(1).split(" ");
        expect(status, `Deleted path or rename source: ${line}`).not.toBe("D");
        expect(newMode, `File mode changed: ${line}`).toBe(
          oldMode === "000000" ? "100644" : oldMode,
        );
      }
    }
    for (const path of paths) {
      expect(
        ownedPrefixes.some((prefix) => path.startsWith(prefix)) ||
          [...upstreamSeams, ...generatedCatalogs].includes(path),
        `Undeclared fork seam: ${path}`,
      ).toBe(true);
    }
    const sourceAt = readSnapshots(generatedCatalogs);
    const expectedKeys = [
      ...forkSeamManifest.addedCatalogKeys,
      ...remediationCatalogKeys,
      ...forkSeamManifest.captainsCatalogKeys,
    ].sort();
    for (const path of generatedCatalogs) {
      const before = JSON.parse(sourceAt(baselineSha, path)) as Record<string, unknown>;
      const checked = new Set<string>();
      for (const snapshot of snapshots) {
        const raw = sourceAt(snapshot, path);
        if (checked.has(raw)) continue;
        const after = JSON.parse(raw) as Record<string, unknown>;
        // JSON.parse silently keeps the final value when a rebase duplicates a key.
        const messages = raw.match(/^  "[0-9a-f]{16}":/gm);
        expect(messages?.length, snapshot + ":" + path + ": unique generated messages").toBe(
          Object.keys(after).length,
        );
        const changed = Object.keys(before).filter(
          (key) =>
            !Object.hasOwn(after, key) || !NodeUtil.isDeepStrictEqual(after[key], before[key]),
        );
        expect(changed, snapshot + ":" + path + ": changed existing messages").toEqual([]);
        expect(
          Object.keys(after)
            .filter((key) => !Object.hasOwn(before, key))
            .sort(),
          snapshot + ":" + path + ": declared catalog keys",
        ).toEqual(expectedKeys);
        checked.add(raw);
      }
    }
  });

  it("keeps extension internals behind declared hosts and credentials on the server", () => {
    const files = new Set(
      [
        ...git(
          "ls-files",
          ...forkSeamManifest.ownedPrefixes,
          ...forkSeamManifest.upstreamSeams,
        ).split("\n"),
        ...git("ls-files", "--others", "--exclude-standard").split("\n"),
      ].filter((path) => /\.[cm]?[jt]sx?$/.test(path)),
    );
    for (const path of files) {
      if (path.includes(".test.") || path.includes(".browser.test.")) continue;
      const source = NodeFS.readFileSync(NodePath.resolve(root, path), "utf8");
      if (forkSeamManifest.ownedPrefixes.some((prefix) => path.startsWith(prefix))) {
        expect(source, path).not.toMatch(/\b(?:__test|testOnly|setForTest|resetForTest)\w*/);
        if (!path.startsWith("apps/server/")) {
          expect(source, path).not.toMatch(
            /(?:process\.env\.PRIME_API_KEY|from ["'](?:node:|prime-traces)|api\.primeintellect\.ai)/,
          );
        }
      } else if (/from ["'][^"']*extensions\//.test(source)) {
        expect(
          forkSeamManifest.upstreamSeams.some((seam) => seam === path),
          `Extension import outside declared host: ${path}`,
        ).toBe(true);
      }
    }
  });

  it("makes the master switch authoritative while preserving independent feature gates", () => {
    expect(resolveCaptains({})).toBe(true);
    expect(resolveCaptains({ T3_FORK_CAPTAINS_ENABLED: "off" })).toBe(false);
    expect(resolveCaptains({ T3_FORK_EXTENSIONS: "off", T3_FORK_CAPTAINS_ENABLED: "on" })).toBe(
      false,
    );
    expect(resolveForkExtensions({})).toEqual({
      tracesSurfaceEnabled: true,
      promptModifiersEnabled: false,
    });
    expect(
      resolveForkExtensions({
        T3_FORK_EXTENSIONS: "off",
        T3_FORK_TRACES_ENABLED: "on",
        T3_FORK_PRESETS_ENABLED: "on",
      }),
    ).toEqual({ tracesSurfaceEnabled: false, promptModifiersEnabled: false });
    expect(
      resolveForkExtensions({ T3_FORK_TRACES_ENABLED: "false", T3_FORK_PRESETS_ENABLED: "on" }),
    ).toEqual({
      tracesSurfaceEnabled: false,
      promptModifiersEnabled: true,
    });
    expect(resolveForkExtensions({ T3_FORK_PRESETS_ENABLED: "0" })).toEqual({
      tracesSurfaceEnabled: true,
      promptModifiersEnabled: false,
    });
  });
});
