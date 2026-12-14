import type { CaptainAutomation, CaptainConversation, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CalendarClockIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { requestConfirmDialog } from "../../confirmDialog";
import { randomUUID } from "../../lib/utils";
import type { BoardRequest } from "./useBoard";

const runRequestIds = new Map<string, string>();
const defaultTime = "09:00";

export function Automations({
  environmentId,
  chat,
  online,
  rule,
  setRule,
  writing,
  save,
  onRun,
}: {
  environmentId: EnvironmentId;
  chat: CaptainConversation;
  online: boolean;
  rule: CaptainAutomation | null;
  setRule: (rule: CaptainAutomation | null) => void;
  writing: boolean;
  save: BoardRequest;
  onRun: () => void;
}) {
  const gt = useGT();
  const profileId = chat.profileId;
  const days = [
    gt`Monday`,
    gt`Tuesday`,
    gt`Wednesday`,
    gt`Thursday`,
    gt`Friday`,
    gt`Saturday`,
    gt`Sunday`,
  ];
  const triggers = { daily: gt`Daily`, weekly: gt`Weekly`, manual: gt`Manual run` };
  const targets = { standing: gt`One standing chat`, assignment: gt`New assignment each run` };
  const templates = [
    {
      name: gt`Daily invoice & PO check`,
      trigger: "daily",
      instructions: gt`Compare the supplied invoices, POs and receipts. Flag discrepancies and missing source data.`,
    },
    {
      name: gt`Weekly vendor aging review`,
      trigger: "weekly",
      instructions: gt`Review the supplied aging report. Summarize overdue balances by vendor and list unresolved questions.`,
    },
    {
      name: gt`Upstream fork sync review`,
      trigger: "manual",
      instructions: gt`Review supplied upstream release notes against the fork changes. Identify conflicts, tests and rollback steps.`,
    },
  ] as const;
  function create(template?: (typeof templates)[number]) {
    setRule({
      id: randomUUID(),
      revision: -1,
      name: "",
      instructions: "",
      time: defaultTime,
      weekday: 0,
      trigger: "daily",
      enabled: true,
      target: "standing",
      ...template,
    });
  }
  async function run(item: CaptainAutomation) {
    const key = JSON.stringify([environmentId, profileId, item.id, item.revision]);
    const id = runRequestIds.get(key) ?? randomUUID();
    runRequestIds.set(key, id);
    if (
      await save({
        action: "runAutomation",
        id,
        profileId,
        automationId: item.id,
        revision: item.revision,
      })
    ) {
      if (runRequestIds.get(key) === id) runRequestIds.delete(key);
      onRun();
    }
  }
  async function remove(item: CaptainAutomation) {
    if (await requestConfirmDialog(gt`Delete this automation?`, { variant: "destructive" }))
      await save({
        action: "deleteAutomation",
        profileId,
        automationId: item.id,
        revision: item.revision,
      });
  }
  function persist(automation: CaptainAutomation) {
    return save({ action: "saveAutomation", profileId, automation });
  }
  async function submit(item: CaptainAutomation) {
    if (await persist({ ...item, name: item.name.trim(), time: item.time || defaultTime }))
      setRule(null);
  }
  const full = chat.automations.length >= 12;
  if (!rule)
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-tight">{gt`Automations`}</h2>
          <Button size="sm" variant="outline" disabled={writing || full} onClick={() => create()}>
            <PlusIcon />
            {gt`New automation`}
          </Button>
        </div>
        <div className="divide-y rounded-xl border bg-card">
          {!chat.automations.length && (
            <p className="p-4 text-sm text-muted-foreground">{gt`No automations`}</p>
          )}
          {chat.automations.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-3 p-4">
              <button
                type="button"
                className="flex min-w-36 flex-1 flex-col items-start gap-1 text-start text-sm hover:underline"
                disabled={writing}
                onClick={() => setRule(item)}
              >
                <span className="font-medium wrap-anywhere">{item.name}</span>
                <span className="text-xs text-muted-foreground">
                  {item.trigger === "weekly" ? days[item.weekday] : triggers[item.trigger]}{" "}
                  {item.trigger !== "manual" && item.time} · {targets[item.target]}
                </span>
              </button>
              <Switch
                size="sm"
                checked={item.enabled}
                aria-label={item.name}
                disabled={writing}
                onCheckedChange={(enabled) => void persist({ ...item, enabled })}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={writing || !item.enabled || !online}
                onClick={() => void run(item)}
              >
                <PlayIcon />
                {gt`Run now`}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Delete`}
                disabled={writing}
                onClick={() => void remove(item)}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </div>
        {!full && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">{gt`Start from a template`}</h3>
            <div className="divide-y rounded-xl border bg-card">
              {templates.map((template) => (
                <button
                  type="button"
                  key={template.name}
                  disabled={writing}
                  onClick={() => create(template)}
                  className="flex w-full items-center gap-3 p-4 text-start text-sm hover:bg-muted/60"
                >
                  <CalendarClockIcon className="size-4 text-muted-foreground" />
                  {template.name}
                  <PlusIcon className="ms-auto size-4 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{gt`Local schedules use Ubuntu time. No public webhook is exposed.`}</p>
      </>
    );
  return (
    <>
      <h2 className="text-xl font-semibold tracking-tight">
        {rule.revision < 0 ? gt`New automation` : gt`Edit automation`}
      </h2>
      <fieldset disabled={writing} className="space-y-5 text-sm">
        <div className="space-y-2">
          <label htmlFor="automation-name">{gt`Name`}</label>
          <Input
            id="automation-name"
            maxLength={80}
            value={rule.name}
            onChange={(e) => setRule({ ...rule, name: e.currentTarget.value })}
          />
        </div>
        <div className="space-y-2">
          <h3>{gt`Trigger`}</h3>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={rule.trigger !== "manual" ? "default" : "outline"}
              aria-pressed={rule.trigger !== "manual"}
              onClick={() => setRule({ ...rule, trigger: "daily" })}
            >{gt`On a schedule`}</Button>
            <Button
              size="sm"
              variant={rule.trigger === "manual" ? "default" : "outline"}
              aria-pressed={rule.trigger === "manual"}
              onClick={() => setRule({ ...rule, trigger: "manual" })}
            >
              {triggers.manual}
            </Button>
          </div>
          {rule.trigger !== "manual" && (
            <div className="space-y-2 rounded-xl border bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                {(["daily", "weekly"] as const).map((trigger) => (
                  <Button
                    variant={rule.trigger === trigger ? "secondary" : "ghost"}
                    key={trigger}
                    size="sm"
                    aria-pressed={rule.trigger === trigger}
                    onClick={() => setRule({ ...rule, trigger })}
                  >
                    {triggers[trigger]}
                  </Button>
                ))}
                <div>
                  <Input
                    nativeInput
                    type="time"
                    aria-label={gt`Ubuntu time`}
                    value={rule.time}
                    onChange={(e) => setRule({ ...rule, time: e.currentTarget.value })}
                  />
                </div>
                <span className="text-xs text-muted-foreground">{gt`Ubuntu time`}</span>
              </div>
              {rule.trigger === "weekly" && (
                <div className="flex flex-wrap gap-1">
                  {days.map((day, weekday) => (
                    <Button
                      variant={weekday === rule.weekday ? "secondary" : "ghost"}
                      size="sm"
                      key={day}
                      aria-pressed={weekday === rule.weekday}
                      onClick={() => setRule({ ...rule, weekday })}
                    >
                      {day}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="space-y-2">
          <h3>{gt`Thread`}</h3>
          <div className="flex flex-wrap gap-2">
            {(["standing", "assignment"] as const).map((target) => (
              <Button
                key={target}
                size="sm"
                variant={target === rule.target ? "default" : "outline"}
                aria-pressed={rule.target === target}
                onClick={() => setRule({ ...rule, target })}
              >
                {targets[target]}
              </Button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <label htmlFor="automation-instructions">{gt`Instructions`}</label>
          <Textarea
            rows={5}
            id="automation-instructions"
            maxLength={6000}
            value={rule.instructions}
            onChange={(e) => setRule({ ...rule, instructions: e.currentTarget.value })}
          />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <label className="me-auto flex items-center gap-2">
            <Switch
              size="sm"
              checked={rule.enabled}
              onCheckedChange={(enabled) => setRule({ ...rule, enabled })}
            />
            {gt`Enabled`}
          </label>
          <Button variant="ghost" onClick={() => setRule(null)}>{gt`Cancel`}</Button>
          <Button
            disabled={
              writing ||
              !rule.name.trim() ||
              !rule.instructions.trim() ||
              (rule.trigger !== "manual" && !rule.time)
            }
            onClick={() => void submit(rule)}
          >{gt`Save`}</Button>
        </div>
      </fieldset>
    </>
  );
}
