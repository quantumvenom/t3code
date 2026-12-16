import {
  DEFAULT_CAPTAIN_MODEL,
  type CaptainBoard,
  type CaptainProfile,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CameraIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { readCachedProfiles } from "./useBoard";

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

// Use cached profiles before the first WSL read so uploaded avatars render without an initials flash.
export function useProfiles(
  board: CaptainBoard | null,
  environmentId?: EnvironmentId,
): readonly CaptainProfile[] {
  const labels = useLabels();
  const empty = {
    avatar: null,
    revision: 0,
    skills: [],
    defaultModel: DEFAULT_CAPTAIN_MODEL,
    authorizedSubagents: [],
    hermesProfile: null,
    description: "",
    alias: "",
    notifications: true,
  };
  const source = board?.profiles ?? readCachedProfiles(environmentId);
  if (!source)
    return [
      { ...empty, id: "agk-controller", name: "AGK Controller", role: "accounting" },
      ...teams.map((role) => ({ ...empty, id: role, name: labels[role], role })),
    ];
  return source.map((profile) =>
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
        !profile.avatar &&
          (profile.role === "accounting"
            ? "bg-success/15 text-success"
            : profile.role === "procurement"
              ? "bg-info/15 text-info"
              : "bg-primary/10 text-primary"),
      )}
    >
      {profile.avatar ? (
        <img alt="" src={profile.avatar} decoding="sync" className="size-full object-cover" />
      ) : (
        initials
      )}
    </span>
  );
}

interface Framing {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

function makeCanvas(w: number, h: number, opts?: CanvasRenderingContext2DSettings) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", opts);
  if (!ctx) throw new Error();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

// Detect transparent cutouts so floating busts get clean breathing room while bottom-anchored portraits stay flush.
function computeFraming(bitmap: ImageBitmap, target: number): Framing {
  const maxDim = Math.max(bitmap.width, bitmap.height);
  const scale = Math.min(256, maxDim) / maxDim;
  const pw = Math.max(1, Math.round(bitmap.width * scale));
  const ph = Math.max(1, Math.round(bitmap.height * scale));
  const side = Math.min(bitmap.width, bitmap.height);
  const fallback: Framing = {
    sx: (bitmap.width - side) / 2,
    sy: (bitmap.height - side) / 2,
    sw: side,
    sh: side,
    dx: 0,
    dy: 0,
    dw: target,
    dh: target,
  };
  let pctx: CanvasRenderingContext2D;
  try {
    pctx = makeCanvas(pw, ph, { willReadFrequently: true }).ctx;
  } catch {
    return fallback;
  }
  pctx.drawImage(bitmap, 0, 0, pw, ph);
  const { data } = pctx.getImageData(0, 0, pw, ph);
  let minX = pw,
    minY = ph,
    maxX = -1,
    maxY = -1,
    hasAlpha = false;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      if (data[(y * pw + x) * 4 + 3]! < 16) hasAlpha = true;
      else {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!hasAlpha || maxX < minX || maxY < minY) return fallback;
  const sx = Math.floor(minX / scale);
  const sy = Math.floor(minY / scale);
  const sw = Math.min(bitmap.width - sx, Math.ceil((maxX - minX + 1) / scale));
  const sh = Math.min(bitmap.height - sy, Math.ceil((maxY - minY + 1) / scale));
  const touchesBottom = maxY >= ph - 2;
  const pad = Math.round(target * 0.08);
  const fit = Math.min(
    (target - Math.round(target * 0.06) * 2) / sw,
    (target - pad - (touchesBottom ? 0 : pad)) / sh,
  );
  const dw = Math.max(1, Math.round(sw * fit));
  const dh = Math.max(1, Math.round(sh * fit));
  return {
    sx,
    sy,
    sw,
    sh,
    dx: Math.round((target - dw) / 2),
    dy: touchesBottom ? target - dh : Math.round((target - dh) / 2),
    dw,
    dh,
  };
}

function encodeWithinLimit(canvas: HTMLCanvasElement, mime: string, qualities: readonly number[]) {
  const prefix = `data:${mime};base64,`;
  for (const q of qualities) {
    const src = canvas.toDataURL(mime, q);
    if (src.startsWith(prefix) && src.length <= 20000) return src;
  }
  return null;
}

// Auto-optimize uploaded avatars to a crisp 160x160 WebP (preserving transparency) with JPEG fallback.
async function picture(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const target = 160;
    const f = computeFraming(bitmap, target);
    let cw = Math.max(f.dw, Math.round(f.sw));
    let ch = Math.max(f.dh, Math.round(f.sh));
    let { canvas: current, ctx } = makeCanvas(cw, ch);
    ctx.drawImage(bitmap, f.sx, f.sy, f.sw, f.sh, 0, 0, cw, ch);
    while (cw > f.dw * 2 && ch > f.dh * 2) {
      const nw = Math.max(f.dw, Math.round(cw / 2));
      const nh = Math.max(f.dh, Math.round(ch / 2));
      const next = makeCanvas(nw, nh);
      next.ctx.drawImage(current, 0, 0, cw, ch, 0, 0, nw, nh);
      current = next.canvas;
      cw = nw;
      ch = nh;
    }
    const out = makeCanvas(target, target);
    out.ctx.drawImage(current, 0, 0, cw, ch, f.dx, f.dy, f.dw, f.dh);
    const webp = encodeWithinLimit(out.canvas, "image/webp", [0.9, 0.8, 0.68, 0.54, 0.4]);
    if (webp) return webp;
    out.ctx.globalCompositeOperation = "destination-over";
    out.ctx.fillStyle = "#ffffff";
    out.ctx.fillRect(0, 0, target, target);
    const jpeg = encodeWithinLimit(out.canvas, "image/jpeg", [0.86, 0.72, 0.56, 0.4, 0.28]);
    if (jpeg) return jpeg;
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
