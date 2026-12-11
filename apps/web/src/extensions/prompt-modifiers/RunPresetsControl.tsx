import { Settings2Icon, MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { presetInstructions } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import {
  PROCUREMENT_ORCHESTRATOR,
  parsePreset,
  presetRoleChoices,
  validatePresetCapabilities,
  type RunPreset,
} from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { Popover, PopoverTrigger, PopoverPopup } from "../../components/ui/popover";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "../../components/ui/select";
import { usePresetStore, presetScope, presetsForEnvironment } from "./presetStore";
import { PromptModifiersPill } from "./PromptModifiersPill";
import { serverEnvironment } from "../../state/server";
import { usePresetParentProvider, usePresetWorkspace } from "./parentProvider";
import { ModelDisplay, formatEffortLabel, resolveModelDisplay } from "../modelDisplay";

export function RunPresetsControl({
  environmentId,
  target,
}: {
  environmentId: EnvironmentId;
  target: ComposerThreadTarget;
}) {
  const scope = presetScope(environmentId, target);
  return <ScopedControl key={scope} environmentId={environmentId} target={target} scope={scope} />;
}

function ScopedControl({
  environmentId,
  target,
  scope,
}: {
  environmentId: EnvironmentId;
  target: ComposerThreadTarget;
  scope: string;
}) {
  const gt = useGT();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const parentInstanceId = usePresetParentProvider(environmentId, target);
  const cwd = usePresetWorkspace(environmentId, target);
  const choices = presetRoleChoices(providers, cwd);
  const [open, setOpen] = useState(false);
  const definitions = usePresetStore((state) => state.definitions);
  const selection = usePresetStore((state) => state.selections[scope]);
  const [showPresets, setShowPresets] = useState(Boolean(selection));
  const presets = presetsForEnvironment(environmentId, definitions);
  const active = presets.find((preset) => preset.id === selection?.id) ?? null;
  const [preview, setPreview] = useState<RunPreset>(active ?? PROCUREMENT_ORCHESTRATOR);
  const [editing, setEditing] = useState(false);
  const [editor, setEditor] = useState<RunPreset>(preview);
  const [skills, setSkills] = useState(preview.skills.join(", "));
  const [roleSkills, setRoleSkills] = useState({
    worker: (preview.worker.skills ?? []).join(", "),
    reviewer: (preview.reviewer.skills ?? []).join(", "),
  });
  const [error, setError] = useState(false);
  const draft = useComposerDraftStore((state) => state.getComposerDraft(target)?.prompt ?? "");
  const off = () => {
    usePresetStore.getState().select(scope, null);
    setOpen(false);
    document.querySelector<HTMLElement>('[data-lexical-editor="true"]')?.focus();
  };
  const added = presetInstructions(
    validatePresetCapabilities(preview, providers, parentInstanceId, cwd) ?? preview,
    draft,
  );
  return (
    <>
      <SidebarMenuItem className="shrink-0">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <SidebarMenuButton
                size="icon"
                aria-label={selection ? gt`Run Presets` : gt`Utilities`}
              >
                {selection ? <Settings2Icon /> : <MoreHorizontalIcon />}
              </SidebarMenuButton>
            }
          />
          <PopoverPopup side="top" align="start" width="lg" padding="none">
            <div className="rounded-lg bg-popover p-4 text-popover-foreground">
              {!showPresets ? (
                <Button size="xs" variant="ghost" onClick={() => setShowPresets(true)}>
                  <T>Run Presets</T>
                </Button>
              ) : (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-medium">
                      <T>Run Presets</T>
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      <T>
                        Applies to future sends in this thread. The native model picker owns the
                        parent model.
                      </T>
                    </p>
                  </div>
                  <Select
                    value={preview.id}
                    onValueChange={(id) => {
                      const preset = presets.find((entry) => entry.id === id);
                      if (preset) {
                        setPreview(preset);
                        setEditing(false);
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Run preset`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {presets.map((preset) => (
                        <SelectItem key={preset.id} value={preset.id}>
                          {preset.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  {selection && active?.revision !== selection.revision && (
                    <p role="alert" className="text-xs text-destructive">
                      <T>
                        This preset changed. Review and apply it again before sending, or turn it
                        off.
                      </T>
                    </p>
                  )}
                  <section className="space-y-2 text-xs">
                    <h4 className="font-medium">
                      <T>Model &amp; skill routing</T>
                    </h4>
                    <p>
                      <T>Parent · current native model</T>
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-muted-foreground">
                        <T>Worker</T>
                      </span>
                      <ModelDisplay
                        model={preview.worker.model}
                        providerInstanceId={preview.worker.instanceId}
                        effort={preview.worker.effort}
                        providers={providers}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-muted-foreground">
                        <T>Reviewer</T>
                      </span>
                      <ModelDisplay
                        model={preview.reviewer.model}
                        providerInstanceId={preview.reviewer.instanceId}
                        effort={preview.reviewer.effort}
                        providers={providers}
                      />
                    </div>
                    <p>
                      <T>Parent skills</T> · {preview.skills.join(", ")}
                    </p>
                    <p>
                      <T>Worker skills</T> · {(preview.worker.skills ?? []).join(", ")}
                    </p>
                    <p>
                      <T>Reviewer skills</T> · {(preview.reviewer.skills ?? []).join(", ")}
                    </p>
                    <p className="text-muted-foreground">
                      <T>
                        Role routing is validated and compiled by the server. The native picker owns
                        the parent model. Choosing a preset starts no agents or skill mutations.
                      </T>
                    </p>
                  </section>
                  <section className="space-y-2">
                    <h4 className="text-xs font-medium">
                      <T>Prompt Modifiers / Added instructions</T>
                    </h4>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-2xs">
                      {added}
                    </pre>
                  </section>
                  {editing && (
                    <div className="space-y-2">
                      <label className="block space-y-1 text-xs">
                        <span>
                          <T>Preset name</T>
                        </span>
                        <Input
                          value={editor.name}
                          onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1 text-xs">
                          <span>
                            <T>Worker model</T>
                          </span>
                          <Select
                            value={JSON.stringify([editor.worker.instanceId, editor.worker.model])}
                            onValueChange={(value) => {
                              const choice = choices.find(
                                (choice) =>
                                  JSON.stringify([choice.instanceId, choice.model]) === value,
                              );
                              if (choice)
                                setEditor({
                                  ...editor,
                                  worker: {
                                    ...editor.worker,
                                    model: choice.model,
                                    instanceId: choice.instanceId,
                                    effort: choice.efforts[0]!,
                                  },
                                });
                            }}
                          >
                            <SelectTrigger size="sm">
                              <SelectValue>
                                {resolveModelDisplay(
                                  {
                                    model: editor.worker.model,
                                    providerInstanceId: editor.worker.instanceId,
                                  },
                                  providers,
                                )?.modelLabel ?? editor.worker.model}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {choices.map((choice) => (
                                <SelectItem
                                  key={JSON.stringify([choice.instanceId, choice.model])}
                                  value={JSON.stringify([choice.instanceId, choice.model])}
                                >
                                  {choice.providerName} · {choice.name}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </label>
                        <label className="block space-y-1 text-xs">
                          <span>
                            <T>Worker effort</T>
                          </span>
                          <Select
                            value={editor.worker.effort}
                            onValueChange={(value) => {
                              if (value)
                                setEditor({
                                  ...editor,
                                  worker: { ...editor.worker, effort: value },
                                });
                            }}
                          >
                            <SelectTrigger size="sm">
                              <SelectValue>
                                {formatEffortLabel(editor.worker.effort) ?? editor.worker.effort}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {(
                                choices.find(
                                  (choice) =>
                                    choice.model === editor.worker.model &&
                                    (!editor.worker.instanceId ||
                                      choice.instanceId === editor.worker.instanceId),
                                )?.efforts ?? []
                              ).map((effort) => (
                                <SelectItem key={effort} value={effort}>
                                  {formatEffortLabel(effort) ?? effort}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </label>
                        <label className="block space-y-1 text-xs">
                          <span>
                            <T>Reviewer model</T>
                          </span>
                          <Select
                            value={JSON.stringify([
                              editor.reviewer.instanceId,
                              editor.reviewer.model,
                            ])}
                            onValueChange={(value) => {
                              const choice = choices.find(
                                (choice) =>
                                  JSON.stringify([choice.instanceId, choice.model]) === value,
                              );
                              if (choice)
                                setEditor({
                                  ...editor,
                                  reviewer: {
                                    ...editor.reviewer,
                                    model: choice.model,
                                    instanceId: choice.instanceId,
                                    effort: choice.efforts[0]!,
                                  },
                                });
                            }}
                          >
                            <SelectTrigger size="sm">
                              <SelectValue>
                                {resolveModelDisplay(
                                  {
                                    model: editor.reviewer.model,
                                    providerInstanceId: editor.reviewer.instanceId,
                                  },
                                  providers,
                                )?.modelLabel ?? editor.reviewer.model}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {choices.map((choice) => (
                                <SelectItem
                                  key={JSON.stringify([choice.instanceId, choice.model])}
                                  value={JSON.stringify([choice.instanceId, choice.model])}
                                >
                                  {choice.providerName} · {choice.name}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </label>
                        <label className="block space-y-1 text-xs">
                          <span>
                            <T>Reviewer effort</T>
                          </span>
                          <Select
                            value={editor.reviewer.effort}
                            onValueChange={(value) => {
                              if (value)
                                setEditor({
                                  ...editor,
                                  reviewer: { ...editor.reviewer, effort: value },
                                });
                            }}
                          >
                            <SelectTrigger size="sm">
                              <SelectValue>
                                {formatEffortLabel(editor.reviewer.effort) ??
                                  editor.reviewer.effort}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {(
                                choices.find(
                                  (choice) =>
                                    choice.model === editor.reviewer.model &&
                                    (!editor.reviewer.instanceId ||
                                      choice.instanceId === editor.reviewer.instanceId),
                                )?.efforts ?? []
                              ).map((effort) => (
                                <SelectItem key={effort} value={effort}>
                                  {formatEffortLabel(effort) ?? effort}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </label>
                      </div>
                      <label className="block space-y-1 text-xs">
                        <span>
                          <T>Skills (comma-separated names)</T>
                        </span>
                        <Input value={skills} onChange={(event) => setSkills(event.target.value)} />
                      </label>
                      {(["worker", "reviewer"] as const).map((role) => (
                        <label key={role} className="block space-y-1 text-xs">
                          <span>
                            {role === "worker" ? <T>Worker skills</T> : <T>Reviewer skills</T>}
                          </span>
                          <Input
                            value={roleSkills[role]}
                            onChange={(event) =>
                              setRoleSkills({ ...roleSkills, [role]: event.target.value })
                            }
                          />
                        </label>
                      ))}
                      <label className="block space-y-1 text-xs">
                        <span>
                          <T>Added instructions</T>
                        </span>
                        <Textarea
                          rows={4}
                          value={editor.instructions}
                          onChange={(event) =>
                            setEditor({ ...editor, instructions: event.target.value })
                          }
                        />
                      </label>
                      {error && (
                        <p role="alert" className="text-xs text-destructive">
                          <T>
                            Invalid preset. Check the name, role models, effort, skills, and
                            instructions.
                          </T>
                        </p>
                      )}
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          const preset = parsePreset({
                            ...editor,
                            worker: {
                              ...editor.worker,
                              skills: roleSkills.worker
                                .split(",")
                                .map((skill) => skill.trim())
                                .filter(Boolean),
                            },
                            reviewer: {
                              ...editor.reviewer,
                              skills: roleSkills.reviewer
                                .split(",")
                                .map((skill) => skill.trim())
                                .filter(Boolean),
                            },
                            skills: skills
                              .split(",")
                              .map((skill) => skill.trim())
                              .filter(Boolean),
                            revision:
                              (presets.find((preset) => preset.id === editor.id)?.revision ?? 0) +
                              1,
                          });
                          if (
                            !preset ||
                            !validatePresetCapabilities(preset, providers, parentInstanceId, cwd)
                          ) {
                            setError(true);
                            return;
                          }
                          usePresetStore.getState().save(environmentId, preset);
                          setPreview(preset);
                          setEditing(false);
                          setError(false);
                        }}
                      >
                        <T>Save preset</T>
                      </Button>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        const custom = {
                          ...preview,
                          id: `custom-${Date.now().toString(36)}`,
                          revision: 1,
                        };
                        setEditor(custom);
                        setRoleSkills({
                          worker: (custom.worker.skills ?? []).join(", "),
                          reviewer: (custom.reviewer.skills ?? []).join(", "),
                        });
                        setSkills(custom.skills.join(", "));
                        setEditing(true);
                        setError(false);
                      }}
                    >
                      <T>Create custom preset</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setEditor(preview);
                        setRoleSkills({
                          worker: (preview.worker.skills ?? []).join(", "),
                          reviewer: (preview.reviewer.skills ?? []).join(", "),
                        });
                        setSkills(preview.skills.join(", "));
                        setEditing(true);
                        setError(false);
                      }}
                    >
                      <T>Edit preset</T>
                    </Button>
                    <Button
                      size="xs"
                      onClick={() => {
                        const validated = validatePresetCapabilities(
                          preview,
                          providers,
                          parentInstanceId,
                          cwd,
                        );
                        if (!validated) {
                          setError(true);
                          setEditing(true);
                          return;
                        }
                        usePresetStore.getState().select(scope, preview);
                        setOpen(false);
                      }}
                    >
                      <T>Apply to this thread</T>
                    </Button>
                    {selection && (
                      <Button size="xs" variant="ghost" onClick={off}>
                        <T>Turn off</T>
                      </Button>
                    )}
                  </div>
                  <p className="text-3xs text-muted-foreground">
                    <T>
                      Turn off affects future sends. Instructions already submitted remain in
                      conversation history.
                    </T>
                  </p>
                </div>
              )}
            </div>
          </PopoverPopup>
        </Popover>
      </SidebarMenuItem>
      <PromptModifiersPill
        preset={active}
        providers={providers}
        onInspect={() => setOpen(true)}
        onOff={off}
      />
    </>
  );
}
