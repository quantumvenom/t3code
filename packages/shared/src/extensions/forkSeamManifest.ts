export const forkSeamManifest = {
  baselineSha: "6d1e86e5a0",
  ownedPrefixes: [
    "apps/web/src/extensions/",
    "apps/server/src/extensions/",
    "packages/contracts/src/extensions/",
    "packages/shared/src/extensions/",
  ],
  upstreamSeams: [
    "apps/web/src/components/sidebar/SidebarChrome.tsx",
    "apps/web/src/rightPanelStore.ts",
    "apps/web/src/components/RightPanelTabs.tsx",
    "apps/web/src/components/ChatView.tsx",
    "apps/web/src/components/chat/RightPanelSurfaceContent.tsx",
    "apps/web/src/components/chat/useComposerSend.ts",
    "apps/web/src/components/chat/chatViewSend.ts",
    "apps/web/src/components/settings/KeybindingsSettings.logic.ts",
    "apps/web/vite.config.ts",
    "apps/server/src/server.ts",
    "packages/contracts/src/environmentHttp.ts",
    "packages/contracts/src/index.ts",
    "packages/contracts/src/keybindings.ts",
    "packages/shared/src/keybindings.ts",
    "packages/shared/package.json",
  ],
  generatedCatalogs: ["de", "en", "es", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh"].map(
    (locale) => `apps/web/src/i18n/translations/${locale}.json`,
  ),
} as const;
