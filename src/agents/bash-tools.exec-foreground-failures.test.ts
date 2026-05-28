/**
 * Foreground exec failure tests.
 * Verifies failed process outcomes surface useful text/details for shell
 * errors, timeouts, signals, and runtime failures.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpawnInput } from "../process/supervisor/index.js";
import { captureEnv } from "../test-utils/env.js";
import { resetProcessRegistryForTests } from "./bash-process-registry.js";
import { __testing, createExecTool } from "./bash-tools.exec.js";
import { resolveShellFromPath } from "./shell-utils.js";

const supervisorMock = vi.hoisted(() => ({
  spawn: vi.fn(),
  cancel: vi.fn(),
  cancelScope: vi.fn(),
  reconcileOrphans: vi.fn(),
  getRecord: vi.fn(),
}));

vi.mock("../process/supervisor/index.js", () => ({
  getProcessSupervisor: () => supervisorMock,
}));

const isWin = process.platform === "win32";
const defaultShell = isWin
  ? undefined
  : process.env.OPENCLAW_TEST_SHELL || resolveShellFromPath("bash") || process.env.SHELL || "sh";

function requireTextContent(
  result: Awaited<ReturnType<ReturnType<typeof createExecTool>["execute"]>>,
) {
  const content = result.content[0];
  expect(content?.type).toBe("text");
  if (content?.type !== "text") {
    throw new Error(`expected text content, got ${content?.type ?? "missing"}`);
  }
  return content.text;
}

function requireFailedDetails(
  details: Awaited<ReturnType<ReturnType<typeof createExecTool>["execute"]>>["details"],
) {
  expect(details.status).toBe("failed");
  if (details.status !== "failed") {
    throw new Error(`expected failed details, got ${details.status}`);
  }
  return details;
}

const fakeSecretOutput = "OPENAI_API_KEY=sk-proj-redaction-canary-1234567890";

describe("exec foreground failures", () => {
  let envSnapshot: ReturnType<typeof captureEnv>;
  let tempRoot: string | undefined;

  beforeEach(() => {
    vi.useRealTimers();
    envSnapshot = captureEnv(["HOME", "USERPROFILE", "OPENCLAW_HOME", "SHELL"]);
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openclaw-exec-foreground-failures-"));
    process.env.HOME = tempRoot;
    process.env.USERPROFILE = tempRoot;
    process.env.OPENCLAW_HOME = tempRoot;
    if (!isWin && defaultShell) {
      process.env.SHELL = defaultShell;
    }
    supervisorMock.spawn.mockReset();
    supervisorMock.cancel.mockReset();
    supervisorMock.cancelScope.mockReset();
    supervisorMock.reconcileOrphans.mockReset();
    supervisorMock.getRecord.mockReset();
    resetProcessRegistryForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    const dir = tempRoot;
    tempRoot = undefined;
    envSnapshot.restore();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns a failed text result when the default timeout is exceeded", async () => {
    const tool = createExecTool({
      security: "full",
      ask: "off",
      timeoutSec: 1,
      backgroundMs: 10,
      allowBackground: false,
    });
    supervisorMock.spawn.mockImplementationOnce(async (input: SpawnInput) => ({
      runId: input.runId ?? "call-timeout",
      pid: 1234,
      startedAtMs: Date.now(),
      stdin: {
        write: vi.fn(),
        end: vi.fn(),
        destroy: vi.fn(),
      },
      wait: vi.fn(async () => ({
        reason: "overall-timeout" as const,
        exitCode: null,
        exitSignal: null,
        durationMs: input.timeoutMs ?? 50,
        stdout: "",
        stderr: "",
        timedOut: true,
        noOutputTimedOut: false,
      })),
      cancel: vi.fn(),
    }));

    const result = await tool.execute("call-timeout", {
      command: "echo never-runs",
      host: "gateway",
    });

    expect(supervisorMock.spawn).toHaveBeenCalledOnce();
    expect(supervisorMock.spawn.mock.calls[0]?.[0]?.timeoutMs).toBe(1_000);
    const text = requireTextContent(result);
    expect(text).toMatch(/timed out/i);
    expect(text).toMatch(/re-run with a higher timeout/i);
    const details = requireFailedDetails(result.details);
    expect(details.exitCode).toBeNull();
    expect(details.timedOut).toBe(true);
    expect(details.aggregated).toBe("");
    expect(details.durationMs).toBeTypeOf("number");
    expect(details.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("redacts secret-shaped stdout before returning foreground results", () => {
    const result = __testing.buildExecForegroundResult({
      outcome: {
        status: "completed",
        exitCode: 0,
        exitSignal: null,
        durationMs: 1,
        aggregated: `${fakeSecretOutput}\n`,
        timedOut: false,
      },
    });

    const text = (result.content[0] as { text?: string }).text ?? "";
    const details = result.details as { aggregated?: string };
    expect(text).not.toContain(fakeSecretOutput);
    expect(details.aggregated).not.toContain(fakeSecretOutput);
    expect(text).toContain("OPENAI_API_KEY=sk-pro…7890");
    expect(details.aggregated).toContain("OPENAI_API_KEY=sk-pro…7890");
  });

  it("redacts secret-shaped warning text before returning foreground results", () => {
    const result = __testing.buildExecForegroundResult({
      warningText: `Warning: ${fakeSecretOutput}`,
      outcome: {
        status: "completed",
        exitCode: 0,
        exitSignal: null,
        durationMs: 1,
        aggregated: "ok\n",
        timedOut: false,
      },
    });

    const text = (result.content[0] as { text?: string }).text ?? "";
    expect(text).not.toContain(fakeSecretOutput);
    expect(text).toContain("OPENAI_API_KEY=sk-pro…7890");
  });

  it("redacts secret-shaped output from background exec details tail", () => {
    const result = __testing.buildExecRunningResult({
      sessionId: "sess-redact-background",
      pid: 12345,
      startedAt: Date.now(),
      cwd: "/tmp",
      tail: `${fakeSecretOutput}\n`,
    });

    const details = result.details as { status?: string; tail?: string };
    expect(details.status).toBe("running");
    expect(details.tail).not.toContain(fakeSecretOutput);
    expect(details.tail).toContain("OPENAI_API_KEY=***");
  });

  it("redacts secret-shaped warning text before returning background exec results", () => {
    const result = __testing.buildExecRunningResult({
      warningText: `Warning: ${fakeSecretOutput}\n\n`,
      sessionId: "sess-redact-background-warning",
      pid: 12345,
      startedAt: Date.now(),
      cwd: "/tmp",
      tail: "still running\n",
    });

    const text = (result.content[0] as { text?: string }).text ?? "";
    expect(text).not.toContain(fakeSecretOutput);
    expect(text).toContain("OPENAI_API_KEY=sk-pro…7890");
    expect(text).toContain("7890\n\nCommand still running");
    expect(text).toContain("Command still running");
  });

  it("rejects invalid host values before launching a command", async () => {
    const tool = createExecTool({
      security: "full",
      ask: "off",
      allowBackground: false,
    });
    for (const testCase of [
      {
        host: "spark-ff13",
        message: 'Invalid exec host "spark-ff13". Allowed values: auto, sandbox, gateway, node.',
      },
      {
        host: 42,
        message:
          "Invalid exec host value type number. Allowed values: auto, sandbox, gateway, node.",
      },
    ]) {
      const malformedArgs = {
        command: "echo should-not-run",
        host: testCase.host,
      } as unknown as Parameters<typeof tool.execute>[1];

      await expect(tool.execute("call-invalid-host", malformedArgs)).rejects.toThrow(
        testCase.message,
      );
    }
  });
});
