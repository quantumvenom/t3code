import { expect, it } from "vite-plus/test";
import { unsupportedGates } from "./serverGates";

it("confirms native-only servers without treating transient failures as disabled", () => {
  for (const status of [404, 405, 501])
    expect(unsupportedGates({ cause: { reason: { response: { status } } } })).toBe(true);
  for (const error of [{ status: 500 }, { status: 503 }, new Error("offline")])
    expect(unsupportedGates(error)).toBe(false);
});
