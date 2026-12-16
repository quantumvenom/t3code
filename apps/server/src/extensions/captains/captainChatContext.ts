import type { CaptainBoard, CaptainProfile } from "@t3tools/contracts";

interface CaptainChatContext {
  readonly profileId: string;
  readonly name: string;
  readonly role: CaptainProfile["role"];
  readonly alias: string;
  readonly description: string;
  readonly hermesProfile: string | null;
  readonly agentsMd: string;
  readonly crewMd: string;
  readonly authorizedSubagents: ReadonlyArray<string>;
}

const byThreadId = new Map<string, CaptainChatContext>();
const threadByProfileId = new Map<string, string>();

function formatSubagents(
  profile: CaptainProfile,
  profiles: ReadonlyArray<CaptainProfile>,
): string[] {
  return profile.authorizedSubagents.map((entry) => {
    if (entry.kind === "captain") {
      const target = profiles.find((candidate) => candidate.id === entry.profileId);
      return target
        ? `- captain: ${target.name} (${entry.profileId})`
        : `- captain: ${entry.profileId}`;
    }
    if (entry.kind === "profile") return `- profile: ${entry.profile}`;
    const target = [entry.provider, entry.model].filter(Boolean).join(" / ");
    return entry.effort ? `- model: ${target} (effort: ${entry.effort})` : `- model: ${target}`;
  });
}

export function recordCaptainBoard(board: CaptainBoard): void {
  const conversation = board.conversation;
  if (!conversation) return;
  const profile = board.profiles.find((candidate) => candidate.id === conversation.profileId);
  const previousThreadId = threadByProfileId.get(conversation.profileId);
  const nextThreadId = conversation.chatThreadId ?? null;
  if (previousThreadId && previousThreadId !== nextThreadId) {
    byThreadId.delete(previousThreadId);
    threadByProfileId.delete(conversation.profileId);
  }
  if (!profile || !nextThreadId) return;
  threadByProfileId.set(profile.id, nextThreadId);
  byThreadId.set(nextThreadId, {
    profileId: profile.id,
    name: profile.name,
    role: profile.role,
    alias: profile.alias,
    description: profile.description,
    hermesProfile: profile.hermesProfile ?? null,
    agentsMd: conversation.instructions["AGENTS.md"].text.trim(),
    crewMd: conversation.instructions["CREW.md"].text.trim(),
    authorizedSubagents: formatSubagents(profile, board.profiles),
  });
}

export function applyCaptainChatContext(threadId: string | undefined, text: string): string {
  if (!threadId) return text;
  const ctx = byThreadId.get(threadId);
  if (!ctx) return text;
  const sections: string[] = [
    `You are ${ctx.name}${ctx.alias ? ` (@${ctx.alias})` : ""}, a T3 Captain (${ctx.role}).`,
    "You are in a direct conversation with the owner. Reply normally and helpfully; do not start Kanban assignments unless explicitly asked.",
  ];
  if (ctx.hermesProfile) {
    sections.push(
      `Linked Hermes profile: ${ctx.hermesProfile} (~/.hermes/profiles/${ctx.hermesProfile}).`,
    );
  }
  if (ctx.description) sections.push(`Description: ${ctx.description}`);
  if (ctx.agentsMd) sections.push(`AGENTS.md:\n${ctx.agentsMd}`);
  if (ctx.crewMd) sections.push(`CREW.md:\n${ctx.crewMd}`);
  if (ctx.authorizedSubagents.length > 0) {
    sections.push(`Authorized subagents:\n${ctx.authorizedSubagents.join("\n")}`);
  }
  return `<captain_context>\n${sections.join("\n\n")}\n</captain_context>\n\n${text}`;
}
