import * as Schema from "effect/Schema";

const text = (max: number) =>
  Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(max),
    Schema.isPattern(/^[^\x00-\x1f\x7f]+$/),
  );
const skills = Schema.Array(
  Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/)),
).check(Schema.isMaxLength(16));
const role = Schema.Struct({
  model: text(128),
  effort: text(32),
  instanceId: Schema.optional(text(128)),
  effortOptionId: Schema.optional(text(128)),
  skills: Schema.optional(skills),
});
export const ForkRunPreset = Schema.Struct({
  id: text(64).check(Schema.isPattern(/^[a-z][a-z0-9-]*$/)),
  version: Schema.Literal(1),
  revision: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  name: text(80),
  worker: role,
  reviewer: role,
  skills,
  instructions: Schema.String.check(Schema.isMaxLength(4000)),
});
