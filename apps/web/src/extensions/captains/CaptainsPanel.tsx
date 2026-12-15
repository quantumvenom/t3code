import { useLocation, useNavigate } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  SidebarMenuButton,
  useSidebarMobile,
  useSidebarVisibility,
} from "../../components/ui/sidebar";
import { useCaptainId } from "./CaptainLanding";
import { Gateway, Picture, useLabels, useProfiles } from "./Profiles";
import { CaptainSettings } from "./CaptainSettings";
import { useBoard } from "./useBoard";

export default function CaptainsPanel({
  environmentId,
  open,
  creating,
  onClose,
}: {
  environmentId: EnvironmentId;
  open: boolean;
  creating: boolean;
  onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const sidebarVisible = useSidebarVisibility();
  const selected = useCaptainId();
  const landing = useLocation({ select: ({ pathname }) => pathname === "/" });
  const { board, request, refresh, writing, failed } = useBoard(
    environmentId,
    open && sidebarVisible,
    landing && !selected && !creating,
  );
  const profiles = useProfiles(board, environmentId);
  const labels = useLabels();
  function visit(id: string) {
    onClose();
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/", hash: "captain/" + id });
  }
  return (
    <div className="min-h-0 space-y-0.5 overflow-y-auto px-2 pb-1.5">
      {profiles.map((profile) => {
        const latest = board?.jobs.find((j) => j.profileId === profile.id);
        return (
          <SidebarMenuButton
            type="button"
            aria-label={profile.name}
            key={profile.id}
            size="lg"
            isActive={profile.id === selected}
            onClick={() => visit(profile.id)}
          >
            <Picture profile={profile} size="md" />
            <span className="flex min-w-0 flex-1 flex-col text-start">
              <span className="truncate text-sidebar-foreground">{profile.name}</span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {latest?.status === "blocked"
                  ? gt`Needs input`
                  : latest?.title || profile.description || labels[profile.role]}
              </span>
            </span>
          </SidebarMenuButton>
        );
      })}
      <div className="flex items-center justify-between ps-2">
        <Gateway board={board} failed={failed} />
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Refresh`}
          disabled={writing}
          onClick={() => void refresh()}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {failed && (
        <p
          role="alert"
          className="p-2 text-xs"
        >{gt`Couldn’t reach Captains. Check the Ubuntu bridge and your permissions, then refresh to confirm the latest state.`}</p>
      )}
      {creating && open && board && (
        <CaptainSettings
          environmentId={environmentId}
          board={board}
          initial={null}
          onClose={onClose}
          onCreated={visit}
          request={request}
          writing={writing}
        />
      )}
    </div>
  );
}
