import fs from "node:fs";
import path from "node:path";
import { uniqueStrings } from "@openclaw/normalization-core/string-normalization";
import {
  resolveSessionHistoryTranscriptPathAsync,
  resolveSessionTranscriptResetArchiveCandidatesAsync,
  resolveSessionTranscriptCandidates,
} from "./session-utils.js";

export type SessionTranscriptReadTarget = {
  sessionId: string;
  sessionFile?: string;
  applySessionStartedAtFilter: boolean;
};

export type SessionHistoryFamilyEntry = {
  sessionId?: string;
  sessionFile?: string;
  usageFamilySessionIds?: string[];
};

export const MAX_SESSION_FAMILY_TRANSCRIPT_READ_TARGETS = 32;

export function resolveHistoryFamilySessionIds(
  entry: Pick<SessionHistoryFamilyEntry, "usageFamilySessionIds"> | undefined,
  currentSessionId: string,
): string[] {
  const withoutCurrent = (entry?.usageFamilySessionIds ?? []).filter(
    (sessionId) => sessionId !== currentSessionId,
  );
  return uniqueStrings([...withoutCurrent, currentSessionId]);
}

export function resolveFirstExistingTranscriptCandidate(params: {
  sessionId: string;
  storePath: string | undefined;
  sessionFile?: string;
  agentId?: string;
}): string | undefined {
  return resolveSessionTranscriptCandidates(
    params.sessionId,
    params.storePath,
    params.sessionFile,
    params.agentId,
  ).find((candidate) => fs.existsSync(candidate));
}

export async function resolveSessionFamilyTranscriptReadTargets(params: {
  entry: SessionHistoryFamilyEntry | undefined;
  sessionId: string | undefined;
  storePath: string | undefined;
  agentId?: string;
  includeFamily: boolean;
}): Promise<SessionTranscriptReadTarget[]> {
  if (!params.sessionId) {
    return [];
  }
  const sessionIds = params.includeFamily
    ? resolveHistoryFamilySessionIds(params.entry, params.sessionId)
    : [params.sessionId];
  const targets: SessionTranscriptReadTarget[] = [];
  const seenFiles = new Set<string>();
  const pushTarget = (target: SessionTranscriptReadTarget, limit: number): boolean => {
    if (targets.length >= limit) {
      return false;
    }
    const resolved = target.sessionFile ? path.resolve(target.sessionFile) : undefined;
    if (resolved && seenFiles.has(resolved)) {
      return true;
    }
    if (resolved) {
      seenFiles.add(resolved);
    }
    targets.push({ ...target, ...(resolved ? { sessionFile: resolved } : {}) });
    return targets.length < limit;
  };
  for (const familySessionId of sessionIds) {
    const targetLimit =
      params.includeFamily && familySessionId !== params.sessionId
        ? MAX_SESSION_FAMILY_TRANSCRIPT_READ_TARGETS - 2
        : MAX_SESSION_FAMILY_TRANSCRIPT_READ_TARGETS;
    if (targets.length >= targetLimit && familySessionId !== params.sessionId) {
      continue;
    }
    const archivedFiles = params.includeFamily
      ? await resolveSessionTranscriptResetArchiveCandidatesAsync(
          familySessionId,
          params.storePath,
          familySessionId === params.sessionId ? params.entry?.sessionFile : undefined,
          params.agentId,
        )
      : [];
    const activeFile =
      params.includeFamily || familySessionId !== params.sessionId
        ? resolveFirstExistingTranscriptCandidate({
            sessionId: familySessionId,
            storePath: params.storePath,
            sessionFile:
              familySessionId === params.sessionId ? params.entry?.sessionFile : undefined,
            agentId: params.agentId,
          })
        : await resolveSessionHistoryTranscriptPathAsync(
            familySessionId,
            params.storePath,
            params.entry?.sessionFile,
            { agentId: params.agentId, allowResetArchiveFallback: true },
          );
    const archiveTargetLimit =
      params.includeFamily && familySessionId === params.sessionId && activeFile
        ? Math.max(0, targetLimit - 1)
        : targetLimit;
    for (const file of archivedFiles) {
      if (
        !pushTarget(
          {
            sessionId: familySessionId,
            sessionFile: file,
            applySessionStartedAtFilter: false,
          },
          archiveTargetLimit,
        )
      ) {
        break;
      }
    }
    if (activeFile) {
      pushTarget(
        {
          sessionId: familySessionId,
          sessionFile: activeFile,
          applySessionStartedAtFilter: familySessionId === params.sessionId,
        },
        targetLimit,
      );
    }
  }
  return targets;
}
