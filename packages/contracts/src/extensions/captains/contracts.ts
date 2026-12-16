import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";

const jobId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
);
const brief = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(6000),
  Schema.isPattern(/\S/),
);
const specialist = Schema.Literals(["accounting", "procurement", "maintenance"]);
export type CaptainSpecialist = typeof specialist.Type;
const workerId = Schema.String.check(
  Schema.isPattern(/^(?:accounting|procurement|maintenance|agk-controller|p-[0-9a-f]{12})$/),
);
const skill = Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/));
const chatThreadId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9:_-]{1,128}$/));
const hermesProfileName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/),
);
const modelProvider = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9._:/-]{0,128}$/));
const modelId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9._:/-]{1,128}$/));
const modelEffort = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{0,32}$/));
const captainModel = Schema.Struct({
  provider: modelProvider,
  model: modelId,
  effort: modelEffort,
});
export type CaptainModel = typeof captainModel.Type;
export const DEFAULT_CAPTAIN_MODEL: CaptainModel = {
  provider: "",
  model: "gpt-6.3-astra",
  effort: "low",
};
const authorizedCaptainSubagent = Schema.Struct({
  kind: Schema.Literal("captain"),
  profileId: workerId,
});
const authorizedProfileSubagent = Schema.Struct({
  kind: Schema.Literal("profile"),
  profile: hermesProfileName,
});
const authorizedModelSubagent = Schema.Struct({
  kind: Schema.Literal("model"),
  provider: modelProvider,
  model: modelId,
  effort: modelEffort,
});
const authorizedSubagent = Schema.Union([
  authorizedCaptainSubagent,
  authorizedProfileSubagent,
  authorizedModelSubagent,
]);
export type CaptainAuthorizedSubagent = typeof authorizedSubagent.Type;
const profile = Schema.Struct({
  id: workerId,
  name: Schema.String.check(Schema.isMaxLength(48), Schema.isPattern(/\S/)),
  role: specialist,
  description: Schema.String.check(Schema.isMaxLength(320)),
  alias: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{0,32}$/)),
  notifications: Schema.Boolean,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-1)),
  avatar: Schema.NullOr(
    Schema.String.check(
      Schema.isMaxLength(20000),
      Schema.isPattern(/^data:image\/(?:jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/),
    ),
  ),
  skills: Schema.Array(skill).check(Schema.isMaxLength(32)),
  defaultModel: captainModel.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CAPTAIN_MODEL)),
  ),
  authorizedSubagents: Schema.Array(authorizedSubagent)
    .check(Schema.isMaxLength(24))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  hermesProfile: Schema.NullOr(hermesProfileName).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
});
export type CaptainProfile = typeof profile.Type;
const automation = Schema.Struct({
  id: jobId,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-1)),
  name: Schema.String.check(Schema.isMaxLength(80), Schema.isPattern(/\S/)),
  instructions: brief,
  trigger: Schema.Literals(["manual", "daily", "weekly"]),
  time: Schema.String.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/)),
  weekday: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
  target: Schema.Literals(["standing", "assignment"]),
  enabled: Schema.Boolean,
});
export type CaptainAutomation = typeof automation.Type;
const instruction = Schema.Struct({
  version: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  text: Schema.String.check(Schema.isMaxLength(8000)),
});
const deckTone = Schema.Literals(["neutral", "info", "success", "warning", "danger"]);
export type CaptainDeckTone = typeof deckTone.Type;
const deckAttention = Schema.Literals(["collapsed", "standard", "extended"]);
export type CaptainDeckAttention = typeof deckAttention.Type;
const deckId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,48}$/));
const deckLink = Schema.String.check(
  Schema.isMaxLength(512),
  Schema.isPattern(/^https:\/\/[^\s<>"]+$/),
);
const deckTitle = Schema.String.check(Schema.isMaxLength(80), Schema.isPattern(/\S/));
const deckTableRow = Schema.Struct({
  id: deckId,
  cells: Schema.Array(Schema.String.check(Schema.isMaxLength(160))).check(Schema.isMaxLength(8)),
  badge: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  tone: Schema.optionalKey(deckTone),
  href: Schema.optionalKey(deckLink),
  linkLabel: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
});
const deckTableWidget = Schema.Struct({
  id: deckId,
  kind: Schema.Literal("table"),
  title: deckTitle,
  columns: Schema.Array(Schema.String.check(Schema.isMaxLength(40))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  rows: Schema.Array(deckTableRow).check(Schema.isMaxLength(40)),
});
const deckKanbanCard = Schema.Struct({
  id: deckId,
  title: Schema.String.check(Schema.isMaxLength(120), Schema.isPattern(/\S/)),
  meta: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(160))),
  court: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  tone: Schema.optionalKey(deckTone),
  href: Schema.optionalKey(deckLink),
  linkLabel: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
});
const deckKanbanColumn = Schema.Struct({
  id: deckId,
  title: Schema.String.check(Schema.isMaxLength(48), Schema.isPattern(/\S/)),
  tone: Schema.optionalKey(deckTone),
  cards: Schema.Array(deckKanbanCard).check(Schema.isMaxLength(25)),
});
const deckKanbanWidget = Schema.Struct({
  id: deckId,
  kind: Schema.Literal("kanban"),
  title: deckTitle,
  columns: Schema.Array(deckKanbanColumn).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
});
const deckWidget = Schema.Union([deckTableWidget, deckKanbanWidget]);
export type CaptainDeckWidget = typeof deckWidget.Type;
const deckPayload = Schema.Struct({
  title: deckTitle,
  attention: deckAttention,
  updatedAt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  sourceJobId: Schema.optionalKey(jobId),
  widgets: Schema.Array(deckWidget).check(Schema.isMaxLength(4)),
});
export type CaptainDeckPayload = typeof deckPayload.Type;
const deck = Schema.Struct({
  ...deckPayload.fields,
  version: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type CaptainDeck = typeof deck.Type;
const skillCatalogEntry = Schema.Struct({
  name: skill,
  description: Schema.String.check(Schema.isMaxLength(320)),
  source: Schema.Literals(["repo", "hermes", "profile"]),
});
export type CaptainSkillEntry = typeof skillCatalogEntry.Type;
const hermesSessionSummary = Schema.Struct({
  id: chatThreadId,
  title: Schema.String.check(Schema.isMaxLength(160)),
  startedAt: Schema.Number,
  lastActivityAt: Schema.Number,
  messageCount: Schema.Int,
  model: Schema.NullOr(Schema.String.check(Schema.isMaxLength(128))),
});
export type CaptainHermesSession = typeof hermesSessionSummary.Type;
const hermesChatMessage = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(128)),
  role: Schema.Literals(["user", "assistant"]),
  content: Schema.String.check(Schema.isMaxLength(32000)),
  timestamp: Schema.Number,
});
export type CaptainHermesMessage = typeof hermesChatMessage.Type;
const hermesToolCall = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(128)),
  name: Schema.String.check(Schema.isMaxLength(128)),
  status: Schema.Literals(["running", "done", "error"]),
  durationMs: Schema.optionalKey(Schema.Int),
});
export type CaptainHermesToolCall = typeof hermesToolCall.Type;
const hermesActiveTurn = Schema.Struct({
  turnId: jobId,
  profileId: workerId,
  sessionId: Schema.NullOr(chatThreadId),
  userMessage: Schema.String.check(Schema.isMaxLength(6000)),
  text: Schema.String.check(Schema.isMaxLength(32000)),
  tools: Schema.Array(hermesToolCall).check(Schema.isMaxLength(40)),
  status: Schema.Literals(["running", "done", "error"]),
  error: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  startedAt: Schema.Number,
});
export type CaptainHermesTurn = typeof hermesActiveTurn.Type;
const saved = { profileId: workerId, revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) };
const request = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("list"),
    id: Schema.optionalKey(jobId),
    profileId: Schema.optionalKey(workerId),
    before: Schema.optionalKey(jobId),
  }),
  Schema.Struct({ action: Schema.Literal("removeProfile"), ...saved }),
  Schema.Struct({
    action: Schema.Literal("saveInstruction"),
    profileId: workerId,
    file: Schema.Literals(["AGENTS.md", "CREW.md"]),
    ...instruction.fields,
  }),
  Schema.Struct({
    action: Schema.Literal("saveDeck"),
    profileId: workerId,
    version: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    deck: deckPayload,
  }),
  Schema.Struct({
    action: Schema.Literal("setChatThread"),
    profileId: workerId,
    threadId: Schema.NullOr(chatThreadId),
  }),
  Schema.Struct({
    action: Schema.Literal("setHermesSession"),
    profileId: workerId,
    sessionId: Schema.NullOr(chatThreadId),
  }),
  Schema.Struct({
    action: Schema.Literal("sendChat"),
    profileId: workerId,
    message: brief,
    sessionId: Schema.optionalKey(Schema.NullOr(chatThreadId)),
    model: Schema.optionalKey(modelId),
    provider: Schema.optionalKey(modelProvider),
    effort: Schema.optionalKey(modelEffort),
  }),
  Schema.Struct({
    action: Schema.Literal("pollChat"),
    profileId: workerId,
  }),
  Schema.Struct({
    action: Schema.Literal("stopChat"),
    profileId: workerId,
  }),
  Schema.Struct({
    action: Schema.Literal("createSkill"),
    profileId: Schema.optionalKey(workerId),
    name: skill,
    description: Schema.String.check(Schema.isMaxLength(320)),
    body: Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(12000),
      Schema.isPattern(/\S/),
    ),
    attachToProfile: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ action: Schema.Literal("saveAutomation"), profileId: workerId, automation }),
  Schema.Struct({ action: Schema.Literal("deleteAutomation"), ...saved, automationId: jobId }),
  Schema.Struct({
    action: Schema.Literal("runAutomation"),
    ...saved,
    automationId: jobId,
    id: jobId,
  }),
  Schema.Struct({
    action: Schema.Literal("saveProfile"),
    profile,
    createHermesProfile: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    action: Schema.Literal("start"),
    id: jobId,
    brief,
    role: specialist,
    profileId: Schema.optionalKey(workerId),
    revision: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    action: Schema.Literal("reply"),
    profileId: Schema.optionalKey(workerId),
    id: jobId,
    brief,
  }),
  Schema.Struct({
    action: Schema.Literal("cancel"),
    profileId: Schema.optionalKey(workerId),
    id: jobId,
  }),
]);
// The HTTP codec otherwise silently drops extra properties, including nested rule fields.
const decodeRequest = Schema.decodeUnknownOption(request, { onExcessProperty: "error" });
export const CaptainRequest = Schema.Unknown.check(
  Schema.makeFilter((value) => Option.isSome(decodeRequest(value))),
).pipe(Schema.decodeTo(request));
export type CaptainRequest = typeof CaptainRequest.Type;

