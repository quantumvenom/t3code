import type { CaptainBoard, CaptainProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CameraIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";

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
  const empty = {
    avatar: null,
    revision: 0,
    skills: [],
    description: "",
    alias: "",
    notifications: true,
  };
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

export function Picture({
  profile,
  large = false,
  size,
}: {
  profile: CaptainProfile;
  large?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const resolvedSize = size ?? (large ? "lg" : "sm");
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
        "inline-flex shrink-0 items-center justify-center overflow-hidden font-semibold",
        resolvedSize === "lg"
          ? "size-18 rounded-2xl text-2xl"
          : resolvedSize === "md"
            ? "size-9 rounded-xl text-xs"
            : "size-7 rounded-lg text-2xs",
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

export function Gateway({ board, failed }: { board: CaptainBoard | null; failed: boolean }) {
  const gt = useGT();
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          failed ? "bg-warning" : board?.online ? "bg-success" : "bg-muted-foreground",
        )}
      />
      {failed
        ? gt`Unavailable`
        : !board
          ? gt`Opening Captains…`
          : board.online
            ? gt`Hermes online`
            : gt`Gateway offline`}
    </span>
  );
}

export function AvatarEditor({
  profile,
  onChange,
  disabled,
}: {
  profile: CaptainProfile;
  onChange: (avatar: string | null) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [badPhoto, setBadPhoto] = useState(false);
  const [decoding, setDecoding] = useState(false);
  async function choose(file: File) {
    setDecoding(true);
    setBadPhoto(false);
    try {
      onChange(await picture(file));
    } catch {
      setBadPhoto(true);
    }
    setDecoding(false);
  }
  return (
    <div className="space-y-2">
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
      <button
        type="button"
        aria-label={gt`Choose picture`}
        className="relative flex rounded-2xl"
        disabled={disabled || decoding}
        onClick={() => input.current?.click()}
      >
        <Picture profile={profile} large />
        <span className="absolute -end-1 -bottom-1 rounded-full border bg-background p-1">
          <CameraIcon className="size-3.5" />
        </span>
      </button>
      {profile.avatar && (
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled || decoding}
          onClick={() => onChange(null)}
        >{gt`Remove picture`}</Button>
      )}
      {badPhoto && (
        <p
          role="alert"
          className="max-w-36 text-xs text-destructive"
        >{gt`Choose a JPEG, PNG or WebP up to 8 MB.`}</p>
      )}
    </div>
  );
}
