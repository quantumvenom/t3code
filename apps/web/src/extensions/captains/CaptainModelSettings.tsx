import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_CAPTAIN_MODEL,
  type CaptainAuthorizedSubagent,
  type CaptainBoard,
  type CaptainProfile,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../../components/chat/TraitsPicker";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { ModelDisplay, formatEffortLabel } from "../modelDisplay";
import {
  buildCaptainModelCatalog,
  extractEffortFromOptions,
  findReasoningDescriptor,
  pickEffortForEntryModel,
  resolveCaptainModelSelection,
  selectionToCaptainModel,
} from "./captainModels";
import { Picture, useLabels } from "./Profiles";

const FALLBACK_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;
const MAX_SUBAGENTS = 24;

function subagentModelSig(provider: string, model: string, effort: string) {
  return JSON.stringify([provider.toLowerCase(), model.toLowerCase(), effort.toLowerCase()]);
}

export function CaptainModelSettings({
  environmentId,
  profile,
  board,
  writing,
  onChange,
}: {
  environmentId: EnvironmentId;
  profile: CaptainProfile;
  board: CaptainBoard;
  writing: boolean;
  onChange: (next: CaptainProfile) => void;
}) {
  const gt = useGT();
  const labels = useLabels();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const settings = useEnvironmentSettings(environmentId);

  const defaultSelection = resolveCaptainModelSelection(
    profile.defaultModel,
    providers,
    settings,
    null,
  );
  const [draftSubagentSelection, setDraftSubagentSelection] = useState<ModelSelection | null>(null);
  const activeSubagentSelection = draftSubagentSelection ?? defaultSelection;

  const pinned = new Map(
    [defaultSelection, activeSubagentSelection]
      .filter((item): item is ModelSelection => item !== null)
      .map((item) => [item.instanceId, item.model]),
  );
  const { entries, modelOptionsByInstance } = buildCaptainModelCatalog(
    providers,
    settings,
    null,
    pinned,
  );

  const defaultEntry = defaultSelection
    ? entries.find((entry) => entry.instanceId === defaultSelection.instanceId)
    : undefined;
  const subagentEntry = activeSubagentSelection
    ? entries.find((entry) => entry.instanceId === activeSubagentSelection.instanceId)
    : undefined;
  const defaultHasTraits =
    !!defaultEntry &&
    !!defaultSelection &&
    !!findReasoningDescriptor(defaultEntry, defaultSelection.model);
  const subagentHasTraits =
    !!subagentEntry &&
    !!activeSubagentSelection &&
    !!findReasoningDescriptor(subagentEntry, activeSubagentSelection.model);

  const [fallbackDraftEffort, setFallbackDraftEffort] = useState("low");
  const isCustomDefault =
    profile.defaultModel.model !== DEFAULT_CAPTAIN_MODEL.model ||
    profile.defaultModel.effort !== DEFAULT_CAPTAIN_MODEL.effort ||
    profile.defaultModel.provider !== DEFAULT_CAPTAIN_MODEL.provider;

  const atLimit = profile.authorizedSubagents.length >= MAX_SUBAGENTS;
  const authorizedCaptainIds = new Set(
    profile.authorizedSubagents
      .filter(
        (item): item is Extract<CaptainAuthorizedSubagent, { kind: "captain" }> =>
          item.kind === "captain",
      )
      .map((item) => item.profileId),
  );
  const authorizedProfileNames = new Set(
    profile.authorizedSubagents
      .filter(
        (item): item is Extract<CaptainAuthorizedSubagent, { kind: "profile" }> =>
          item.kind === "profile",
      )
      .map((item) => item.profile),
  );
  const authorizedModels = profile.authorizedSubagents.filter(
    (item): item is Extract<CaptainAuthorizedSubagent, { kind: "model" }> => item.kind === "model",
  );
  const authorizedModelSigs = new Set(
    authorizedModels.map((item) => subagentModelSig(item.provider, item.model, item.effort)),
  );

  const candidateSubagentModel = activeSubagentSelection
    ? selectionToCaptainModel(activeSubagentSelection, entries, fallbackDraftEffort)
    : { ...DEFAULT_CAPTAIN_MODEL, effort: fallbackDraftEffort };
  const draftAlreadyAdded = authorizedModelSigs.has(
    subagentModelSig(
      candidateSubagentModel.provider,
      candidateSubagentModel.model,
      candidateSubagentModel.effort,
    ),
  );

  const otherCaptains = board.profiles.filter((item) => item.id !== profile.id);
  const missingCaptainIds = [...authorizedCaptainIds].filter(
    (id) => !otherCaptains.some((item) => item.id === id),
  );
  const profileOptions = [
    ...new Set([...board.availableProfiles, ...authorizedProfileNames]),
  ].filter((name) => name !== profile.hermesProfile);

  function toggleCaptain(id: string, on: boolean) {
    const next = on
      ? [...profile.authorizedSubagents, { kind: "captain" as const, profileId: id }]
      : profile.authorizedSubagents.filter(
          (item) => !(item.kind === "captain" && item.profileId === id),
        );
    onChange({ ...profile, authorizedSubagents: next });
  }

  function toggleHermesProfile(name: string, on: boolean) {
    const next = on
      ? [...profile.authorizedSubagents, { kind: "profile" as const, profile: name }]
      : profile.authorizedSubagents.filter(
          (item) => !(item.kind === "profile" && item.profile === name),
        );
    onChange({ ...profile, authorizedSubagents: next });
  }

  function addModelSubagent() {
    if (atLimit || draftAlreadyAdded) return;
    onChange({
      ...profile,
      authorizedSubagents: [
        ...profile.authorizedSubagents,
        { kind: "model", ...candidateSubagentModel },
      ],
    });
  }

  function removeModelSubagent(target: Extract<CaptainAuthorizedSubagent, { kind: "model" }>) {
    const sig = subagentModelSig(target.provider, target.model, target.effort);
    onChange({
      ...profile,
      authorizedSubagents: profile.authorizedSubagents.filter(
        (item) =>
          !(
            item.kind === "model" &&
            subagentModelSig(item.provider, item.model, item.effort) === sig
          ),
      ),
    });
  }

  const fallbackEfforts =
    profile.defaultModel.effort &&
    !(FALLBACK_EFFORTS as readonly string[]).includes(profile.defaultModel.effort)
      ? [profile.defaultModel.effort, ...FALLBACK_EFFORTS]
      : [...FALLBACK_EFFORTS];

  return (
    <>
      <h2 className="text-xl font-semibold tracking-tight">{gt`Model & subagents`}</h2>
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{gt`Default model`}</h3>
          {isCustomDefault && (
            <Button
              size="xs"
              variant="ghost"
              disabled={writing}
              onClick={() => onChange({ ...profile, defaultModel: DEFAULT_CAPTAIN_MODEL })}
            >
              <RotateCcwIcon />
              {gt`Reset to default`}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{gt`Model and reasoning effort used for new chats and assignments by this Captain.`}</p>
        <div className="space-y-3 rounded-xl border bg-card p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{gt`Active default`}</span>
            <ModelDisplay
              model={profile.defaultModel.model}
              providerInstanceId={profile.defaultModel.provider || undefined}
              effort={profile.defaultModel.effort || undefined}
              providers={providers}
            />
          </div>
          {defaultSelection && entries.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={defaultSelection.instanceId}
                model={defaultSelection.model}
                lockedProvider={null}
                instanceEntries={entries}
                modelOptionsByInstance={modelOptionsByInstance}
                disabled={writing}
                triggerAriaLabel={gt`Default model`}
                onInstanceModelChange={(instanceId, model) => {
                  const nextEntry = entries.find((entry) => entry.instanceId === instanceId);
                  const effort = pickEffortForEntryModel(
                    nextEntry,
                    model,
                    profile.defaultModel.effort,
                  );
                  onChange({
                    ...profile,
                    defaultModel: { provider: instanceId, model, effort },
                  });
                }}
              />
              {defaultHasTraits && defaultEntry ? (
                <TraitsPicker
                  provider={defaultEntry.driverKind}
                  models={defaultEntry.models}
                  model={defaultSelection.model}
                  modelOptions={defaultSelection.options ?? []}
                  allowPromptInjectedEffort={false}
                  disabled={writing}
                  onModelOptionsChange={(options) => {
                    const effort = extractEffortFromOptions(
                      defaultEntry,
                      defaultSelection.model,
                      options,
                    );
                    onChange({
                      ...profile,
                      defaultModel: {
                        provider: defaultSelection.instanceId,
                        model: defaultSelection.model,
                        effort,
                      },
                    });
                  }}
                />
              ) : (
                <Select
                  disabled={writing}
                  value={profile.defaultModel.effort}
                  onValueChange={(value) => {
                    if (value === null) return;
                    onChange({
                      ...profile,
                      defaultModel: { ...profile.defaultModel, effort: value },
                    });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Default reasoning effort`}>
                    <SelectValue>
                      {formatEffortLabel(profile.defaultModel.effort) ??
                        profile.defaultModel.effort}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {fallbackEfforts.map((effort) => (
                      <SelectItem key={effort} value={effort}>
                        {formatEffortLabel(effort) ?? effort}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{gt`Reasoning effort`}</span>
              <div className="w-36">
                <Select
                  disabled={writing}
                  value={profile.defaultModel.effort}
                  onValueChange={(value) => {
                    if (value === null) return;
                    onChange({
                      ...profile,
                      defaultModel: { ...profile.defaultModel, effort: value },
                    });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Default reasoning effort`}>
                    <SelectValue>
                      {formatEffortLabel(profile.defaultModel.effort) ??
                        profile.defaultModel.effort}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {fallbackEfforts.map((effort) => (
                      <SelectItem key={effort} value={effort}>
                        {formatEffortLabel(effort) ?? effort}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">{gt`Authorized subagents`}</h3>
          <span className="text-xs text-muted-foreground">
            {profile.authorizedSubagents.length} / {MAX_SUBAGENTS}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{gt`Other Captains, local Hermes profiles, and provider models this Captain is authorized to use as subagents.`}</p>

        <fieldset className="space-y-1.5" disabled={writing}>
          <legend className="text-xs font-medium text-muted-foreground">{gt`Captains`}</legend>
          <div className="divide-y rounded-xl border bg-card">
            {otherCaptains.map((other) => {
              const checked = authorizedCaptainIds.has(other.id);
              return (
                <label
                  key={other.id}
                  className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-muted/40"
                >
                  <Checkbox
                    disabled={writing || (!checked && atLimit)}
                    checked={checked}
                    onCheckedChange={(on) => toggleCaptain(other.id, Boolean(on))}
                  />
                  <Picture profile={other} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{other.name}</span>
                  <span className="text-xs text-muted-foreground">{labels[other.role]}</span>
                </label>
              );
            })}
            {missingCaptainIds.map((id) => (
              <label
                key={id}
                className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-muted/40"
              >
                <Checkbox
                  disabled={writing}
                  checked
                  onCheckedChange={(on) => toggleCaptain(id, Boolean(on))}
                />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{id}</span>
                <span className="text-xs text-muted-foreground">{gt`Unavailable`}</span>
              </label>
            ))}
            {otherCaptains.length === 0 && missingCaptainIds.length === 0 && (
              <p className="px-4 py-3 text-xs text-muted-foreground">{gt`No other Captains available.`}</p>
            )}
          </div>
        </fieldset>

        <fieldset className="space-y-1.5" disabled={writing}>
          <legend className="text-xs font-medium text-muted-foreground">{gt`Hermes profiles`}</legend>
          <div className="divide-y rounded-xl border bg-card">
            {profileOptions.map((name) => {
              const checked = authorizedProfileNames.has(name);
              const available = board.availableProfiles.includes(name);
              return (
                <label
                  key={name}
                  className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-muted/40"
                >
                  <Checkbox
                    disabled={writing || (!checked && atLimit)}
                    checked={checked}
                    onCheckedChange={(on) => toggleHermesProfile(name, Boolean(on))}
                  />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{name}</span>
                  {!available && (
                    <span className="text-xs text-muted-foreground">{gt`Unavailable`}</span>
                  )}
                </label>
              );
            })}
            {profileOptions.length === 0 && (
              <p className="px-4 py-3 text-xs text-muted-foreground">{gt`No local Hermes profiles found.`}</p>
            )}
          </div>
        </fieldset>

        <fieldset className="space-y-2" disabled={writing}>
          <legend className="text-xs font-medium text-muted-foreground">{gt`Provider models`}</legend>
          <div className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              {activeSubagentSelection && entries.length > 0 ? (
                <>
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={activeSubagentSelection.instanceId}
                    model={activeSubagentSelection.model}
                    lockedProvider={null}
                    instanceEntries={entries}
                    modelOptionsByInstance={modelOptionsByInstance}
                    disabled={writing}
                    triggerAriaLabel={gt`Subagent provider model`}
                    onInstanceModelChange={(instanceId, model) => {
                      const nextEntry = entries.find((entry) => entry.instanceId === instanceId);
                      const descriptor = findReasoningDescriptor(nextEntry, model);
                      const effort = pickEffortForEntryModel(nextEntry, model, fallbackDraftEffort);
                      setDraftSubagentSelection(
                        createModelSelection(
                          instanceId,
                          model,
                          descriptor && effort ? [{ id: descriptor.id, value: effort }] : [],
                        ),
                      );
                    }}
                  />
                  {subagentHasTraits && subagentEntry ? (
                    <TraitsPicker
                      provider={subagentEntry.driverKind}
                      models={subagentEntry.models}
                      model={activeSubagentSelection.model}
                      modelOptions={activeSubagentSelection.options ?? []}
                      allowPromptInjectedEffort={false}
                      disabled={writing}
                      onModelOptionsChange={(options) => {
                        setDraftSubagentSelection(
                          createModelSelection(
                            activeSubagentSelection.instanceId,
                            activeSubagentSelection.model,
                            options,
                          ),
                        );
                      }}
                    />
                  ) : (
                    <div className="w-32">
                      <Select
                        disabled={writing}
                        value={fallbackDraftEffort}
                        onValueChange={(value) => {
                          if (value !== null) setFallbackDraftEffort(value);
                        }}
                      >
                        <SelectTrigger size="sm" aria-label={gt`Subagent reasoning effort`}>
                          <SelectValue>
                            {formatEffortLabel(fallbackDraftEffort) ?? fallbackDraftEffort}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {FALLBACK_EFFORTS.map((effort) => (
                            <SelectItem key={effort} value={effort}>
                              {formatEffortLabel(effort) ?? effort}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  )}
                </>
              ) : (
                <div className="w-36">
                  <Select
                    disabled={writing}
                    value={fallbackDraftEffort}
                    onValueChange={(value) => {
                      if (value !== null) setFallbackDraftEffort(value);
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Subagent reasoning effort`}>
                      <SelectValue>
                        {formatEffortLabel(fallbackDraftEffort) ?? fallbackDraftEffort}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {FALLBACK_EFFORTS.map((effort) => (
                        <SelectItem key={effort} value={effort}>
                          {formatEffortLabel(effort) ?? effort}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={writing || atLimit || draftAlreadyAdded}
                onClick={addModelSubagent}
              >
                <PlusIcon />
                {gt({ context: "verb, adds an item" })`Add`}
              </Button>
            </div>
            {authorizedModels.length > 0 ? (
              <div className="divide-y rounded-lg border">
                {authorizedModels.map((entry) => {
                  const sig = subagentModelSig(entry.provider, entry.model, entry.effort);
                  return (
                    <div
                      key={sig}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <ModelDisplay
                        model={entry.model}
                        providerInstanceId={entry.provider || undefined}
                        effort={entry.effort || undefined}
                        providers={providers}
                      />
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`Remove ${{ model: entry.model }}`}
                        disabled={writing}
                        onClick={() => removeModelSubagent(entry)}
                      >
                        <XIcon />
                      </Button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`No provider models authorized yet.`}</p>
            )}
          </div>
        </fieldset>
      </section>
    </>
  );
}
