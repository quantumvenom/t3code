import type { CaptainBoard, CaptainProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CameraIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { cn, randomUUID } from "../../lib/utils";

export const teams = ["procurement", "accounting", "maintenance"] as const;
export function useLabels() {
  const gt = useGT();
  return {
    procurement: gt`Procurement`,
    accounting: gt`Accounting`,
    maintenance: gt`Platform maintenance`,
    review: gt`Independent review`,
    operations: gt`Operations Captain`,
  };
}

// The initial names let the first render and brief editor work while WSL wakes up.
export function useProfiles(board: CaptainBoard | null): readonly CaptainProfile[] {
  const labels = useLabels();
  const empty = { avatar: null, revision: 0, skills: [] };
  if (!board)
    return [
      { ...empty, id: "agk-controller", name: "AGK Controller", role: "accounting" },
      ...teams.map((role) => ({ ...empty, id: role, name: labels[role], role })),
    ];
  return board.profiles.map((profile) =>
    profile.revision === 0 && profile.id === profile.role
      ? { ...profile, name: labels[profile.role] }
      : profile,
  );
}

export function Picture({ profile, large = false }: { profile: CaptainProfile; large?: boolean }) {
  const initials = profile.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold",
        large ? "size-14 text-lg" : "size-6 text-3xs",
        profile.role === "accounting"
          ? "bg-success/15 text-success"
          : profile.role === "procurement"
            ? "bg-info/15 text-info"
            : "bg-primary/10 text-primary",
      )}
    >
      {profile.avatar ? (
        <img alt="" src={profile.avatar} className="size-full object-cover" />
      ) : (
        initials
      )}
    </span>
  );
}

// Only a small, cropped JPEG is sent to the host. Drop file metadata and remote references.
async function picture(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    const size = Math.min(bitmap.width, bitmap.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 128, 128);
    ctx.drawImage(
      bitmap,
      (bitmap.width - size) / 2,
      (bitmap.height - size) / 2,
      size,
      size,
      0,
      0,
      128,
      128,
    );
    for (const quality of [0.86, 0.66, 0.45, 0.28]) {
      const src = canvas.toDataURL("image/jpeg", quality);
      if (src.length <= 12000) return src;
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}

export function ProfileEditor({
  board,
  initial,
  saving,
  failed,
  onSave,
}: {
  board: CaptainBoard;
  initial: CaptainProfile | null;
  saving: boolean;
  failed: boolean;
  onSave: (profile: CaptainProfile) => void;
}) {
  const gt = useGT();
  const labels = useLabels();
  const [profile, setProfile] = useState<CaptainProfile>(
    () =>
      initial ?? {
        id: "p-" + randomUUID().replaceAll("-", "").slice(0, 12),
        role: "accounting",
        name: "",
        avatar: null,
        skills: [],
        revision: -1,
      },
  );
  const input = useRef<HTMLInputElement>(null);
  const [decoding, setDecoding] = useState(false);
  const [badPhoto, setBadPhoto] = useState(false);
  const name = profile.name.trim();
  const duplicate = board.profiles.some(
    (p) => p.id !== profile.id && p.name.toLowerCase() === name.toLowerCase(),
  );
  async function choose(file: File) {
    setBadPhoto(false);
    setDecoding(true);
    try {
      const avatar = await picture(file);
      setProfile((previous) => ({ ...previous, avatar }));
    } catch {
      setBadPhoto(true);
    } finally {
      setDecoding(false);
    }
  }
  const skills = board.availableSkills[profile.role];
  return (
    <>
      <div className="border-b px-5 py-4">
        <DialogTitle>{initial ? gt`Edit profile` : gt`New profile`}</DialogTitle>
      </div>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5">
        <div className="flex items-center gap-3">
          <Picture large profile={profile} />
          <input
            type="file"
            hidden
            ref={input}
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void choose(file);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={decoding || saving}
            onClick={() => input.current?.click()}
          >
            <CameraIcon />
            {gt`Choose picture`}
          </Button>
          {profile.avatar && (
            <Button
              size="sm"
              variant="ghost"
              disabled={saving || decoding}
              onClick={() => {
                setBadPhoto(false);
                setProfile({ ...profile, avatar: null });
              }}
            >{gt`Remove`}</Button>
          )}
        </div>
        {badPhoto && (
          <p
            role="alert"
            className="text-xs text-destructive"
          >{gt`Choose a JPEG, PNG or WebP up to 8 MB.`}</p>
        )}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="captains-name"
              className="text-sm font-medium"
            >{gt`Profile name`}</label>
            {initial && (
              <span className="text-xs text-muted-foreground">{labels[profile.role]}</span>
            )}
          </div>
          <Input
            id="captains-name"
            maxLength={48}
            value={profile.name}
            disabled={saving}
            onChange={(e) => setProfile({ ...profile, name: e.currentTarget.value })}
          />
          {duplicate && (
            <p
              role="alert"
              className="text-xs text-destructive"
            >{gt`This name is already in use.`}</p>
          )}
        </div>
        {!initial && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Specialist`}>
            {teams.map((role) => (
              <Button
                key={role}
                size="sm"
                variant={role === profile.role ? "default" : "outline"}
                aria-pressed={role === profile.role}
                disabled={saving}
                onClick={() => {
                  if (role !== profile.role) setProfile({ ...profile, role, skills: [] });
                }}
              >
                {labels[role]}
              </Button>
            ))}
          </div>
        )}
        <fieldset className="space-y-2" disabled={saving}>
          <legend className="flex w-full justify-between text-sm font-medium">
            {gt`Skills`}
            <span className="text-xs text-muted-foreground">{profile.skills.length} / 6</span>
          </legend>
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Selected skills guide new assignments. They grant no account access.`}</p>
          <div className="divide-y rounded-lg border">
            {[...new Set([...skills, ...profile.skills])].map((skill) => {
              const checked = profile.skills.includes(skill);
              return (
                <label
                  key={skill}
                  className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/40 sm:py-1.5"
                >
                  <Checkbox
                    checked={checked}
                    disabled={saving || (!checked && profile.skills.length >= 6)}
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
      </div>
      <div className="flex shrink-0 items-center justify-end gap-3 border-t px-5 py-3">
        {failed && (
          <p
            role="alert"
            className="text-xs text-destructive"
          >{gt`Couldn’t save. Refresh Captains and try again.`}</p>
        )}
        <Button
          disabled={
            saving ||
            decoding ||
            !name ||
            duplicate ||
            profile.skills.some((s) => !skills.includes(s))
          }
          onClick={() => onSave({ ...profile, name })}
        >
          {saving ? gt`Saving…` : gt`Save profile`}
        </Button>
      </div>
    </>
  );
}
