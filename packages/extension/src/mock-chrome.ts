/**
 * Dev-only Chrome API stub activated when ?mock=1 is in the URL.
 * Allows previewing the side panel UI in a regular browser tab via Vite dev server.
 */
export function installChromeMock() {
  if (typeof window === "undefined") return;
  const g = globalThis as any;
  if (g.chrome?.tabs?.query) return;

  const sampleTabs = [
    { id: 1, title: "SH-Nihil-Mukkesh-25/b-auth", url: "https://github.com/SH-Nihil-Mukkesh-25/b-auth", favIconUrl: "" },
    { id: 2, title: "Project analysis and upgrade suggestions", url: "https://claude.ai/chat/123", favIconUrl: "" },
    { id: 3, title: "ChatGPT", url: "https://chatgpt.com/", favIconUrl: "" },
    { id: 4, title: "b-auth – Firebase console", url: "https://console.firebase.google.com/project/b-auth", favIconUrl: "" },
  ];

  const noop = () => {};
  g.chrome = {
    runtime: {
      getURL: (p: string) => `/${p}`,
    },
    tabs: {
      query: async () => sampleTabs,
      onUpdated: { addListener: noop, removeListener: noop },
      onRemoved: { addListener: noop, removeListener: noop },
      onCreated: { addListener: noop, removeListener: noop },
    },
    permissions: {
      request: async () => true,
    },
    storage: {
      local: {
        get: async () => ({}),
        set: async () => {},
      },
    },
  };
}
