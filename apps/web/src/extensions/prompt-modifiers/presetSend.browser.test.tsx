import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

// Exercise the real client services against the in-process fixture transport.
vi.mock("../forkExtensions", () => ({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

// Null runs the real compression; a test sets it to hold an image in preparation.
const compression = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock(import("~/lib/imageCompression"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    prepareImageForAttachment: async (...args) => {
      await compression.gate;
      return actual.prepareImageForAttachment(...args);
    },
  };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

import {
  presetScope,
  usePresetStore,
  snapshotPresetForSend,
} from "~/extensions/prompt-modifiers/presetStore";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";

const role = { model: "gpt-5.4", effort: "default" };
const selected = { ...PROCUREMENT_ORCHESTRATOR, worker: role, reviewer: role, skills: [] };
function withGates() {
  const baseFetch = globalThis.fetch;
  const state = { enabled: true, reads: 0, status: 200 };
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname === "/api/extensions/traces/gates") {
      state.reads++;
      if (state.status !== 200) return new Response(null, { status: state.status });
      return Response.json({ tracesSurfaceEnabled: true, promptModifiersEnabled: state.enabled });
    }
    if (url.origin !== location.origin) throw Error("Offline check: blocked non-fixture URL");
    return baseFetch(input, init);
  });
  return { state, [Symbol.dispose]: () => spy.mockRestore() };
}
async function mountThread(thread: ReturnType<typeof threadWithHistory>) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using resources = new AsyncDisposableStack();
  // AppRoot owns its router.
  resources.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  return resources.move();
}
it("honors the preset at the original Enter while an image is preparing", async () => {
  const thread = threadWithHistory("signoff-held-send", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using gates = withGates();
  await using _app = await mountThread(thread);
  const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const scope = presetScope(ENVIRONMENT_ID, target);
  const store = usePresetStore.getState();
  store.save(ENVIRONMENT_ID, selected);
  store.select(scope, selected);
  await vi.waitFor(() => expect(gates.state.reads).toBeGreaterThan(0));
  const compressed = Promise.withResolvers<void>();
  compression.gate = compressed.promise;
  using _cleanup = {
    [Symbol.dispose]: () => {
      compressed.resolve();
      compression.gate = null;
    },
  };
  using _uploads = acceptAttachmentUploads();
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  const data = new DataTransfer();
  data.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await userEvent.keyboard("check image{Enter}");
  await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
  const replacement = { ...selected, id: "after-enter", revision: 2 };
  store.save(ENVIRONMENT_ID, replacement);
  store.select(scope, replacement);
  compressed.resolve();
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().some((c) => c.type === "message.dispatch") ||
        document.body.textContent?.includes("Run preset changed"),
    ).toBe(true),
  );
  expect(dispatchedCommands().filter((c) => c.type === "message.dispatch")).toEqual([]);
  await expect
    .element(
      page.getByText(
        "Run preset changed. Review and apply it again, or turn it off before sending.",
      ),
    )
    .toBeVisible();
});
it.each([200, 404, 405, 501])(
  "publishes a confirmed Send gate response to the mounted footer and all scopes (%s)",
  async (status) => {
    const thread = threadWithHistory(`signoff-mounted-footer-${status}`, 1);
    using _environment = installFakeEnvironment([thread], { acceptCommands: true });
    using gates = withGates();
    await using _app = await mountThread(thread);
    const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
    const scope = presetScope(ENVIRONMENT_ID, target);
    const other = presetScope(
      ENVIRONMENT_ID,
      scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("other-gate-test")),
    );
    const store = usePresetStore.getState();
    store.save(ENVIRONMENT_ID, selected);
    store.select(scope, selected);
    store.select(other, selected);
    await vi.waitFor(() =>
      expect(document.querySelector('[aria-label="Run Presets"]')).not.toBeNull(),
    );
    gates.state.enabled = false;
    gates.state.status = status;
    const result = await snapshotPresetForSend(ENVIRONMENT_ID, target, "inspect", false, "codex");
    expect(result).toEqual({ preset: null });
    await vi.waitFor(() => expect(usePresetStore.getState().selections[scope]).toBeUndefined());

    await vi.waitFor(() => {
      expect(document.querySelector('button[aria-label="Utilities"]')).toBeNull();
      expect(document.querySelector('button[aria-label="Run Presets"]')).toBeNull();
      expect(usePresetStore.getState().selections[other]).toBeUndefined();
    });
  },
);
it("allows native slash commands even with a stale saved preset selection", async () => {
  const thread = threadWithHistory("signoff-slash-stale", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using gates = withGates();
  await using _app = await mountThread(thread);
  const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const scope = presetScope(ENVIRONMENT_ID, target);
  const store = usePresetStore.getState();
  store.save(ENVIRONMENT_ID, selected);
  store.select(scope, { ...selected, revision: 99 });
  await vi.waitFor(() => expect(gates.state.reads).toBeGreaterThan(0));
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await userEvent.keyboard("/compact keep quotes{Enter}");
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().some(
        (command) => command.type === "message.dispatch" && command.text === "/compact keep quotes",
      ),
    ).toBe(true),
  );
  expect(document.body.textContent ?? "").not.toContain("Run preset changed");
});
it("does not let an earlier in-flight enabled gate query overwrite a newer Send disable", async () => {
  const thread = threadWithHistory("signoff-late-gate", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  const baseFetch = globalThis.fetch;
  const slowEnabled = Promise.withResolvers<Response>();
  let callIndex = 0;
  using _fetch = {
    [Symbol.dispose]: () => spy.mockRestore(),
  };
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname === "/api/extensions/traces/gates") {
      callIndex++;
      if (callIndex === 1) return slowEnabled.promise;
      return Response.json({ tracesSurfaceEnabled: true, promptModifiersEnabled: false });
    }
    if (url.origin !== location.origin) throw Error("Offline check: blocked non-fixture URL");
    return baseFetch(input, init);
  });
  await using _app = await mountThread(thread);
  const target = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const scope = presetScope(ENVIRONMENT_ID, target);
  const store = usePresetStore.getState();
  store.save(ENVIRONMENT_ID, selected);
  store.select(scope, selected);
  await vi.waitFor(() => expect(callIndex).toBeGreaterThanOrEqual(1));
  const result = await snapshotPresetForSend(ENVIRONMENT_ID, target, "inspect", false, "codex");
  expect(result).toEqual({ preset: null });
  slowEnabled.resolve(Response.json({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
  await slowEnabled.promise;
  await Promise.resolve();
  await Promise.resolve();
  await vi.waitFor(() => {
    expect(document.querySelector('button[aria-label="Utilities"]')).toBeNull();
    expect(document.querySelector('button[aria-label="Run Presets"]')).toBeNull();
    expect(usePresetStore.getState().selections[scope]).toBeUndefined();
  });
});