const status = Schema.Literals([
  "ready",
  "todo",
  "running",
  "review",
  "blocked",
  "triage",
  "scheduled",
  "done",
  "archived",
]);
const output = Schema.String.check(Schema.isMaxLength(12000));
const step = Schema.Struct({
  role: Schema.Literals(["accounting", "procurement", "maintenance", "review", "operations"]),
  status,
  message: Schema.NullOr(output),
});
const detail = Schema.Struct({
  id: jobId,
  brief: output,
  steps: Schema.Array(step).check(Schema.isMinLength(3), Schema.isMaxLength(3)),
});
const conversation = Schema.Struct({
  profileId: workerId,
  workspace: Schema.String.check(Schema.isMaxLength(4096)),
  instructions: Schema.Struct({ "AGENTS.md": instruction, "CREW.md": instruction }),
  chatThreadId: Schema.optionalKey(Schema.NullOr(chatThreadId)),
  hermesSessionId: Schema.optionalKey(Schema.NullOr(chatThreadId)),
  hermesSessions: Schema.optionalKey(
    Schema.Array(hermesSessionSummary).check(Schema.isMaxLength(30)),
  ),
  hermesMessages: Schema.optionalKey(
    Schema.Array(hermesChatMessage).check(Schema.isMaxLength(200)),
  ),
  activeTurn: Schema.optionalKey(Schema.NullOr(hermesActiveTurn)),
  deck: Schema.optionalKey(Schema.NullOr(deck)),
  automations: Schema.Array(automation).check(Schema.isMaxLength(12)),
  entries: Schema.Array(
    Schema.Struct({
      ...detail.fields,
      created: Schema.Int,
      status,
      thread: Schema.Union([Schema.Literals(["assignment", "chat"]), jobId]),
      replies: Schema.Array(Schema.Struct({ id: Schema.Int, body: output })).check(
        Schema.isMaxLength(6),
      ),
    }),
  ).check(Schema.isMaxLength(8)),
  older: Schema.Boolean,
});
export type CaptainConversation = typeof conversation.Type;
export const CaptainBoard = Schema.Struct({
  online: Schema.Boolean,
  timerCleanupFailed: Schema.optionalKey(Schema.Literal(true)),
  profiles: Schema.Array(profile).check(Schema.isMaxLength(16)),
  availableSkills: Schema.Struct({
    accounting: Schema.Array(skill).check(Schema.isMaxLength(256)),
    procurement: Schema.Array(skill).check(Schema.isMaxLength(256)),
    maintenance: Schema.Array(skill).check(Schema.isMaxLength(256)),
  }),
  skillCatalog: Schema.Array(skillCatalogEntry)
    .check(Schema.isMaxLength(256))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  skillRepoPath: Schema.NullOr(Schema.String.check(Schema.isMaxLength(512))).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  availableProfiles: Schema.Array(hermesProfileName)
    .check(Schema.isMaxLength(64))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  availableProfileMeta: Schema.Record(
    hermesProfileName,
    Schema.Struct({
      title: Schema.String.check(Schema.isMaxLength(80)),
      description: Schema.String.check(Schema.isMaxLength(320)),
    }),
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  jobs: Schema.Array(
    Schema.Struct({
      id: jobId,
      title: Schema.String.check(Schema.isMaxLength(192)),
      profileId: workerId,
      role: specialist,
      status,
      created: Schema.Int,
    }),
  ).check(Schema.isMaxLength(80)),
  conversation: Schema.NullOr(conversation),
  detail: Schema.NullOr(detail),
});
export type CaptainBoard = typeof CaptainBoard.Type;
export class CaptainsUnavailable extends Schema.TaggedError<CaptainsUnavailable>()(
  "CaptainsUnavailable",
  {},
) {}
export class CaptainsDenied extends Schema.TaggedError<CaptainsDenied>()("CaptainsDenied", {}) {}
export const captainsEndpoint = HttpApiEndpoint.post("captains", "/api/extensions/captains", {
  headers: Schema.Struct({
    authorization: Schema.optionalKey(Schema.String),
    dpop: Schema.optionalKey(Schema.String),
  }),
  payload: CaptainRequest,
  success: CaptainBoard,
  error: [
    CaptainsUnavailable.pipe(HttpApiSchema.status(503)),
    CaptainsDenied.pipe(HttpApiSchema.status(403)),
  ],
});
