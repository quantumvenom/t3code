import type { CaptainDeck, CaptainDeckPayload, CaptainDeckTone } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ExternalLinkIcon,
  LayoutDashboardIcon,
  Maximize2Icon,
  Minimize2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { BoardRequest } from "./useBoard";

const DECK_FENCE = /```deck\s*\r?\n[\s\S]*?\r?\n```/g;

export function stripDeckBlocks(message: string): { text: string; hasDeck: boolean } {
  const hasDeck = DECK_FENCE.test(message);
  DECK_FENCE.lastIndex = 0;
  if (!hasDeck) return { text: message, hasDeck: false };
  return { text: message.replace(DECK_FENCE, "").trim(), hasDeck: true };
}

const toneClass: Record<CaptainDeckTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info/15 text-info",
  success: "bg-success/15 text-success",
  warning: "bg-warning/15 text-warning",
  danger: "bg-destructive/15 text-destructive",
};

function Badge({ label, tone = "neutral" }: { label: string; tone?: CaptainDeckTone | undefined }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium",
        toneClass[tone],
      )}
    >
      {label}
    </span>
  );
}

function SafeLink({ href, label }: { href: string; label?: string | undefined }) {
  const gt = useGT();
  if (!href.startsWith("https://")) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
    >
      <span>{label || gt`Open`}</span>
      <ExternalLinkIcon className="size-3 shrink-0" />
    </a>
  );
}

export function DeckNotice({ title, onOpen }: { title?: string | undefined; onOpen: () => void }) {
  const gt = useGT();
  return (
    <div className="mx-4 mb-3 flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground hover:underline"
      >
        <LayoutDashboardIcon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{title ? gt`Open Deck: ${{ title }}` : gt`Open Deck`}</span>
      </button>
      <kbd className="shrink-0 rounded border bg-background px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
        Alt+D
      </kbd>
    </div>
  );
}

