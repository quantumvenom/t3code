import type { RunPreset } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { T, useGT } from "gt-react";
import { Button } from "../../components/ui/button";
import { SidebarMenuItem } from "../../components/ui/sidebar";

export function PromptModifiersPill({
  preset,
  onInspect,
  onOff,
}: {
  preset: RunPreset | null;
  onInspect: () => void;
  onOff: () => void;
}) {
  const gt = useGT();
  if (!preset) return null;
  return (
    <SidebarMenuItem className="min-w-0 basis-full">
      <div className="flex flex-wrap items-center gap-1 py-1" aria-label={gt`Active run preset`}>
        <Button size="xs" variant="secondary" onClick={onInspect}>
          {preset.name}
        </Button>
        <Button size="xs" variant="ghost" onClick={onInspect}>
          <T>Worker</T> · {preset.worker.model} · {preset.worker.effort}
        </Button>
        <Button size="xs" variant="ghost" onClick={onInspect}>
          <T>Reviewer</T> · {preset.reviewer.model} · {preset.reviewer.effort}
        </Button>
        <Button size="xs" variant="ghost" onClick={onInspect}>
          <T>Skills</T> · {preset.skills.length}
        </Button>
        <Button size="xs" variant="ghost" aria-label={gt`Turn off run preset`} onClick={onOff}>
          <T>Turn off</T>
        </Button>
      </div>
    </SidebarMenuItem>
  );
}
