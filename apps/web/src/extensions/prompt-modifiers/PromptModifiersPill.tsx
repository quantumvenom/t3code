import type { ServerProvider } from "@t3tools/contracts";
import type { RunPreset } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { T, useGT } from "gt-react";
import { Button } from "../../components/ui/button";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { SidebarMenuItem } from "../../components/ui/sidebar";
import { ModelDisplay } from "../modelDisplay";

export function PromptModifiersPill({
  preset,
  providers,
  onInspect,
  onOff,
}: {
  preset: RunPreset | null;
  providers: ReadonlyArray<ServerProvider>;
  onInspect: () => void;
  onOff: () => void;
}) {
  const gt = useGT();
  if (!preset) return null;
  const workerSkills = preset.worker.skills ?? [];
  const reviewerSkills = preset.reviewer.skills ?? [];
  const totalSkills = new Set([...preset.skills, ...workerSkills, ...reviewerSkills]).size;
  return (
    <SidebarMenuItem className="min-w-0 basis-full">
      <div className="flex flex-wrap items-center gap-1 py-1" aria-label={gt`Active run preset`}>
        <SharedTooltipTrigger
          side="top"
          render={<Button size="xs" variant="secondary" onClick={onInspect} />}
          label={
            <div className="flex flex-col gap-1">
              <strong className="font-semibold">{preset.name}</strong>
              <span className="text-muted-foreground">
                <T>Click to edit or preview instructions</T>
              </span>
            </div>
          }
        >
          {preset.name}
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          side="top"
          render={<Button size="xs" variant="ghost" onClick={onInspect} />}
          label={
            <div className="flex flex-col gap-1">
              <strong className="font-semibold">
                <T>Worker</T>
              </strong>
              <ModelDisplay
                model={preset.worker.model}
                providerInstanceId={preset.worker.instanceId}
                effort={preset.worker.effort}
                providers={providers}
              />
              {workerSkills.length > 0 && (
                <span className="text-muted-foreground">{workerSkills.join(", ")}</span>
              )}
            </div>
          }
        >
          <T>Worker</T>
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          side="top"
          render={<Button size="xs" variant="ghost" onClick={onInspect} />}
          label={
            <div className="flex flex-col gap-1">
              <strong className="font-semibold">
                <T>Reviewer</T>
              </strong>
              <ModelDisplay
                model={preset.reviewer.model}
                providerInstanceId={preset.reviewer.instanceId}
                effort={preset.reviewer.effort}
                providers={providers}
              />
              {reviewerSkills.length > 0 && (
                <span className="text-muted-foreground">{reviewerSkills.join(", ")}</span>
              )}
            </div>
          }
        >
          <T>Reviewer</T>
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          side="top"
          render={<Button size="xs" variant="ghost" onClick={onInspect} />}
          label={
            <div className="flex flex-col gap-1">
              <strong className="font-semibold">
                <T>Skills</T>
              </strong>
              {preset.skills.length > 0 && (
                <span>
                  <T>Parent skills</T>: {preset.skills.join(", ")}
                </span>
              )}
              {workerSkills.length > 0 && (
                <span>
                  <T>Worker skills</T>: {workerSkills.join(", ")}
                </span>
              )}
              {reviewerSkills.length > 0 && (
                <span>
                  <T>Reviewer skills</T>: {reviewerSkills.join(", ")}
                </span>
              )}
              {totalSkills === 0 && (
                <span className="text-muted-foreground">
                  <T>None configured</T>
                </span>
              )}
            </div>
          }
        >
          <T>Skills</T> · {totalSkills}
        </SharedTooltipTrigger>
        <Button size="xs" variant="ghost" aria-label={gt`Turn off run preset`} onClick={onOff}>
          <T>Turn off</T>
        </Button>
      </div>
    </SidebarMenuItem>
  );
}
