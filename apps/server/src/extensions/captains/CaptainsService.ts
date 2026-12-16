// oxlint-disable effecttsgo/node-builtin-import -- local WSL process boundary with a fixed executable and bounded stdio.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodePath from "node:path";
import {
  CaptainBoard,
  CaptainsUnavailable,
  type CaptainHermesTurn,
  type CaptainRequest,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { recordCaptainBoard } from "./captainChatContext.ts";
import { HermesChatRunner } from "./HermesChatRunner.ts";

class BridgeError extends Schema.TaggedError<BridgeError>()("BridgeError", {
  cause: Schema.Defect(),
}) {}

export class CaptainsService extends Context.Service<
  CaptainsService,
  {
    readonly execute: (request: CaptainRequest) => Effect.Effect<CaptainBoard, CaptainsUnavailable>;
  }
>()("t3/extensions/captains/CaptainsService") {}

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(CaptainBoard));
const wsl = NodePath.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe");
const chatRunner = new HermesChatRunner();
const boardCache = new Map<string, CaptainBoard>();

async function runBridge(
  windows: boolean,
  request: CaptainRequest,
  signal?: AbortSignal,
): Promise<CaptainBoard> {
  const prefix = ".local/share/t3-captains/";
  const bin = windows ? wsl : NodePath.join(NodeOS.homedir(), prefix, "python");
  const args = windows ? ["-d", "Ubuntu", "--cd", "~", "--exec", "./" + prefix + "python"] : [];
  args.push("-I", "-B", prefix + "bridge.py");
  if (request.action !== "list") args.push("--write");
  const output = await new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      bin,
      args,
      {
        cwd: NodeOS.homedir(),
        windowsHide: true,
        encoding: "utf8",
        signal,
        timeout: request.action === "list" ? 20_000 : 35_000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(JSON.stringify(request));
  });
  const board = decode(output);
  recordCaptainBoard(board);
  if (board.conversation) {
    boardCache.set(board.conversation.profileId, board);
  }
  return board;
}

function withActiveTurn(
  board: CaptainBoard,
  profileId: string,
  turn: CaptainHermesTurn | null,
): CaptainBoard {
  if (!board.conversation || board.conversation.profileId !== profileId) return board;
  return {
    ...board,
    conversation: {
      ...board.conversation,
      activeTurn: turn,
    },
  };
}

export const layer = Layer.succeed(CaptainsService, {
  execute: Effect.fn("CaptainsService.execute")(function* (request: CaptainRequest) {
    const windows = yield* HostProcess.isWindows;
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.tryPromise({
      try: async (signal) => {
        if (request.action === "pollChat") {
          const turn = chatRunner.getTurn(request.profileId);
          const cached = boardCache.get(request.profileId);
          if (turn?.status === "running" && cached) {
            return withActiveTurn(cached, request.profileId, turn);
          }
          if (turn?.status === "done") {
            if (
              turn.sessionId &&
              (cached?.conversation?.hermesSessionId ?? null) !== turn.sessionId
            ) {
              await runBridge(
                windows,
                {
                  action: "setHermesSession",
                  profileId: request.profileId,
                  sessionId: turn.sessionId,
                },
                signal,
              ).catch(() => null);
            }
            chatRunner.clearFinishedTurn(request.profileId);
            const fresh = await runBridge(
              windows,
              { action: "list", profileId: request.profileId },
              signal,
            );
            return withActiveTurn(fresh, request.profileId, null);
          }
          const fresh = await runBridge(
            windows,
            { action: "list", profileId: request.profileId },
            signal,
          );
          return withActiveTurn(fresh, request.profileId, turn);
        }

        if (request.action === "stopChat") {
          const stopped = chatRunner.stopTurn(request.profileId);
          const cached =
            boardCache.get(request.profileId) ??
            (await runBridge(windows, { action: "list", profileId: request.profileId }, signal));
          return withActiveTurn(cached, request.profileId, stopped);
        }

        if (request.action === "sendChat") {
          const base =
            boardCache.get(request.profileId) ??
            (await runBridge(windows, { action: "list", profileId: request.profileId }, signal));
          const profile = base.profiles.find((p) => p.id === request.profileId);
          const hermesProfile = profile?.hermesProfile ?? null;
          if (!hermesProfile) {
            const errTurn: CaptainHermesTurn = {
              turnId: "00000000-0000-4000-8000-000000000000",
              profileId: request.profileId,
              sessionId: null,
              userMessage: request.message,
              text: "",
              tools: [],
              status: "error",
              error: "Link a Hermes bot profile in Captain Settings → General before chatting.",
              startedAt: now,
            };
            return withActiveTurn(base, request.profileId, errTurn);
          }
          const sessionId =
            request.sessionId !== undefined
              ? request.sessionId
              : (base.conversation?.hermesSessionId ??
                chatRunner.getLastSessionId(request.profileId));
          const turn = chatRunner.startTurn({
            windows,
            profileId: request.profileId,
            hermesProfile,
            message: request.message,
            sessionId,
            startedAt: now,
            ...(request.model ? { model: request.model } : {}),
            ...(request.provider ? { provider: request.provider } : {}),
            ...(request.effort ? { effort: request.effort } : {}),
            onSessionBound: async (pid, sid) => {
              await runBridge(windows, {
                action: "setHermesSession",
                profileId: pid,
                sessionId: sid,
              });
            },
          });
          return withActiveTurn(base, request.profileId, turn);
        }

        if (request.action === "setHermesSession") {
          chatRunner.clearLastSession(request.profileId);
          const board = await runBridge(windows, request, signal);
          return withActiveTurn(board, request.profileId, null);
        }

        const board = await runBridge(windows, request, signal);
        if (board.conversation) {
          const turn = chatRunner.getTurn(board.conversation.profileId);
          if (turn?.status === "done") {
            chatRunner.clearFinishedTurn(board.conversation.profileId);
            return withActiveTurn(board, board.conversation.profileId, null);
          }
          return withActiveTurn(board, board.conversation.profileId, turn);
        }
        return board;
      },
      catch: (cause) => new BridgeError({ cause }),
    }).pipe(
      Effect.tapError((error) =>
        Effect.logDebug(
          "Captains bridge unavailable",
          error.cause instanceof Error ? error.cause.name : error._tag,
        ),
      ),
      Effect.mapError(() => new CaptainsUnavailable({})),
    );
  }),
});
