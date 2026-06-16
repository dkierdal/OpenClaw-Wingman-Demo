import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../types.openclaw.js";
import { purgeAgentSessionStoreEntries } from "./cleanup-service.js";
import type { SessionEntry } from "./types.js";

const sessionAccessorMocks = vi.hoisted(() => ({
  applySessionEntryLifecycleMutation: vi.fn(async () => ({
    removedEntries: 0,
    removedSessionKeys: [],
    archivedTranscriptDirectories: [],
    unreferencedArtifacts: null,
    maintenanceReport: null,
    afterCount: 0,
  })),
  listSessionEntries: vi.fn(() => [] as Array<{ sessionKey: string; entry: SessionEntry }>),
}));

vi.mock("./session-accessor.js", () => sessionAccessorMocks);

describe("purgeAgentSessionStoreEntries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("guards deleted-agent lifecycle removals with the listed entry", async () => {
    const opsEntry: SessionEntry = { sessionId: "ops-session", updatedAt: 10 };
    const mainEntry: SessionEntry = { sessionId: "main-session", updatedAt: 20 };
    sessionAccessorMocks.listSessionEntries.mockReturnValue([
      { sessionKey: "agent:ops:main", entry: opsEntry },
      { sessionKey: "agent:main:main", entry: mainEntry },
    ]);
    const cfg = {
      session: { store: "/tmp/openclaw-agent-purge-sessions.json" },
      agents: {
        list: [
          { id: "main", workspace: "/workspace/main" },
          { id: "ops", workspace: "/workspace/ops" },
        ],
      },
    } satisfies OpenClawConfig;

    await purgeAgentSessionStoreEntries(cfg, "ops");

    expect(sessionAccessorMocks.applySessionEntryLifecycleMutation).toHaveBeenCalledWith({
      storePath: "/tmp/openclaw-agent-purge-sessions.json",
      removals: [{ sessionKey: "agent:ops:main", expectedEntry: opsEntry }],
    });
  });
});
