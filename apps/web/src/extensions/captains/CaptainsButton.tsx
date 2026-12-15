import { ChevronRightIcon } from "lucide-react";
import { memo, type ReactNode } from "react";
import { SidebarMenuButton } from "../../components/ui/sidebar";
import { cn } from "../../lib/utils";

export const CaptainsButton = memo(function CaptainsButton({
  label,
  controls,
  expanded,
  onClick,
  icon,
  action,
}: {
  label: string;
  controls: string;
  expanded: boolean;
  onClick: () => void;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1 px-2 py-0.5">
      <SidebarMenuButton
        type="button"
        aria-expanded={expanded}
        aria-controls={controls}
        aria-label={label}
        isActive={expanded}
        onClick={onClick}
        className="h-9 min-w-0 flex-1"
      >
        {icon && <span className="flex size-5 shrink-0 items-center justify-center">{icon}</span>}
        <span className={cn("truncate font-semibold tracking-tight", !icon && "text-base")}>
          {label}
        </span>
        <ChevronRightIcon
          className={cn(
            "ms-auto size-3.5 text-muted-foreground",
            expanded ? "rotate-90" : "rtl:rotate-180",
          )}
        />
      </SidebarMenuButton>
      {action}
    </div>
  );
});
