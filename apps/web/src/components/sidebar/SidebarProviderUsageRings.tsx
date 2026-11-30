import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { environmentPresentations } from "../../state/presentation";
import { AntigravityIcon, ClaudeAI, OpenAI } from "../Icons";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { PROVIDER_PRESENTATION } from "../usage/usageProviders";
import {
  collectSidebarProviderUsage,
  formatSidebarUsageReset,
  type SidebarProviderUsage,
} from "./SidebarProviderUsageRings.logic";

const providers = [
  { ...PROVIDER_PRESENTATION.claude, name: "Claude", Icon: ClaudeAI },
  { ...PROVIDER_PRESENTATION.codex, name: "OpenAI", Icon: OpenAI },
  { ...PROVIDER_PRESENTATION.antigravity, name: "Antigravity", Icon: AntigravityIcon },
];

function ProviderUsageRing({
  provider: { name, Icon, color },
  usage,
  now,
  onClick,
}: {
  provider: (typeof providers)[number];
  usage: SidebarProviderUsage | undefined;
  now: number;
  onClick: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const primary = usage?.primary;
  const remainingPercent = primary?.remainingPercent;
  const remaining = primary
    ? gt("{percent}% left", { percent: primary.remainingPercent })
    : gt("No usage limits reported");
  const reset = primary ? formatSidebarUsageReset(primary.nextResetAtMs, now, m) : null;
  const secondary = usage?.secondary.find(({ kind }) => kind === "session") ?? usage?.secondary[0];
  const otherCount = (usage?.secondary.length ?? 0) - 1;
  const detail = secondary
    ? otherCount > 0
      ? gt("{window}: {percent}% left · +{count} more", {
          window: secondary.label,
          percent: secondary.remainingPercent,
          count: otherCount,
        })
      : gt("{window}: {percent}% left", {
          window: secondary.label,
          percent: secondary.remainingPercent,
        })
    : usage?.externalUsageLabel
      ? gt("See {label} for details", { label: usage.externalUsageLabel })
      : null;
  const ariaLabel = reset
    ? gt("{provider}. {remaining}. {reset}", { provider: name, remaining, reset })
    : gt("{provider}. {remaining}", { provider: name, remaining });

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={ariaLabel}
          onClick={onClick}
          className="relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-md text-sidebar-foreground outline-hidden ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset"
        />
      }
      label={
        <div className="flex flex-col gap-0.5 tabular-nums">
          <strong className="font-semibold">{name}</strong>
          <span>{remaining}</span>
          {reset ? <span>{reset}</span> : null}
          {detail ? <span className="opacity-75">{detail}</span> : null}
        </div>
      }
      side="top"
    >
      <svg className="absolute size-7 -rotate-90" viewBox="0 0 28 28" fill="none" aria-hidden>
        <circle
          cx="14"
          cy="14"
          r="12"
          strokeWidth="1.75"
          strokeDasharray={remainingPercent === undefined ? "2.5 2.5" : undefined}
          className={
            remainingPercent === 0 ? "stroke-destructive/45" : "stroke-sidebar-foreground/18"
          }
        />
        {remainingPercent !== undefined && remainingPercent > 0 ? (
          <circle
            cx="14"
            cy="14"
            r="12"
            pathLength="100"
            stroke={color}
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeDasharray={`${remainingPercent} 100`}
          />
        ) : null}
      </svg>
      <Icon className="size-3.5" aria-hidden />
    </SharedTooltipTrigger>
  );
}

export function SidebarProviderUsageRings() {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const nowMinute = useNowMinute();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const now = Date.parse(`${nowMinute}:00Z`);
  const usage = collectSidebarProviderUsage(presentations, now);

  const openUsage = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/usage" });
  };

  return (
    <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col">
      {providers.map((provider) => (
        <ProviderUsageRing
          key={provider.driverKind}
          provider={provider}
          usage={usage.get(provider.driverKind)}
          now={now}
          onClick={openUsage}
        />
      ))}
    </div>
  );
}
