import type { ServerProvider } from "@t3tools/contracts";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  providersWithLimits,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg, part, plural } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const WINDOW_PRIORITY = { weekly: 0, monthly: 1, session: 2, other: 3 } as const;

function windowCoverageRank({ members, kind, id }: LimitPoolWindow): number {
  const scoped =
    id.startsWith("seven_day_") ||
    members.some(({ window }) => window.modelIds !== undefined || window.providerIds !== undefined);
  if (scoped) return 2;
  return kind === "weekly" && (id === "seven_day" || id === "weekly") ? 0 : 1;
}

function summarizeWindow(window: LimitPoolWindow, now: number) {
  return {
    label: window.label,
    kind: window.kind,
    remainingPercent: Math.max(0, Math.min(100, Math.round(window.remainingPercent))),
    nextResetAtMs: window.resets.find(({ at }) => at > now)?.at ?? window.resets[0]?.at ?? null,
  };
}

export interface SidebarProviderUsage {
  readonly primary: ReturnType<typeof summarizeWindow> | null;
  readonly secondary: ReadonlyArray<ReturnType<typeof summarizeWindow>>;
  readonly externalUsageLabel?: string;
}

function isTrackedDriver(driver: ServerProvider["driver"]): boolean {
  return driver === "claudeAgent" || driver === "codex" || driver === "antigravity";
}

function summarizePool(pool: LimitPool, now: number): SidebarProviderUsage | null {
  const [primary, ...secondary] = displayLimitWindows(pool)
    .toSorted(
      (left, right) =>
        WINDOW_PRIORITY[left.kind] - WINDOW_PRIORITY[right.kind] ||
        windowCoverageRank(left) - windowCoverageRank(right) ||
        left.remainingPercent - right.remainingPercent,
    )
    .map((window) => summarizeWindow(window, now));
  return primary ? { primary, secondary } : null;
}

export function collectSidebarProviderUsage(presentations: LimitPresentations, now: number) {
  const usage = new Map<ServerProvider["driver"], SidebarProviderUsage>();
  const accounts = collectLimitAccounts(presentations).filter(({ driver }) =>
    isTrackedDriver(driver),
  );

  for (const pool of collectLimitPools(accounts, now)) {
    const summary = summarizePool(pool, now);
    if (summary) usage.set(pool.driver, summary);
  }

  const httpAccounts: LimitAccount[] = [];
  for (const [environmentId, { serverConfig }] of presentations) {
    const providerDrivers = new Map(
      (serverConfig?.providers ?? [])
        .filter((provider) => provider.enabled && isTrackedDriver(provider.driver))
        .map((provider) => [provider.instanceId, provider.driver] as const),
    );
    for (const source of serverConfig?.usageLimitSources ?? []) {
      if (source.kind !== "http" || !source.quotaAccounts?.length) continue;
      for (const account of source.quotaAccounts) {
        if (!account.providerInstanceId || account.windows.length === 0) continue;
        const driver = providerDrivers.get(account.providerInstanceId);
        if (!driver || usage.has(driver)) continue;
        httpAccounts.push({
          key: `${environmentId}:${source.id}:${account.id}`,
          driver,
          displayName: account.label,
          email: undefined,
          plan: undefined,
          accentColor: undefined,
          environments: [],
          sourceLabel: source.label,
          redeem: null,
          limits: { checkedAt: source.checkedAt, windows: account.windows },
        });
      }
    }
  }

  for (const pool of collectLimitPools(httpAccounts, now)) {
    const summary = summarizePool(pool, now);
    if (summary && !usage.has(pool.driver)) usage.set(pool.driver, summary);
  }

  for (const { serverConfig } of presentations.values()) {
    for (const provider of providersWithLimits(serverConfig?.providers ?? [])) {
      const externalUsageLabel = provider.usageLimits?.externalUsage?.label;
      if (
        externalUsageLabel &&
        provider.auth.status === "authenticated" &&
        !usage.has(provider.driver)
      ) {
        usage.set(provider.driver, { primary: null, secondary: [], externalUsageLabel });
      }
    }
    for (const source of serverConfig?.usageLimitSources ?? []) {
      for (const account of source.accounts) {
        const externalUsageLabel = account.usageLimits.externalUsage?.label;
        if (externalUsageLabel && !usage.has(account.driver)) {
          usage.set(account.driver, { primary: null, secondary: [], externalUsageLabel });
        }
      }
    }
  }

  return usage;
}

export function formatSidebarUsageReset(
  nextResetAtMs: number | null,
  now: number,
  resolve: MessageResolver,
): string {
  if (nextResetAtMs === null) return resolve(msg("Reset time unavailable"));
  const remaining = nextResetAtMs - now;
  if (remaining <= 0) return resolve(msg("Resets now"));
  if (remaining < MINUTE) return resolve(msg("Less than 1 day until reset (under 1m)"));
  if (remaining < DAY) {
    const duration = formatDuration(remaining, resolve);
    return resolve(msg`Less than 1 day until reset (${{ duration }})`);
  }
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  if (hours === 0) {
    return resolve(
      msg`${plural(
        { days },
        {
          one: part`${{ days }} day until reset`,
          other: part`${{ days }} days until reset`,
        },
      )}`,
    );
  }
  return resolve(
    msg`${plural(
      { days },
      {
        one: part`${{ days }} day ${{ hours }}h until reset`,
        other: part`${{ days }} days ${{ hours }}h until reset`,
      },
    )}`,
  );
}
