import {
  fakeDriver,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import * as Driver from "../../../../packages/client-runtime/src/connection/driver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Layer from "effect/Layer";
import * as Resolver from "../../../../packages/client-runtime/src/connection/resolver";
import * as RpcSession from "../../../../packages/client-runtime/src/rpc/session";
import * as Authorization from "../../../../packages/client-runtime/src/authorization/service";
import * as Platform from "../connection/platform";
import * as Runtime from "../lib/runtime";
import { Atom } from "effect/reactivity";
import { afterAll, vi } from "vite-plus/test";
import { type ReactNode } from "react";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { render } from "../../test/render";

// Populate the app registry before the first connection atom starts discovery.
// Resolve the same platform services as the app and supply the in-process socket.
const scope = Scope.makeUnsafe();
const release = appAtomRegistry.mount(Atom.runtime.memoMap);
const memo = appAtomRegistry.get(Atom.runtime.memoMap);
const services = Layer.merge(Resolver.layer, RpcSession.layer({})).pipe(
  Layer.provideMerge(Authorization.layer),
  Layer.provideMerge(Platform.layer),
  Layer.provideMerge(Runtime.layer),
);
await Effect.runPromise(
  memo
    .getOrElseMemoize(Driver.layer, scope, () =>
      Effect.succeed(
        Context.make(Driver.ConnectionDriver, {
          ...fakeDriver,
          preflight: () => Effect.succeed("ready" as const),
        }),
      ),
    )
    .pipe(Effect.provide(services)),
);
afterAll(async () => {
  release();
  await Effect.runPromise(Scope.close(scope, Exit.void));
});

export function serveExtensions(
  respond: (url: URL, request: Request) => Response | Promise<Response> | undefined,
) {
  const baseFetch = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin) throw Error("Off-host request during fixture");
    if (url.pathname.startsWith("/api/extensions/")) {
      const result = respond(url, new Request(input, init));
      if (result) return result;
      if (url.pathname.endsWith("/gates"))
        return Response.json({
          tracesSurfaceEnabled: true,
          promptModifiersEnabled: true,
          captainsEnabled: true,
        });
      if (url.pathname.endsWith("/capabilities"))
        return Response.json({
          tracesEnabled: true,
          workingRead: true,
          primeConfigured: false,
          cardWrite: false,
          version: 1,
        });
      throw Error("Unexpected extension endpoint " + url.pathname);
    }
    return baseFetch(input, init);
  });
}

export async function renderConnected(ui: ReactNode) {
  const wrap = (children: ReactNode) => (
    <AppAtomRegistryProvider>{children}</AppAtomRegistryProvider>
  );
  const screen = await render(wrap(ui));
  return { ...screen, rerender: (next: ReactNode) => screen.rerender(wrap(next)) };
}

export { ENVIRONMENT_ID, installFakeEnvironment, threadWithHistory };
