import { useBlocker } from "@tanstack/react-router";
import type {
  CaptainAutomation,
  CaptainBoard,
  CaptainProfile,
  CaptainRequest,
  EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BotIcon, FileTextIcon, MonitorIcon, Settings2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { requestConfirmDialog } from "../../confirmDialog";
import { cn, randomUUID } from "../../lib/utils";
import { Automations } from "./Automations";
import { AvatarEditor, Gateway, teams, useLabels } from "./Profiles";
import type { BoardRequest } from "./useBoard";

type FileName = "AGENTS.md" | "CREW.md";
type Edit = { file: FileName; text: string; version: string; original: string };
type Tab = "general" | "instructions" | "automations" | "environment";
const files = ["AGENTS.md", "CREW.md"] as const;

export function CaptainSettings({
  environmentId,
  initial,
  board,
  onClose,
  onCreated,
  onRemoved,
  request,
  writing,
}: {
  environmentId: EnvironmentId;
  initial: CaptainProfile | null;
  board: CaptainBoard;
  onClose: () => void;
  onCreated?: (id: string) => void;
  onRemoved?: () => void;
  request: BoardRequest;
  writing: boolean;
}) {
  const gt = useGT();
  const labels = useLabels();
  const [tab, setTab] = useState<Tab>("general");
  const [baseline] = useState<CaptainProfile>(
    () =>
      initial ?? {
        id: "p-" + randomUUID().replaceAll("-", "").slice(0, 12),
        role: "accounting",
        name: "",
        alias: "",
        description: "",
        notifications: true,
        avatar: null,
        skills: [],
        revision: -1,
      },
  );
  const [profile, setProfile] = useState(baseline);
  const [file, setFile] = useState<FileName>("AGENTS.md");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [rule, setRule] = useState<CaptainAutomation | null>(null);
  const [failed, setFailed] = useState(false);
  const chat = initial ? board.conversation : null;
  const doc = chat?.instructions[file];
  const name = profile.name.trim();
  const display = name || gt`New Captain`;
  const duplicate = board.profiles.some(
    (p) => p.id !== profile.id && p.name.toLowerCase() === name.toLowerCase(),
  );
  const aliasInvalid =
    !/^[a-zA-Z0-9_-]{0,32}$/.test(profile.alias) ||
    (!!profile.alias &&
      board.profiles.some(
        (p) => p.id !== profile.id && p.alias.toLowerCase() === profile.alias.toLowerCase(),
      ));
  const skills = board.availableSkills[profile.role];
  const profileDirty = JSON.stringify(profile) !== JSON.stringify(baseline);
  const contentDirty = !!rule || (!!edit && edit.original !== edit.text);
  const dirty = profileDirty || contentDirty;
  const tabs = [
    { id: "general", icon: Settings2Icon, title: gt`General` },
    { id: "instructions", icon: FileTextIcon, title: gt`Instructions` },
    { id: "automations", icon: BotIcon, title: gt`Automations` },
    { id: "environment", icon: MonitorIcon, title: gt`Environment` },
  ] as const;

  async function discard() {
    return !!(await requestConfirmDialog(gt`Discard unsaved changes?`, { variant: "destructive" }));
  }
  const released = useRef(false);
  useBlocker({
    shouldBlockFn: async () => !released.current && dirty && !(await discard()),
    enableBeforeUnload: () => !released.current && dirty,
  });
  async function close() {
    if (!writing && (!dirty || (await discard()))) onClose();
  }
  async function changeTab(next: Tab) {
    if (next === tab || writing) return;
    if (
      (contentDirty || (profileDirty && (next === "instructions" || next === "automations"))) &&
      !(await discard())
    )
      return;
    if (next === "instructions" || next === "automations") setProfile(baseline);
    setEdit(null);
    setRule(null);
    setFailed(false);
    setTab(next);
  }
  async function save(input: CaptainRequest) {
    const ok = await request(input);
    setFailed(!ok);
    return ok;
  }
  async function saveProfile() {
    if (await save({ action: "saveProfile", profile: { ...profile, name } })) {
      released.current = true;
      if (initial) onClose();
      else onCreated?.(profile.id);
    }
  }
  async function remove() {
    if (
      (await requestConfirmDialog(
        gt`Remove this Captain and stop its automations? Finish or cancel active assignments first.`,
        { variant: "destructive" },
      )) &&
      (await save({ action: "removeProfile", profileId: profile.id, revision: profile.revision }))
    ) {
      released.current = true;
      onRemoved?.();
    }
  }
  async function selectFile(next: FileName) {
    if (next !== file && (!contentDirty || (await discard()))) {
      setEdit(null);
      setFile(next);
      setFailed(false);
    }
  }
  async function saveFile() {
    if (
      edit &&
      (await save({
        action: "saveInstruction",
        profileId: profile.id,
        file,
        text: edit.text,
        version: edit.version,
      }))
    )
      setEdit(null);
  }
  const general = tab === "general";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogPopup className="h-[min(720px,88dvh)] max-w-[920px] overflow-hidden">
        <DialogTitle className="sr-only">
          {initial ? gt`Captain settings` : gt`New Captain`}
        </DialogTitle>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav className="flex shrink-0 gap-0.5 overflow-x-auto bg-muted/60 p-2 pe-12 sm:w-48 sm:flex-col sm:pe-2">
            {tabs.map(
              ({ id, icon: Icon, title }) =>
                (initial || id === "general" || id === "environment") && (
                  <button
                    key={id}
                    type="button"
                    aria-current={tab === id ? "page" : undefined}
                    onClick={() => void changeTab(id)}
                    className={cn(
                      "flex shrink-0 items-center gap-2 rounded-md px-2.5 py-2 text-start text-sm hover:bg-accent/60",
                      tab === id
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                    {title}
                  </button>
                ),
            )}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background/75">
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pt-7 pb-5 sm:px-8 sm:pt-10">
              {general && (
                <>
                  <div className="flex items-center gap-5">
                    <AvatarEditor
                      profile={profile}
                      disabled={writing}
                      onChange={(avatar) => setProfile((previous) => ({ ...previous, avatar }))}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <label
                        htmlFor="captains-name"
                        className="text-sm font-medium"
                      >{gt`Name`}</label>
                      <Input
                        id="captains-name"
                        maxLength={48}
                        value={profile.name}
                        disabled={writing}
                        onChange={(e) => setProfile({ ...profile, name: e.currentTarget.value })}
                      />
                      {duplicate && (
                        <p
                          role="alert"
                          className="text-xs text-destructive"
                        >{gt`This name is already in use.`}</p>
                      )}
                    </div>
                  </div>
                  <section className="space-y-2">
                    <h3 className="text-sm font-medium">{gt`Profile`}</h3>
                    <div className="divide-y rounded-xl border bg-card text-sm">
                      <div className="space-y-1 p-4">
                        <label htmlFor="captain-description">{gt`Description`}</label>
                        <p className="pb-1 text-xs text-muted-foreground">{gt`Shown next to its name everywhere`}</p>
                        <Textarea
                          rows={2}
                          id="captain-description"
                          maxLength={320}
                          value={profile.description}
                          disabled={writing}
                          onChange={(e) =>
                            setProfile({ ...profile, description: e.currentTarget.value })
                          }
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                        <div>
                          <label htmlFor="captain-alias">{gt`Alias`}</label>
                          <p className="text-xs text-muted-foreground">{gt`A short handle shown below the Captain’s name.`}</p>
                        </div>
                        <div className="w-48">
                          <Input
                            id="captain-alias"
                            value={profile.alias}
                            maxLength={32}
                            disabled={writing}
                            aria-invalid={aliasInvalid}
                            onChange={(e) =>
                              setProfile({ ...profile, alias: e.currentTarget.value })
                            }
                          />
                        </div>
                        {aliasInvalid && (
                          <p
                            role="alert"
                            className="text-xs text-destructive"
                          >{gt`Choose a unique alias using letters, numbers, underscores or hyphens.`}</p>
                        )}
                      </div>
                    </div>
                  </section>
                  <section className="space-y-2">
                    <h3 className="text-sm font-medium">{gt`Organize`}</h3>
                    <div className="divide-y rounded-xl border bg-card text-sm">
                      <label className="flex items-center justify-between gap-3 p-4">
                        <span>
                          {gt`Notifications`}
                          <span className="block text-xs text-muted-foreground">{gt`Show updates while Captains is open.`}</span>
                        </span>
                        <Switch
                          size="sm"
                          disabled={writing}
                          checked={profile.notifications}
                          onCheckedChange={(notifications) =>
                            setProfile({ ...profile, notifications })
                          }
                        />
                      </label>
                      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                        <span>{gt`Specialist role`}</span>
                        <div className="flex flex-wrap gap-1">
                          {teams.map((role) => (
                            <Button
                              key={role}
                              size="sm"
                              variant={role === profile.role ? "secondary" : "ghost"}
                              aria-pressed={role === profile.role}
                              disabled={writing}
                              onClick={() => {
                                if (role !== profile.role)
                                  setProfile({ ...profile, role, skills: [] });
                              }}
                            >
                              {labels[role]}
                            </Button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </section>
                  {initial && profile.id.startsWith("p-") && (
                    <div>
                      <Button
                        variant="destructive-outline"
                        size="sm"
                        disabled={writing}
                        onClick={() => void remove()}
                      >{gt`Remove Captain`}</Button>
                    </div>
                  )}
                </>
              )}
              {tab === "environment" && (
                <>
                  <h2 className="text-xl font-semibold tracking-tight">{gt`Environment`}</h2>
                  <section className="space-y-2">
                    <h3 className="text-sm font-medium">{gt`Where it runs`}</h3>
                    <dl className="divide-y rounded-xl border bg-card text-sm">
                      <div className="p-4">
                        <dt>{gt`Project`}</dt>
                        <dd className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
                          {chat?.workspace ?? gt`Hermes scratch workspace`}
                        </dd>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 p-4">
                        <dt>{gt`Crew runs on`}</dt>
                        <dd className="flex flex-wrap items-center gap-3">
                          {gt`Hermes · WSL Ubuntu`}
                          <Gateway board={board} failed={false} />
                        </dd>
                      </div>
                      <div className="p-4">
                        <dt>{gt`Permissions`}</dt>
                        <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">{gt`Advisory only. Workers use Kanban to read briefs, ask questions and report findings. They cannot send, post, pay or merge.`}</dd>
                      </div>
                    </dl>
                  </section>
                  <fieldset className="space-y-2" disabled={writing}>
                    <legend className="flex w-full justify-between text-sm font-medium">
                      {gt`Skills`}
                      <span className="text-xs text-muted-foreground">
                        {profile.skills.length} / 6
                      </span>
                    </legend>
                    <p className="text-xs text-muted-foreground">{gt`Selected skills guide new assignments. They grant no account access.`}</p>
                    <div className="divide-y rounded-xl border bg-card">
                      {[...new Set([...skills, ...profile.skills])].map((skill) => {
                        const checked = profile.skills.includes(skill);
                        return (
                          <label
                            key={skill}
                            className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-muted/40"
                          >
                            <Checkbox
                              disabled={writing || (!checked && profile.skills.length >= 6)}
                              checked={checked}
                              onCheckedChange={(on) =>
                                setProfile({
                                  ...profile,
                                  skills: on
                                    ? [...profile.skills, skill]
                                    : profile.skills.filter((s) => s !== skill),
                                })
                              }
                            />
                            <span className="wrap-anywhere">{skill}</span>
                            {!skills.includes(skill) && (
                              <span className="text-xs text-muted-foreground">{gt`Unavailable`}</span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                    {!skills.length && (
                      <p className="text-sm text-muted-foreground">{gt`No compatible skills installed.`}</p>
                    )}
                  </fieldset>
                </>
              )}
              {tab === "instructions" && doc && (
                <>
                  <div>
                    <h2 className="text-xl font-semibold tracking-tight">{gt`Instructions`}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{gt`What ${{ name: display }} and its crew follow, and what it keeps for itself`}</p>
                  </div>
                  <div className="flex min-h-80 flex-1 flex-col overflow-hidden rounded-xl border bg-card sm:flex-row">
                    <div className="flex shrink-0 gap-1 border-b p-2 sm:w-40 sm:flex-col sm:border-e sm:border-b-0">
                      {files.map((item) => (
                        <button
                          key={item}
                          type="button"
                          aria-current={file === item ? "true" : undefined}
                          disabled={writing}
                          className={cn(
                            "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted",
                            item === file && "bg-muted font-medium",
                          )}
                          onClick={() => void selectFile(item)}
                        >
                          <FileTextIcon className="size-4 text-muted-foreground" />
                          {item}
                        </button>
                      ))}
                    </div>
                    {!edit && !doc.text ? (
                      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-5 text-center">
                        <FileTextIcon className="mb-2 size-12 stroke-1 text-muted-foreground/50" />
                        <h3 className="font-medium">{gt`No instructions yet`}</h3>
                        <p className="text-sm text-muted-foreground">{gt`Type /agents or /crew followed by instructions in chat, or write them here.`}</p>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEdit({ ...doc, file, original: doc.text })}
                        >{gt`Write it yourself`}</Button>
                      </div>
                    ) : (
                      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        <textarea
                          aria-label={file}
                          spellCheck={false}
                          disabled={writing}
                          value={edit?.text ?? doc.text}
                          maxLength={8000}
                          onChange={(e) =>
                            setEdit({
                              ...(edit ?? { file, original: doc.text, version: doc.version }),
                              text: e.currentTarget.value,
                            })
                          }
                          className="min-h-0 flex-1 resize-none p-4 font-mono text-sm leading-relaxed outline-none focus-visible:inset-ring-1 focus-visible:inset-ring-ring"
                        />
                        <div className="flex items-center justify-between border-t p-3">
                          <span className="text-xs text-muted-foreground">
                            {contentDirty ? gt`Unsaved changes` : gt`Markdown`}
                          </span>
                          <Button
                            disabled={writing || !contentDirty}
                            onClick={() => void saveFile()}
                          >{gt`Save`}</Button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
              {tab === "automations" && chat && (
                <Automations
                  environmentId={environmentId}
                  chat={chat}
                  online={board.online}
                  rule={rule}
                  setRule={setRule}
                  save={save}
                  writing={writing}
                  onRun={onClose}
                />
              )}
            </div>
            {(failed || general || tab === "environment") && (
              <div className="flex shrink-0 items-center justify-end gap-4 border-t px-6 py-3">
                {failed && (
                  <p
                    role="alert"
                    className="me-auto text-xs text-destructive"
                  >{gt`Couldn’t save. Refresh Captains and try again.`}</p>
                )}
                {(general || tab === "environment") && (
                  <Button
                    disabled={
                      writing ||
                      !name ||
                      duplicate ||
                      aliasInvalid ||
                      profile.skills.some((s) => !skills.includes(s)) ||
                      !profileDirty ||
                      (!initial && board.profiles.length >= 16)
                    }
                    onClick={() => void saveProfile()}
                  >
                    {writing ? gt`Saving…` : initial ? gt`Save profile` : gt`Create Captain`}
                  </Button>
                )}
                {!initial && board.profiles.length >= 16 && (
                  <p role="alert">{gt`You can have up to 16 Captains.`}</p>
                )}
              </div>
            )}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
