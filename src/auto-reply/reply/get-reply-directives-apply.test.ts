// Tests applying parsed directives to get-reply execution options.
import { describe, expect, it } from "vitest";
import {
  formatModelDirectiveSelectionEvent,
  formatModelOverrideResetEvent,
  resolveDirectiveStatusModelRef,
} from "./get-reply-directives-apply.js";

describe("formatModelOverrideResetEvent", () => {
  it("names the rejected model override and allowlist recovery path", () => {
    expect(
      formatModelOverrideResetEvent({
        rejectedRef: "ollama/Gemma4-26b-a4-it-gguf",
        initialModelLabel: "github-copilot/gpt-4o",
      }),
    ).toBe(
      "Model override ollama/Gemma4-26b-a4-it-gguf is not allowed for this agent; reverted to github-copilot/gpt-4o. Add ollama/Gemma4-26b-a4-it-gguf to agents.defaults.models or pick an allowed model with /model list.",
    );
  });

  it("keeps the legacy generic message when the rejected ref is unknown", () => {
    expect(
      formatModelOverrideResetEvent({
        initialModelLabel: "github-copilot/gpt-4o",
      }),
    ).toBe("Model override not allowed for this agent; reverted to github-copilot/gpt-4o.");
  });
});

describe("formatModelDirectiveSelectionEvent", () => {
  it("treats an explicit configured-default selection as a session pin", () => {
    expect(
      formatModelDirectiveSelectionEvent({
        modelSelection: {
          provider: "anthropic",
          model: "claude-opus-4-6",
          isDefault: true,
        },
        labelWithAlias: "Opus (anthropic/claude-opus-4-6)",
      }),
    ).toBe("Model set to Opus (anthropic/claude-opus-4-6) for this session.");
  });

  it("keeps reset wording for /model default", () => {
    expect(
      formatModelDirectiveSelectionEvent({
        modelSelection: {
          provider: "anthropic",
          model: "claude-opus-4-6",
          isDefault: true,
          preserveDefaultSelectionSource: false,
        },
        labelWithAlias: "anthropic/claude-opus-4-6",
      }),
    ).toBe("Model reset to default (anthropic/claude-opus-4-6).");
  });
});

