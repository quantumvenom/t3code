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
const profile = Schema.Struct({
  id: workerId,
  name: Schema.String.check(Schema.isMaxLength(48), Schema.isPattern(/\S/)),
  role: specialist,
  revision: Schema.Int,
  avatar: Schema.NullOr(
    Schema.String.check(
      Schema.isMaxLength(12000),
      Schema.isPattern(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/),
    ),
  ),
  skills: Schema.Array(skill).check(Schema.isMaxLength(6)),
});
export type CaptainProfile = typeof profile.Type;
export const CaptainRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list"), id: Schema.optionalKey(jobId) }),
  Schema.Struct({ action: Schema.Literal("saveProfile"), profile }),
  Schema.Struct({
    action: Schema.Literal("start"),
    id: jobId,
    brief,
    role: specialist,
    profileId: Schema.optionalKey(workerId),
    revision: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({ action: Schema.Literal("reply"), id: jobId, brief }),
  Schema.Struct({ action: Schema.Literal("cancel"), id: jobId }),
]);
export type CaptainRequest = typeof CaptainRequest.Type;

const step = Schema.Struct({
  role: Schema.Literals(["accounting", "procurement", "maintenance", "review", "operations"]),
  status: Schema.String,
  message: Schema.NullOr(Schema.String),
});
export const CaptainBoard = Schema.Struct({
  online: Schema.Boolean,
  profiles: Schema.Array(profile).check(Schema.isMaxLength(16)),
  availableSkills: Schema.Struct({
    accounting: Schema.Array(skill),
    procurement: Schema.Array(skill),
    maintenance: Schema.Array(skill),
  }),
  jobs: Schema.Array(
    Schema.Struct({
      id: jobId,
      title: Schema.String,
      profileId: workerId,
      role: specialist,
      status: Schema.String,
      created: Schema.Number,
    }),
  ).check(Schema.isMaxLength(80)),
  detail: Schema.NullOr(
    Schema.Struct({
      id: jobId,
      brief: Schema.String,
      steps: Schema.Array(step).check(Schema.isMaxLength(3)),
    }),
  ),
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
