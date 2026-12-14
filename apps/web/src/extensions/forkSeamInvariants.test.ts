// @effect-diagnostics nodeBuiltinImport:off - inspects the real Git diff and owned source files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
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
const sourceAt = (snapshot: (typeof snapshots)[number], path: string) =>
  snapshot === "working"
    ? NodeFS.readFileSync(NodePath.resolve(root, path), "utf8")
    : git("show", snapshot === ":" ? `:${path}` : `${snapshot}:${path}`);

function restoreHooks(path: string, source: string) {
  for (const hook of forkSeamHooks[path] ?? []) source = removeHook(source, hook, path);
  return source;
}

describe("fork extension boundaries", () => {
  it("adds no Phase 2 upstream seams and keeps overlay writes independently opt-in", () => {
    const remediationPaths = git(
      "diff",
      "--name-only",
      "d843c0885c5fd6c2cdde9eaedb6d7a232cdfa90e..fa860873d7004c40f0855e4c02f8024ab5710aa2",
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
      "cc515778c7daa24429835e691ff98a2218017498..fa860873d7004c40f0855e4c02f8024ab5710aa2",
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
  // oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- inverse restoration checks three Git snapshots under targeted-suite CPU contention.
  it("restores the baseline exactly after removing declared seam syntax", () => {
    expect(forkSeamManifest.baselineSha).toBe("6d1e86e5a00c0da59c7185404c4797d38b47e523");
    expect(Object.keys(forkSeamHooks).sort()).toEqual(
      forkSeamManifest.upstreamSeams.filter((path) => !path.endsWith(".json")).toSorted(),
    );
    for (const snapshot of snapshots)
      for (const path of Object.keys(forkSeamHooks)) {
        const original = git("show", `${forkSeamManifest.baselineSha}:${path}`);
        const baseline = syntax(original);
        // Pre-Captains snapshots must match the upstream sidebar verbatim.
        const predatesSections =
          path === "apps/web/src/components/Sidebar.tsx" &&
          !sourceAt(snapshot, "packages/shared/src/extensions/forkSeamManifest.ts").includes(
            `"${path}"`,
          );
        const source = predatesSections
          ? sourceAt(snapshot, path)
          : restoreHooks(path, sourceAt(snapshot, path));
        const candidate = syntax(source);
        const mismatch = [...candidate].findIndex(
          (character, index) => character !== baseline[index],
        );
        expect(
          candidate === baseline,
          `Unreviewed syntax next to a declared hook: ${path}; ${candidate.slice(mismatch, mismatch + 100)} != ${baseline.slice(mismatch, mismatch + 100)}`,
        ).toBe(true);
        const options = { reactCompiler: false, jsx: "preserve" as const };
        const restored = transformSync(path, source, options);
        expect(restored.errors, path).toEqual([]);
        expect(restored.code === transformSync(path, original, options).code, path).toBe(true);
      }
    const path = "packages/shared/package.json";
    const baseline = JSON.parse(git("show", `${forkSeamManifest.baselineSha}:${path}`));
    for (const snapshot of snapshots) {
      const candidate = JSON.parse(sourceAt(snapshot, path));
      expect(candidate.exports["./extensions/*"]).toBe("./src/extensions/*.ts");
      delete candidate.exports["./extensions/*"];
      expect(candidate).toEqual(baseline);
    }
    expect(git("diff", "--name-only", "--diff-filter=D", forkSeamManifest.baselineSha).trim()).toBe(
      "",
    );
  }, 30_000);
  it("rejects a removed required launcher registration", () => {
    const path = "apps/web/src/components/RightPanelTabs.tsx";
    const source = sourceAt("working", path);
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
    for (const snapshot of snapshots) {
      const captainsKeys = sourceAt(snapshot, "apps/web/src/extensions/forkExtensions.ts").includes(
        "resolveCaptains",
      )
        ? forkSeamManifest.captainsCatalogKeys
        : [];
      for (const path of generatedCatalogs) {
        const before = JSON.parse(git("show", `${baselineSha}:${path}`)) as Record<string, unknown>;
        const after = JSON.parse(sourceAt(snapshot, path)) as Record<string, unknown>;
        for (const key of Object.keys(before))
          expect(after[key], `${path}: existing message ${key}`).toEqual(before[key]);
        expect(
          Object.keys(after)
            .filter((key) => !Object.hasOwn(before, key))
            .sort(),
          `${snapshot}:${path}: declared catalog keys`,
        ).toEqual(
          [...forkSeamManifest.addedCatalogKeys, ...remediationCatalogKeys, ...captainsKeys].sort(),
        );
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
