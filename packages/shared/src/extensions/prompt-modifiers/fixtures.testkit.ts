import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";

export const presetProviders: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T00:00:00Z",
    models: ["gpt-6.1-sol", "gpt-6.2-astra"].map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoning_effort",
            role: "reasoning",
            label: "Effort",
            type: "select",
            options: ["low", "xhigh"].map((id) => ({ id, label: id })),
          },
        ],
      },
    })),
    skills: ["procurement-ops", "trace-pointers", "worker-skill", "reviewer-skill"].map((name) => ({
      name,
      enabled: true,
      path: "/synthetic/" + name,
    })),
    slashCommands: [],
  },
];
