import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageLimitSourceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import {
  collectSidebarProviderUsage,
  formatSidebarUsageReset,
} from "./SidebarProviderUsageRings.logic";

const checkedAt = "2026-10-25T16:00:00.000Z";
const now = Date.parse(checkedAt);
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const antigravity = ProviderDriverKind.make("antigravity");

function provider(
  driver: ServerProvider["driver"],
  windows: readonly ServerProviderUsageWindow[],
  instanceId = String(driver),
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows },
  };
}

function presentation(providers: readonly ServerProvider[], desk = "Desk") {
  return [
    EnvironmentId.make(desk),
    { entry: { target: { label: desk } }, serverConfig: { providers } },
  ] as const;
}

const weekly = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 28 } as const;
const scoped = {
  ...weekly,
  id: "seven_day_sonnet",
  label: "Sonnet",
  usedPercent: 90,
  modelIds: ["sonnet"],
};
const prefixScoped = {
  ...weekly,
  id: "seven_day_opus",
  label: "Weekly · Opus",
  usedPercent: 95,
};
const monthly = { id: "monthly", kind: "monthly", label: "Monthly", usedPercent: 30 } as const;
const session = { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 } as const;
const other = { id: "other", kind: "other", label: "Other", usedPercent: 50 } as const;

describe("sidebar provider usage", () => {
  it.each([
    [[scoped, weekly, monthly, session, other], "Weekly"],
    [[scoped, { ...weekly, id: "standard_weekly" }], "Weekly"],
    [[prefixScoped, { ...weekly, id: "standard_weekly" }], "Weekly"],
    [[scoped, monthly, session, other], "Sonnet"],
    [[monthly, session, other], "Monthly"],
    [[session, other], "Session"],
    [[other, { ...other, id: "lower", label: "Lower", usedPercent: 80 }], "Lower"],
  ] as const)("selects the preferred window from %j", (windows, label) => {
    const usage = collectSidebarProviderUsage(
      new Map([presentation([provider(claude, windows)])]),
      now,
    );
    expect(usage.get(claude)?.primary?.label).toBe(label);
    expect(usage.get(claude)?.secondary).toHaveLength(windows.length - 1);
  });

  it("deduplicates an account mirrored across environments and picks the next pooled reset", () => {
    const early = "2026-10-25T15:00:00.000Z";
    const upcoming = "2026-10-28T16:00:00.000Z";
    const later = "2026-10-29T16:00:00.000Z";
    const accounts = [
      {
        ...provider(codex, [{ ...weekly, usedPercent: 10, resetsAt: early }], "A"),
        auth: { status: "authenticated" as const, email: "a@example.com" },
      },
      provider(codex, [{ ...weekly, usedPercent: 40, resetsAt: upcoming }], "B"),
      provider(codex, [{ ...weekly, usedPercent: 70, resetsAt: later }], "C"),
    ];
    const environments = new Map([
      presentation(accounts),
      presentation(accounts.slice(0, 1), "Remote"),
    ]);
    expect(collectSidebarProviderUsage(environments, now).get(codex)?.primary).toMatchObject({
      remainingPercent: 60,
      nextResetAtMs: Date.parse(upcoming),
    });
    expect(
      collectSidebarProviderUsage(environments, Date.parse(later)).get(codex)?.primary
        ?.nextResetAtMs,
    ).toBe(Date.parse(early));
  });

  it("uses a linked source when Antigravity does not report native limits", () => {
    const environment = {
      ...presentation([])[1],
      serverConfig: {
        providers: [provider(antigravity, [])],
        usageLimitSources: [
          {
            id: UsageLimitSourceId.make("hub"),
            kind: "cliproxy" as const,
            label: "Hub",
            checkedAt,
            accounts: [
              {
                id: "antigravity.json",
                driver: antigravity,
                usageLimits: { checkedAt, windows: [session] },
              },
            ],
          },
        ],
      },
    };
    const presentations: LimitPresentations = new Map([[EnvironmentId.make("Desk"), environment]]);
    expect(collectSidebarProviderUsage(presentations, now).get(antigravity)?.primary).toEqual({
      label: "Session",
      kind: "session",
      remainingPercent: 60,
      nextResetAtMs: null,
    });
  });

  it("uses an HTTP quota source bound to an enabled provider instance", () => {
    const upcoming = "2026-10-29T16:00:00.000Z";
    const environment = {
      ...presentation([])[1],
      serverConfig: {
        providers: [
          { ...provider(antigravity, []), usageLimits: undefined },
          provider(codex, [{ ...weekly, usedPercent: 15 }]),
          { ...provider(claude, []), enabled: false, usageLimits: undefined },
        ],
        usageLimitSources: [
          {
            id: UsageLimitSourceId.make("local-http"),
            kind: "http" as const,
            label: "Local Quota",
            checkedAt,
            accounts: [],
            quotaAccounts: [
              {
                id: "antigravity",
                label: "Antigravity (Pro)",
                providerInstanceId: ProviderInstanceId.make("antigravity"),
                windows: [
                  { ...session, usedPercent: 55 },
                  { ...weekly, usedPercent: 22, resetsAt: upcoming },
                ],
              },
              {
                id: "codex-http",
                label: "Codex HTTP",
                providerInstanceId: ProviderInstanceId.make("codex"),
                windows: [{ ...weekly, usedPercent: 99 }],
              },
              {
                id: "claude-disabled",
                label: "Disabled Claude",
                providerInstanceId: ProviderInstanceId.make("claudeAgent"),
                windows: [{ ...weekly, usedPercent: 50 }],
              },
            ],
          },
        ],
      },
    };
    const presentations: LimitPresentations = new Map([[EnvironmentId.make("Desk"), environment]]);
    const result = collectSidebarProviderUsage(presentations, now);

    expect(result.get(antigravity)?.primary).toEqual({
      label: "Weekly",
      kind: "weekly",
      remainingPercent: 78,
      nextResetAtMs: Date.parse(upcoming),
    });
    expect(result.get(antigravity)?.secondary).toEqual([
      {
        label: "Session",
        kind: "session",
        remainingPercent: 45,
        nextResetAtMs: null,
      },
    ]);
    // Native limits take precedence over HTTP quota sources for the same driver.
    expect(result.get(codex)?.primary?.remainingPercent).toBe(85);
    // Disabled providers do not pick up HTTP quota sources.
    expect(result.get(claude)).toBeUndefined();
  });

  it("handles missing and unavailable reports while keeping the external usage hint", () => {
    const usage = collectSidebarProviderUsage(
      new Map([
        presentation([
          {
            ...provider(codex, []),
            usageLimits: {
              checkedAt,
              windows: [],
              unavailable: { reason: "unsupported" },
              externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/#settings/Usage" },
            },
          },
          {
            ...provider(antigravity, []),
            usageLimits: { checkedAt, windows: [], unavailable: { reason: "probeFailed" } },
          },
        ]),
      ]),
      now,
    );
    expect(usage.get(claude)).toBeUndefined();
    expect(usage.get(antigravity)).toBeUndefined();
    expect(usage.get(codex)).toEqual({
      primary: null,
      secondary: [],
      externalUsageLabel: "ChatGPT usage",
    });
  });

  it.each([
    [115, 0],
    [-15, 100],
    [28.4, 72],
  ])("normalizes %s%% used to %s%% remaining", (usedPercent, remainingPercent) => {
    const usage = collectSidebarProviderUsage(
      new Map([presentation([provider(claude, [{ ...weekly, usedPercent }])])]),
      now,
    );
    expect(usage.get(claude)?.primary?.remainingPercent).toBe(remainingPercent);
  });
});

describe("sidebar usage reset countdown", () => {
  const hour = 60 * 60_000;
  const day = 24 * hour;

  it.each([
    [4 * day, "4 days until reset"],
    [3 * day + 6 * hour, "3 days 6h until reset"],
    [day, "1 day until reset"],
    [day + 4 * hour, "1 day 4h until reset"],
    [4 * hour + 20 * 60_000, "Less than 1 day until reset (4h 20m)"],
    [59_000, "Less than 1 day until reset (under 1m)"],
    [0, "Resets now"],
    [-60_000, "Resets now"],
    [null, "Reset time unavailable"],
  ] as const)("formats a reset %s ms away", (delta, expected) => {
    expect(formatSidebarUsageReset(delta === null ? null : now + delta, now, m)).toBe(expected);
  });
});
