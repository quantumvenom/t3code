// oxlint-disable effecttsgo/node-builtin-import -- spawns the local Hermes CLI in WSL or Linux with bounded streaming stdio.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { CaptainHermesToolCall, CaptainHermesTurn } from "@t3tools/contracts";

const wsl = NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe");
const MAX_TEXT = 32_000;
const MAX_TOOLS = 40;
const MAX_ERROR = 1000;
const SESSION_RE = /^[a-zA-Z0-9:_-]{1,128}$/;

const PROVIDER_MAP: Readonly<Record<string, string>> = {
  codex: "openai-codex",
  "openai-codex": "openai-codex",
  openai: "openai-api",
  "openai-api": "openai-api",
  claudeagent: "anthropic",
  claude: "anthropic",
  "claude-code": "anthropic",
  anthropic: "anthropic",
  antigravity: "gemini",
  google: "gemini",
  gemini: "gemini",
  grok: "xai",
  xai: "xai",
  opencode: "opencode-zen",
  "opencode-zen": "opencode-zen",
  openrouter: "openrouter",
  nous: "nous",
  zai: "zai",
};

const HERMES_EFFORTS = new Set([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);

function mapHermesProvider(raw?: string): string | undefined {
  const slug = raw?.trim().toLowerCase();
  return slug ? PROVIDER_MAP[slug] : undefined;
}

function mapHermesEffort(raw?: string): string | undefined {
  const slug = raw?.trim().toLowerCase();
  return slug && HERMES_EFFORTS.has(slug) ? slug : undefined;
}

function validSessionId(raw: unknown): string | null {
  return typeof raw === "string" && SESSION_RE.test(raw) ? raw : null;
}

interface InternalTurn {
  readonly turnId: string;
  readonly profileId: string;
  readonly userMessage: string;
  readonly startedAt: number;
  sessionId: string | null;
  text: string;
  tools: CaptainHermesToolCall[];
  status: "running" | "done" | "error";
  error?: string;
  child: NodeChildProcess.ChildProcess | null;
  sessionPersisted: boolean;
  stoppedByUser: boolean;
}

export interface StartHermesChatInput {
  readonly windows: boolean;
  readonly profileId: string;
  readonly hermesProfile: string;
  readonly message: string;
  readonly sessionId: string | null;
  readonly startedAt: number;
  readonly model?: string;
  readonly provider?: string;
  readonly effort?: string;
  readonly onSessionBound: (profileId: string, sessionId: string) => Promise<void>;
}

export class HermesChatRunner {
  private readonly turns = new Map<string, InternalTurn>();
  private readonly lastSessionByProfile = new Map<string, string>();

  getLastSessionId(profileId: string): string | null {
    return this.lastSessionByProfile.get(profileId) ?? null;
  }

  clearLastSession(profileId: string): void {
    this.lastSessionByProfile.delete(profileId);
    const existing = this.turns.get(profileId);
    if (existing && existing.status !== "running") {
      this.turns.delete(profileId);
    }
  }

  getTurn(profileId: string): CaptainHermesTurn | null {
    const turn = this.turns.get(profileId);
    return turn ? this.toPublic(turn) : null;
  }

  clearFinishedTurn(profileId: string): void {
    const turn = this.turns.get(profileId);
    if (turn && turn.status === "done") {
      this.turns.delete(profileId);
    }
  }

  stopTurn(profileId: string): CaptainHermesTurn | null {
    const turn = this.turns.get(profileId);
    if (!turn) return null;
    if (turn.status === "running" && turn.child) {
      turn.stoppedByUser = true;
      turn.status = "error";
      turn.error = "Stopped.";
      try {
        turn.child.kill();
      } catch {
        // Ignore already-exited child process errors.
      }
      turn.child = null;
    }
    return this.toPublic(turn);
  }

  startTurn(input: StartHermesChatInput): CaptainHermesTurn {
    const existing = this.turns.get(input.profileId);
    if (existing && existing.status === "running") {
      return this.toPublic(existing);
    }

    const effectiveSessionId = input.sessionId ?? null;
    const bin = input.windows ? wsl : NodePath.join(NodeOS.homedir(), ".local/bin/hermes");
    const args: string[] = input.windows
      ? ["-d", "Ubuntu", "--cd", "~", "--exec", "./.local/bin/hermes"]
      : [];
    args.push(
      "-p",
      input.hermesProfile,
      "chat",
      "--query-file",
      "-",
      "--format",
      "stream-json",
      "--source",
      "cli",
    );
    if (effectiveSessionId) {
      args.push("--resume", effectiveSessionId);
    } else {
      const mappedProvider = mapHermesProvider(input.provider);
      const mappedEffort = mapHermesEffort(input.effort);
      if (input.model?.trim()) args.push("-m", input.model.trim());
      if (mappedProvider) args.push("--provider", mappedProvider);
      if (mappedEffort) args.push("--reasoning", mappedEffort);
    }

    const turn: InternalTurn = {
      turnId: NodeCrypto.randomUUID(),
      profileId: input.profileId,
      userMessage: input.message.slice(0, 6000),
      startedAt: input.startedAt,
      sessionId: effectiveSessionId,
      text: "",
      tools: [],
      status: "running",
      child: null,
      sessionPersisted: !!effectiveSessionId,
      stoppedByUser: false,
    };
    this.turns.set(input.profileId, turn);

    let child: NodeChildProcess.ChildProcess;
    try {
      child = NodeChildProcess.spawn(bin, args, {
        cwd: NodeOS.homedir(),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      turn.status = "error";
      turn.error = (error instanceof Error ? error.message : "Couldn’t start Hermes chat.").slice(
        0,
        MAX_ERROR,
      );
      return this.toPublic(turn);
    }
    turn.child = child;

    let stdoutBuffer = "";
    let stderrTail = "";
    let resultError: string | undefined;

    const persistSession = (sid: string | null) => {
      if (!sid) return;
      turn.sessionId = sid;
      this.lastSessionByProfile.set(input.profileId, sid);
      if (!turn.sessionPersisted) {
        turn.sessionPersisted = true;
        void input.onSessionBound(input.profileId, sid).catch(() => {
          turn.sessionPersisted = false;
        });
      }
    };

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith("{")) return;
      let event: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!parsed || typeof parsed !== "object") return;
        event = parsed as Record<string, unknown>;
      } catch {
        return;
      }
      const type = event.type;
      if (type === "system") {
        persistSession(validSessionId(event.session_id));
      } else if (type === "text" && typeof event.text === "string") {
        if (turn.text.length < MAX_TEXT) {
          turn.text = (turn.text + event.text).slice(0, MAX_TEXT);
        }
      } else if (type === "tool_use" && typeof event.name === "string") {
        if (turn.tools.length < MAX_TOOLS) {
          const id =
            typeof event.tool_call_id === "string" && event.tool_call_id
              ? event.tool_call_id.slice(0, 128)
              : `${event.name}:${turn.tools.length}`;
          turn.tools = [...turn.tools, { id, name: event.name.slice(0, 128), status: "running" }];
        }
      } else if (type === "tool_result" && typeof event.name === "string") {
        const callId = typeof event.tool_call_id === "string" ? event.tool_call_id : null;
        const nextStatus: "done" | "error" = event.is_error ? "error" : "done";
        const durationMs =
          typeof event.duration_ms === "number" && Number.isFinite(event.duration_ms)
            ? Math.max(0, Math.round(event.duration_ms))
            : undefined;
        let matched = false;
        turn.tools = turn.tools.map((tool) => {
          if (matched) return tool;
          const matchesId =
            callId !== null
              ? tool.id === callId
              : tool.name === event.name && tool.status === "running";
          if (!matchesId) return tool;
          matched = true;
          return {
            id: tool.id,
            name: tool.name,
            status: nextStatus,
            ...(durationMs !== undefined ? { durationMs } : {}),
          };
        });
      } else if (type === "result") {
        persistSession(validSessionId(event.session_id));
        if (
          typeof event.text === "string" &&
          event.text &&
          (!turn.text || event.replay_gap === true)
        ) {
          turn.text = event.text.slice(0, MAX_TEXT);
        }
        if (typeof event.error === "string" && event.error.trim()) {
          resultError = event.error.trim().slice(0, MAX_ERROR);
        } else if (typeof event.exit_code === "number" && event.exit_code !== 0) {
          resultError = `Hermes exited with code ${event.exit_code}.`;
        }
      }
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      let newlineIdx = stdoutBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        handleLine(stdoutBuffer.slice(0, newlineIdx));
        stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
        newlineIdx = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-2000);
      const match = /(?:^|\n)\s*(?:Session|session_id):\s*([a-zA-Z0-9:_-]{1,128})\b/.exec(chunk);
      if (match?.[1]) {
        persistSession(validSessionId(match[1]));
      }
    });

    child.on("error", (error) => {
      if (turn.stoppedByUser) return;
      turn.child = null;
      turn.status = "error";
      turn.error = (error.message || "Hermes chat process failed.").slice(0, MAX_ERROR);
    });

    child.on("close", (code) => {
      if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
      stdoutBuffer = "";
      turn.child = null;
      if (turn.stoppedByUser) return;
      if (resultError || (code !== null && code !== 0 && !turn.text.trim())) {
        turn.status = "error";
        const fallbackErr = stderrTail
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("Session:") && !line.startsWith("session_id:"))
          .slice(-3)
          .join(" ");
        turn.error = (resultError || fallbackErr || `Hermes exited with code ${code ?? 1}.`).slice(
          0,
          MAX_ERROR,
        );
      } else {
        turn.status = "done";
      }
    });

    child.stdin?.on("error", () => {
      // Ignore EPIPE if Hermes exits before consuming stdin.
    });
    child.stdin?.end(input.message, "utf8");

    return this.toPublic(turn);
  }

  private toPublic(turn: InternalTurn): CaptainHermesTurn {
    return {
      turnId: turn.turnId,
      profileId: turn.profileId,
      sessionId: turn.sessionId,
      userMessage: turn.userMessage,
      text: turn.text,
      tools: turn.tools,
      status: turn.status,
      ...(turn.error !== undefined ? { error: turn.error } : {}),
      startedAt: turn.startedAt,
    };
  }
}
