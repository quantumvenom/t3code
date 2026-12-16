import type { CaptainBoard, CaptainProfile, CaptainRequest } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FolderGit2Icon, PlusIcon, SearchIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import type { BoardRequest } from "./useBoard";

const SKILL_SLUG_RE = /^[a-z0-9-]{1,64}$/;
const MAX_SKILLS = 32;

function slugifySkillName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function CaptainSkillsSettings({
  profile,
  board,
  writing,
  isExisting,
  profileDirty,
  onChange,
  save,
  onSkillCreated,
}: {
  profile: CaptainProfile;
  board: CaptainBoard;
  writing: boolean;
  isExisting: boolean;
  profileDirty: boolean;
  onChange: (next: CaptainProfile) => void;
  save: BoardRequest;
  onSkillCreated: (skillName: string, attachedOnServer: boolean) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "repo" | "profile" | "hermes">("all");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newBody, setNewBody] = useState("");
  const [attachNew, setAttachNew] = useState(true);

  const catalog = board.skillCatalog ?? [];
  const catalogByName = new Map(catalog.map((item) => [item.name, item]));
  const fallbackNames = board.availableSkills[profile.role] ?? [];
  const allNames = [
    ...new Set([...catalog.map((item) => item.name), ...fallbackNames, ...profile.skills]),
  ];

  const normalizedQuery = query.trim().toLowerCase();
  const filteredNames = allNames.filter((name) => {
    const entry = catalogByName.get(name);
    if (sourceFilter !== "all" && entry?.source !== sourceFilter) return false;
    if (!normalizedQuery) return true;
    return (
      name.toLowerCase().includes(normalizedQuery) ||
      (entry?.description.toLowerCase().includes(normalizedQuery) ?? false)
    );
  });

  const slug = slugifySkillName(newName);
  const slugInvalid = !!newName.trim() && !SKILL_SLUG_RE.test(slug);
  const slugExists = !!slug && allNames.includes(slug);
  const canCreate =
    !!board.skillRepoPath && !!slug && !slugInvalid && !slugExists && !!newBody.trim() && !writing;

  async function handleCreateSkill() {
    if (!canCreate) return;
    const shouldAttachOnServer = isExisting && attachNew && !profileDirty;
    const payload: CaptainRequest = {
      action: "createSkill",
      ...(isExisting ? { profileId: profile.id } : {}),
      name: slug,
      description: newDesc.trim(),
      body: newBody.trim(),
      ...(shouldAttachOnServer ? { attachToProfile: true } : {}),
    };
    const ok = await save(payload);
    if (ok) {
      setCreating(false);
      setNewName("");
      setNewDesc("");
      setNewBody("");
      if (
        attachNew &&
        !shouldAttachOnServer &&
        !profile.skills.includes(slug) &&
        profile.skills.length < MAX_SKILLS
      ) {
        onChange({ ...profile, skills: [...profile.skills, slug] });
      }
      onSkillCreated(slug, shouldAttachOnServer);
    }
  }

  const sourceLabels = {
    repo: gt`Repo`,
    profile: gt`Profile`,
    hermes: gt`Hermes`,
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{gt`Skills`}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {gt`Select or remove skills for this Captain. Changes sync to its Hermes profile, and new skills save directly to your skill repo.`}
          </p>
        </div>
        {board.skillRepoPath && !creating && (
          <Button size="sm" variant="outline" disabled={writing} onClick={() => setCreating(true)}>
            <PlusIcon />
            {gt`New skill`}
          </Button>
        )}
      </div>

      {board.skillRepoPath && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <FolderGit2Icon className="size-3.5 shrink-0" />
          <span className="truncate font-mono">{board.skillRepoPath}</span>
        </div>
      )}

      {creating && (
        <fieldset disabled={writing} className="space-y-3 rounded-xl border bg-card p-4 text-sm">
          <div className="flex items-center justify-between">
            <h3 className="font-medium">{gt`Create skill in repo`}</h3>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Close`}
              onClick={() => setCreating(false)}
            >
              <XIcon />
            </Button>
          </div>
          <div className="space-y-1">
            <label htmlFor="captain-new-skill-name" className="text-xs font-medium">
              {gt`Skill name`}
            </label>
            <Input
              id="captain-new-skill-name"
              maxLength={64}
              placeholder="vendor-followup"
              value={newName}
              aria-invalid={slugInvalid || slugExists}
              onChange={(e) => setNewName(e.currentTarget.value)}
            />
            {slug && slug !== newName.trim() && (
              <p className="text-2xs text-muted-foreground">
                {gt`Saved as`} <span className="font-mono">{slug}</span>
              </p>
            )}
            {slugInvalid && (
              <p role="alert" className="text-xs text-destructive">
                {gt`Use lowercase letters, numbers, and hyphens only.`}
              </p>
            )}
            {slugExists && (
              <p role="alert" className="text-xs text-destructive">
                {gt`A skill with this name already exists.`}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="captain-new-skill-desc" className="text-xs font-medium">
              {gt`Description`}
            </label>
            <Input
              id="captain-new-skill-desc"
              maxLength={320}
              placeholder={gt`Short summary of when and how to use this skill`}
              value={newDesc}
              onChange={(e) => setNewDesc(e.currentTarget.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="captain-new-skill-body" className="text-xs font-medium">
              {gt`Instructions (Markdown)`}
            </label>
            <Textarea
              id="captain-new-skill-body"
              rows={6}
              maxLength={12000}
              placeholder={gt`# Skill Title\n\nDescribe the workflow, evidence rules, and guardrails…`}
              value={newBody}
              onChange={(e) => setNewBody(e.currentTarget.value)}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={attachNew}
                onCheckedChange={(checked) => setAttachNew(!!checked)}
              />
              {gt`Attach to this Captain`}
            </label>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                {gt`Cancel`}
              </Button>
              <Button size="sm" disabled={!canCreate} onClick={() => void handleCreateSkill()}>
                {gt`Save to skill repo`}
              </Button>
            </div>
          </div>
        </fieldset>
      )}

      {profile.skills.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>{gt`Selected skills`}</span>
            <span>
              {profile.skills.length} / {MAX_SKILLS}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {profile.skills.map((skill) => (
              <span
                key={skill}
                className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-1 text-xs"
              >
                <span className="font-mono">{skill}</span>
                <button
                  type="button"
                  disabled={writing}
                  aria-label={gt`Remove ${{ name: skill }}`}
                  className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() =>
                    onChange({
                      ...profile,
                      skills: profile.skills.filter((s) => s !== skill),
                    })
                  }
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            ))}
          </div>
        </section>
      )}

      <fieldset className="space-y-2.5" disabled={writing}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-48 flex-1 items-center gap-2">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              placeholder={gt`Search skills…`}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ["all", gt`All`],
                ["repo", gt`Repo`],
                ["profile", gt`Profile`],
                ["hermes", gt`Hermes`],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="xs"
                variant={sourceFilter === key ? "secondary" : "ghost"}
                aria-pressed={sourceFilter === key}
                onClick={() => setSourceFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="divide-y rounded-xl border bg-card">
          {filteredNames.map((skill) => {
            const checked = profile.skills.includes(skill);
            const entry = catalogByName.get(skill);
            const available = catalogByName.has(skill) || fallbackNames.includes(skill);
            return (
              <label
                key={skill}
                className="flex cursor-pointer items-start gap-3 px-4 py-2.5 text-sm hover:bg-muted/40"
              >
                <Checkbox
                  className="mt-0.5"
                  disabled={writing || (!checked && profile.skills.length >= MAX_SKILLS)}
                  checked={checked}
                  onCheckedChange={(on) =>
                    onChange({
                      ...profile,
                      skills: on
                        ? [...profile.skills, skill]
                        : profile.skills.filter((s) => s !== skill),
                    })
                  }
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-medium wrap-anywhere">{skill}</span>
                    {entry && (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                        {sourceLabels[entry.source]}
                      </span>
                    )}
                    {!available && (
                      <span className="text-xs text-muted-foreground">{gt`Unavailable`}</span>
                    )}
                  </div>
                  {entry?.description && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {entry.description}
                    </p>
                  )}
                </div>
              </label>
            );
          })}
          {!filteredNames.length && (
            <p className="p-4 text-sm text-muted-foreground">{gt`No matching skills found.`}</p>
          )}
        </div>
      </fieldset>
    </>
  );
}
