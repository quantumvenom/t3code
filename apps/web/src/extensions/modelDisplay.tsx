import {
  ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { formatModelSelectionEffort } from "@t3tools/client-runtime/state/thread-execution";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "../components/chat/providerIconUtils";

const EFFORT_LABELS: Record<string, string> = {
  xhigh: "xHigh",
  high: "High",
  medium: "Medium",
  low: "Low",
  minimal: "Minimal",
  max: "Max",
  none: "None",
};

const REASONING_OPTION_IDS = new Set([
  "reasoningEffort",
  "effort",
  "thinkingEffort",
  "reasoning_effort",
  "variant",
]);

export function formatEffortLabel(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const known = EFFORT_LABELS[trimmed.toLowerCase()];
  if (known) return known;
  return trimmed.slice(0, 1).toUpperCase() + trimmed.slice(1);
}

function inferDriverKind(model: string | null | undefined): ProviderDriverKind | null {
  const slug = model?.trim();
  if (!slug) return null;
  if (/^(?:gpt-|o[134](?:-|$)|codex)/iu.test(slug)) return ProviderDriverKind.make("codex");
  if (/^claude/iu.test(slug)) return ProviderDriverKind.make("claudeAgent");
  if (/^(?:gemini|antigravity)/iu.test(slug)) return ProviderDriverKind.make("antigravity");
  return null;
}

export interface ResolvedModelDisplay {
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly extraOptions: ReadonlyArray<string>;
  readonly driverKind: ProviderDriverKind | null;
  readonly providerName: string;
  readonly accentColor?: string | undefined;
}

export function resolveModelDisplay(
  input: {
    readonly model: string | null;
    readonly providerInstanceId?: ProviderInstanceId | string | null | undefined;
    readonly driver?: ProviderDriverKind | null | undefined;
    readonly options?: ReadonlyArray<ProviderOptionSelection> | undefined;
    readonly effort?: string | null | undefined;
  },
  providers: ReadonlyArray<ServerProvider>,
): ResolvedModelDisplay | null {
  const rawModel = input.model?.trim();
  if (!rawModel) return null;

  const byInstance = input.providerInstanceId
    ? providers.find((provider) => provider.instanceId === input.providerInstanceId)
    : undefined;
  const byModel =
    byInstance ??
    providers.find((provider) => {
      if (input.driver && provider.driver !== input.driver) return false;
      const slug = resolveSelectableModel(provider.driver, rawModel, provider.models);
      return provider.models.some((candidate) => candidate.slug === slug);
    }) ??
    (input.driver ? providers.find((provider) => provider.driver === input.driver) : undefined);

  const driverKind = byModel?.driver ?? input.driver ?? inferDriverKind(rawModel);
  const resolvedSlug = byModel
    ? (resolveSelectableModel(byModel.driver, rawModel, byModel.models) ?? rawModel)
    : rawModel;
  const catalogModel = byModel?.models.find((candidate) => candidate.slug === resolvedSlug);
  const modelLabel = catalogModel
    ? getTriggerDisplayModelName(catalogModel, byModel?.driver)
    : formatModelSlugName(rawModel);

  const options = input.options ?? [];
  let effortLabel: string | null = null;
  if (input.effort) {
    const choiceLabel = catalogModel?.capabilities?.optionDescriptors
      ?.filter((descriptor) => descriptor.type === "select")
      .flatMap((descriptor) => descriptor.options)
      .find((option) => option.id === input.effort)?.label;
    effortLabel = choiceLabel ?? formatEffortLabel(input.effort);
  } else if (options.length > 0) {
    if (byModel && catalogModel) {
      effortLabel = formatModelSelectionEffort(
        { instanceId: byModel.instanceId, model: catalogModel.slug, options: [...options] },
        byModel.models,
      );
    }
    if (!effortLabel) {
      const reasoning = options.find((option) => REASONING_OPTION_IDS.has(option.id));
      if (reasoning && typeof reasoning.value === "string") {
        effortLabel = formatEffortLabel(reasoning.value);
      }
    }
  }

  const extraOptions = options
    .filter((option) => !REASONING_OPTION_IDS.has(option.id))
    .map(({ id, value }) => `${id}=${value}`);

  return {
    modelLabel,
    effortLabel,
    extraOptions,
    driverKind,
    providerName: byModel?.displayName ?? driverKind ?? rawModel,
    accentColor: byModel?.accentColor,
  };
}

export function ModelDisplay({
  model,
  providerInstanceId,
  driver,
  options,
  effort,
  providers,
}: {
  readonly model: string | null;
  readonly providerInstanceId?: ProviderInstanceId | string | null | undefined;
  readonly driver?: ProviderDriverKind | null | undefined;
  readonly options?: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly effort?: string | null | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const resolved = resolveModelDisplay(
    { model, providerInstanceId, driver, options, effort },
    providers,
  );
  if (!resolved) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {resolved.driverKind && (
        <ProviderInstanceIcon
          driverKind={resolved.driverKind}
          displayName={resolved.providerName}
          accentColor={resolved.accentColor}
          size="compact"
        />
      )}
      <span className="font-medium text-foreground">{resolved.modelLabel}</span>
      {resolved.effortLabel && (
        <span className="text-muted-foreground">{resolved.effortLabel}</span>
      )}
      {resolved.extraOptions.length > 0 && (
        <span className="text-muted-foreground">{resolved.extraOptions.join(" · ")}</span>
      )}
    </span>
  );
}

function ordinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function formatHumanDate(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return iso;
  const date = new Date(timestamp);
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(date);
  const month = new Intl.DateTimeFormat("en-US", { month: "long" }).format(date);
  const day = Number(new Intl.DateTimeFormat("en-US", { day: "numeric" }).format(date));
  const year = new Intl.DateTimeFormat("en-US", { year: "numeric" }).format(date);
  return `${weekday}, ${month} ${ordinalDay(day)}, ${year}`;
}

export function formatExactTimestamp(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return iso;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "long",
  }).format(new Date(timestamp));
}