describe("resolveDirectiveStatusModelRef", () => {
  const aliasIndex = { byAlias: new Map(), byKey: new Map() };
  const unrestricted = new Set<string>();

  it("resolves parent-pinned selection after /model default clears the session override", () => {
    const parentSessionKey = "agent:main:telegram:group:parent";
    const sessionKey = "agent:main:telegram:group:child";
    const sessionEntry = {
      sessionId: "child-parent-pinned",
      updatedAt: Date.now(),
      parentSessionKey,
    };

    const resolved = resolveDirectiveStatusModelRef({
      cfg: {},
      ctx: { Provider: "telegram", ParentSessionKey: parentSessionKey } as never,
      sessionEntry,
      sessionStore: {
        [sessionKey]: sessionEntry,
        [parentSessionKey]: {
          sessionId: "parent-pinned",
          updatedAt: Date.now(),
          providerOverride: "anthropic",
          modelOverride: "claude-opus-4-6",
          modelOverrideSource: "user",
        },
      },
      sessionKey,
      defaultProvider: "openai",
      defaultModel: "gpt-5.5",
      aliasIndex,
      allowedModelKeys: unrestricted,
      hasModelAllowlist: false,
      provider: "openai",
      model: "gpt-5.5",
      preferDefaultFallback: true,
    });

    expect(resolved).toEqual({
      provider: "anthropic",
      model: "claude-opus-4-6",
    });
  });

  it("honors ModelParentSessionKey when it differs from ParentSessionKey", () => {
    const parentSessionKey = "agent:main:telegram:group:model-parent";
    const sessionKey = "agent:main:telegram:group:child";
    const sessionEntry = {
      sessionId: "child-model-parent",
      updatedAt: Date.now(),
    };

    const resolved = resolveDirectiveStatusModelRef({
      cfg: {},
      ctx: {
        Provider: "telegram",
        ParentSessionKey: "agent:main:telegram:group:thread-parent",
        ModelParentSessionKey: parentSessionKey,
      } as never,
      sessionEntry,
      sessionStore: {
        [sessionKey]: sessionEntry,
        [parentSessionKey]: {
          sessionId: "model-parent-pinned",
          updatedAt: Date.now(),
          providerOverride: "anthropic",
          modelOverride: "claude-opus-4-6",
          modelOverrideSource: "user",
        },
      },
      sessionKey,
      defaultProvider: "openai",
      defaultModel: "gpt-5.5",
      aliasIndex,
      allowedModelKeys: unrestricted,
      hasModelAllowlist: false,
      provider: "openai",
      model: "gpt-5.5",
      preferDefaultFallback: true,
    });

    expect(resolved).toEqual({
      provider: "anthropic",
      model: "claude-opus-4-6",
    });
  });

  it("resolves channel-scoped unpinned selection after /model default", () => {
    const sessionKey = "agent:main:telegram:group:room-1";
    const sessionEntry = {
      sessionId: "channel-scoped-selection",
      updatedAt: Date.now(),
      channel: "telegram",
      groupId: "room-1",
      chatType: "group" as const,
    };

    const resolved = resolveDirectiveStatusModelRef({
      cfg: {
        channels: {
          modelByChannel: {
            telegram: {
              "room-1": "anthropic/claude-opus-4-6",
            },
          },
        },
      } as never,
      ctx: { Provider: "telegram", ChatType: "group" } as never,
      sessionEntry,
      sessionStore: { [sessionKey]: sessionEntry },
      sessionKey,
      defaultProvider: "openai",
      defaultModel: "gpt-5.5",
      aliasIndex,
      allowedModelKeys: unrestricted,
      hasModelAllowlist: false,
      provider: "openai",
      model: "gpt-5.5",
      preferDefaultFallback: true,
    });

    expect(resolved).toEqual({
      provider: "anthropic",
      model: "claude-opus-4-6",
    });
  });

  it("falls back to the configured default after /model default when no inherited override applies", () => {
    const sessionKey = "agent:main:telegram:direct:user-1";
    const sessionEntry = {
      sessionId: "default-fallback",
      updatedAt: Date.now(),
    };

    const resolved = resolveDirectiveStatusModelRef({
      cfg: {},
      ctx: { Provider: "telegram" } as never,
      sessionEntry,
      sessionStore: { [sessionKey]: sessionEntry },
      sessionKey,
      defaultProvider: "openai",
      defaultModel: "gpt-5.5",
      aliasIndex,
      allowedModelKeys: unrestricted,
      hasModelAllowlist: false,
      provider: "anthropic",
      model: "claude-opus-4-6",
      preferDefaultFallback: true,
    });

    expect(resolved).toEqual({
      provider: "openai",
      model: "gpt-5.5",
    });
  });

  it("ignores inherited parent overrides that are outside the agent allowlist", () => {
    const parentSessionKey = "agent:main:telegram:group:model-parent";
    const sessionKey = "agent:main:telegram:group:child";
    const sessionEntry = {
      sessionId: "child-allowlist-blocked",
      updatedAt: Date.now(),
    };

    const resolved = resolveDirectiveStatusModelRef({
      cfg: {},
      ctx: {
        Provider: "telegram",
        ModelParentSessionKey: parentSessionKey,
      } as never,
      sessionEntry,
      sessionStore: {
        [sessionKey]: sessionEntry,
        [parentSessionKey]: {
          sessionId: "parent-allowlist-blocked",
          updatedAt: Date.now(),
          providerOverride: "anthropic",
          modelOverride: "claude-opus-4-6",
          modelOverrideSource: "user",
        },
      },
      sessionKey,
      defaultProvider: "openai",
      defaultModel: "gpt-5.5",
      aliasIndex,
      allowedModelKeys: new Set(["openai/gpt-5.5"]),
      hasModelAllowlist: true,
      provider: "anthropic",
      model: "claude-opus-4-6",
      preferDefaultFallback: true,
    });

    expect(resolved).toEqual({
      provider: "openai",
      model: "gpt-5.5",
    });
  });

  it("accepts inherited models through provider wildcard allowlists", () => {
    const parentSessionKey = "agent:main:telegram:group:model-parent";
    const sessionKey = "agent:main:telegram:group:child";
    const sessionEntry = {
      sessionId: "child-provider-wildcard",
      updatedAt: Date.now(),
    };

    const resolved = resolveDirectiveStatusModelRef({
      cfg: {},
      ctx: {
        Provider: "telegram",
        ModelParentSessionKey: parentSessionKey,
      } as never,
      sessionEntry,
      sessionStore: {
        [sessionKey]: sessionEntry,
        [parentSessionKey]: {
          sessionId: "parent-provider-wildcard",
          updatedAt: Date.now(),
          providerOverride: "openai",
          modelOverride: "gpt-added-after-startup",
          modelOverrideSource: "user",
        },
      },
      sessionKey,
      defaultProvider: "openai",
      defaultModel: "gpt-5.5",
      aliasIndex,
      allowedModelKeys: new Set(["openai/*"]),
      hasModelAllowlist: true,
      provider: "openai",
      model: "gpt-5.5",
      preferDefaultFallback: true,
    });

    expect(resolved).toEqual({
      provider: "openai",
      model: "gpt-added-after-startup",
    });
  });
});
