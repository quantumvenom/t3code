import type { CaptainBoard, CaptainProfile, EnvironmentId } from "@t3tools/contracts";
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
  readonly hasAlpha: boolean;
}

// Detect transparent cutouts so floating busts get clean breathing room while bottom-anchored portraits stay flush.
function computeFraming(bitmap: ImageBitmap, target: number): Framing {
  const probeSize = Math.min(256, Math.max(bitmap.width, bitmap.height));
  const scale = probeSize / Math.max(bitmap.width, bitmap.height);
  const pw = Math.max(1, Math.round(bitmap.width * scale));
  const ph = Math.max(1, Math.round(bitmap.height * scale));
  const probe = document.createElement("canvas");
  probe.width = pw;
  probe.height = ph;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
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
    hasAlpha: false,
  };
  if (!pctx) return fallback;
  pctx.drawImage(bitmap, 0, 0, pw, ph);
  const data = pctx.getImageData(0, 0, pw, ph).data;
  let minX = pw;
  let minY = ph;
  let maxX = -1;
  let maxY = -1;
  let transparentPixels = 0;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const alpha = data[(y * pw + x) * 4 + 3]!;
      if (alpha < 16) {
        transparentPixels += 1;
      } else {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const hasAlpha = transparentPixels > 0;
  if (!hasAlpha || maxX < minX || maxY < minY) return fallback;
  const sx = Math.floor(minX / scale);
  const sy = Math.floor(minY / scale);
  const sw = Math.min(bitmap.width - sx, Math.ceil((maxX - minX + 1) / scale));
  const sh = Math.min(bitmap.height - sy, Math.ceil((maxY - minY + 1) / scale));
  const touchesBottom = maxY >= ph - 2;
  const topPad = Math.round(target * 0.08);
  const bottomPad = touchesBottom ? 0 : topPad;
  const sidePad = Math.round(target * 0.06);
  const availW = target - sidePad * 2;
  const availH = target - topPad - bottomPad;
  const fit = Math.min(availW / sw, availH / sh);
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
    hasAlpha: true,
  };
}

function downscaleRegion(
  bitmap: ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): HTMLCanvasElement {
  let current = document.createElement("canvas");
  let cw = Math.max(dw, Math.round(sw));
  let ch = Math.max(dh, Math.round(sh));
  current.width = cw;
  current.height = ch;
  const initialCtx = current.getContext("2d");
  if (!initialCtx) throw new Error();
  initialCtx.imageSmoothingEnabled = true;
  initialCtx.imageSmoothingQuality = "high";
  initialCtx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, cw, ch);
  while (cw > dw * 2 && ch > dh * 2) {
    const nw = Math.max(dw, Math.round(cw / 2));
    const nh = Math.max(dh, Math.round(ch / 2));
    const next = document.createElement("canvas");
    next.width = nw;
    next.height = nh;
    const nctx = next.getContext("2d");
    if (!nctx) throw new Error();
    nctx.imageSmoothingEnabled = true;
    nctx.imageSmoothingQuality = "high";
    nctx.drawImage(current, 0, 0, cw, ch, 0, 0, nw, nh);
    current = next;
    cw = nw;
    ch = nh;
  }
  return current;
}

// Auto-optimize uploaded avatars to a crisp 160x160 WebP (preserving transparency) with JPEG fallback.
async function picture(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const target = 160;
    const frame = computeFraming(bitmap, target);
    const scaled = downscaleRegion(
      bitmap,
      frame.sx,
      frame.sy,
      frame.sw,
      frame.sh,
      frame.dw,
      frame.dh,
    );
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = target;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, target, target);
    ctx.drawImage(
      scaled,
      0,
      0,
      scaled.width,
      scaled.height,
      frame.dx,
      frame.dy,
      frame.dw,
      frame.dh,
    );
    for (const quality of [0.9, 0.8, 0.68, 0.54, 0.4]) {
      const src = canvas.toDataURL("image/webp", quality);
      if (src.startsWith("data:image/webp;base64,") && src.length <= 20000) return src;
    }
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, target, target);
    for (const quality of [0.86, 0.72, 0.56, 0.4, 0.28]) {
      const src = canvas.toDataURL("image/jpeg", quality);
      if (src.startsWith("data:image/jpeg;base64,") && src.length <= 20000) return src;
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
