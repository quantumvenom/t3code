// oxlint-disable effecttsgo/node-builtin-import -- local WSL process boundary with a fixed executable and bounded stdio.
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodePath from "node:path";
import { CaptainBoard, CaptainsUnavailable, type CaptainRequest } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { recordCaptainBoard } from "./captainChatContext.ts";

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

export const layer = Layer.succeed(CaptainsService, {
  execute: Effect.fn("CaptainsService.execute")(function* (request: CaptainRequest) {
    const windows = yield* HostProcess.isWindows;
    return yield* Effect.tryPromise({
      try: async (signal) => {
        const prefix = ".local/share/t3-captains/";
        const bin = windows ? wsl : NodePath.join(NodeOS.homedir(), prefix, "python");
        const args = windows
          ? ["-d", "Ubuntu", "--cd", "~", "--exec", "./" + prefix + "python"]
          : [];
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