function TableView({
  widget,
  showTitle,
}: {
  widget: Extract<CaptainDeck["widgets"][number], { kind: "table" }>;
  showTitle: boolean;
}) {
  const gt = useGT();
  const hasDetails = widget.rows.some((r) => r.badge || r.href);
  const cols = widget.columns.map((title, offset) => ({
    title,
    offset,
    key: `${title}#${widget.columns.slice(0, offset).filter((item) => item === title).length}`,
  }));
  return (
    <div className="space-y-2">
      {showTitle && <h3 className="text-xs font-medium text-muted-foreground">{widget.title}</h3>}
      {!widget.rows.length ? (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          {gt`No items tracked yet.`}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b bg-muted/40 text-start text-2xs text-muted-foreground">
                {cols.map((col) => (
                  <th key={col.key} className="px-2.5 py-1.5 text-start font-medium">
                    {col.title}
                  </th>
                ))}
                {hasDetails && (
                  <th className="px-2.5 py-1.5 text-end font-medium">{gt`Details`}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {widget.rows.map((row) => (
                <tr key={row.id} className="align-top">
                  {cols.map((col) => (
                    <td key={col.key} className="px-2.5 py-2 wrap-anywhere">
                      {row.cells[col.offset] ?? ""}
                    </td>
                  ))}
                  {hasDetails && (
                    <td className="px-2.5 py-2 text-end">
                      <div className="flex flex-col items-end gap-1">
                        {row.badge && <Badge label={row.badge} tone={row.tone} />}
                        {row.href && <SafeLink href={row.href} label={row.linkLabel} />}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DeckPanel({
  profileId,
  deck,
  extended,
  writing,
  request,
  onToggleExtended,
  onClose,
}: {
  profileId: string;
  deck: CaptainDeck | null | undefined;
  extended: boolean;
  writing: boolean;
  request: BoardRequest;
  onToggleExtended: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const [tabId, setTabId] = useState<string | null>(null);
  const widgets = deck?.widgets ?? [];
  const active = widgets.find((w) => w.id === tabId) ?? widgets[0] ?? null;

  async function moveCard(widgetId: string, fromColId: string, toColId: string, cardId: string) {
    if (!deck || fromColId === toColId) return;
    const nextWidgets = deck.widgets.map((widget) => {
      if (widget.id !== widgetId || widget.kind !== "kanban") return widget;
      let movedCard: (typeof widget.columns)[number]["cards"][number] | undefined;
      const stripped = widget.columns.map((col) => {
        if (col.id !== fromColId) return col;
        movedCard = col.cards.find((c) => c.id === cardId);
        return { ...col, cards: col.cards.filter((c) => c.id !== cardId) };
      });
      if (!movedCard) return widget;
      const cardToInsert = movedCard;
      return {
        ...widget,
        columns: stripped.map((col) =>
          col.id === toColId ? { ...col, cards: [...col.cards, cardToInsert] } : col,
        ),
      };
    });
    const payload: CaptainDeckPayload = {
      title: deck.title,
      attention: extended ? "extended" : "standard",
      ...(deck.updatedAt ? { updatedAt: deck.updatedAt } : {}),
      ...(deck.sourceJobId ? { sourceJobId: deck.sourceJobId } : {}),
      widgets: nextWidgets,
    };
    await request({ action: "saveDeck", profileId, version: deck.version, deck: payload });
  }

  return (
    <aside
      aria-label={gt`Deck`}
      className={cn(
        "flex max-h-[42%] shrink-0 flex-col overflow-hidden border-b bg-muted/20 md:max-h-none md:border-s md:border-b-0",
        extended ? "md:w-[26rem]" : "md:w-80",
      )}
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b px-3 py-2.5">
        <LayoutDashboardIcon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{deck?.title || gt`Deck`}</h2>
          {deck?.updatedAt && (
            <p className="truncate text-2xs text-muted-foreground">{deck.updatedAt}</p>
          )}
        </div>
        <kbd className="hidden rounded border bg-background px-1.5 py-0.5 font-mono text-3xs text-muted-foreground sm:inline">
          Alt+D
        </kbd>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={extended ? gt`Standard Deck width` : gt`Extended Deck width`}
          title={extended ? gt`Standard Deck width` : gt`Extended Deck width`}
          onClick={onToggleExtended}
        >
          {extended ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Close`} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      {widgets.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b px-2.5 py-1.5" role="tablist">
          {widgets.map((widget) => {
            const count =
              widget.kind === "table"
                ? widget.rows.length
                : widget.columns.reduce((sum, col) => sum + col.cards.length, 0);
            const selected = active?.id === widget.id;
            return (
              <button
                key={widget.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTabId(widget.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium",
                  selected
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <span>{widget.title}</span>
                <span className="rounded bg-muted px-1 text-3xs text-muted-foreground">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!active ? (
          <p className="text-xs text-muted-foreground">
            {gt`No Deck views yet. Ask this Captain to build a delivery board or work-order kanban.`}
          </p>
        ) : active.kind === "table" ? (
          <TableView widget={active} showTitle={widgets.length === 1} />
        ) : (
          <div
            className={cn(
              "grid gap-2.5",
              extended && active.columns.length > 1 ? "grid-cols-2" : "grid-cols-1",
            )}
          >
            {active.columns.map((col) => (
              <section key={col.id} className="space-y-1.5 rounded-lg border bg-card/70 p-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h3 className="truncate text-xs font-medium">{col.title}</h3>
                  <Badge label={String(col.cards.length)} tone={col.tone} />
                </div>
                {!col.cards.length ? (
                  <p className="px-1 py-1 text-2xs text-muted-foreground">{gt`Empty`}</p>
                ) : (
                  <div className="space-y-1.5">
                    {col.cards.map((card) => (
                      <div
                        key={card.id}
                        className="space-y-1.5 rounded-md border bg-background p-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium wrap-anywhere">{card.title}</span>
                          {card.court && <Badge label={card.court} tone={card.tone} />}
                        </div>
                        {card.meta && (
                          <p className="text-2xs leading-snug text-muted-foreground wrap-anywhere">
                            {card.meta}
                          </p>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div>
                            {card.href && <SafeLink href={card.href} label={card.linkLabel} />}
                          </div>
                          {active.columns.length > 1 && (
                            <select
                              aria-label={gt`Move ${{ title: card.title }}`}
                              disabled={writing}
                              value={col.id}
                              onChange={(e) =>
                                void moveCard(active.id, col.id, e.currentTarget.value, card.id)
                              }
                              className="max-w-36 rounded border bg-muted/40 px-1.5 py-0.5 text-2xs text-foreground"
                            >
                              {active.columns.map((target) => (
                                <option key={target.id} value={target.id}>
                                  {target.title}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
