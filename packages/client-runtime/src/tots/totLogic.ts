import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DelegatedFrom,
  OrchestrationV2AppThreadLineage,
} from "@t3tools/contracts/orchestrationV2";
import type { Tot, TotCharterProposal, TotJob, TotRequest, TotVoice } from "@t3tools/contracts/tot";
import { mSource, msg, plural, part } from "gt-i18n";
import type { M, Msg } from "gt-i18n";

import type { TotPose } from "./totCharacter.ts";

/** Every client's thread status, as its thread list shows it. */
export type TotThreadStatus =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "input"
  | "action"
  | "request"
  | "preparing"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

export type TotState = "needs" | "working" | "idle" | "offline";

export const TOT_STATE_ORDER: ReadonlyArray<TotState> = ["needs", "working", "idle", "offline"];

export const TOT_STATE_LABEL: Record<TotState, string | Msg> = {
  needs: msg({ context: "Tot state" })`Needs you`,
  working: msg({ context: "Tot state" })`Busy`,
  idle: msg({ context: "Tot state" })`Idle`,
  offline: msg({ context: "Tot state" })`Offline`,
};

const TOT_VOICE_STATE_LABEL: Record<TotVoice, Record<TotState, string | Msg>> = {
  toddler: {
    needs: msg({ context: "Tot state, toddler voice" })`Tugging your sleeve`,
    working: msg({ context: "Tot state, toddler voice" })`Playing`,
    idle: msg({ context: "Tot state, toddler voice" })`Just looking`,
    offline: msg({ context: "Tot state, toddler voice" })`Napping`,
  },
  polite: {
    needs: msg({ context: "Tot state" })`Needs you`,
    working: msg({ context: "Tot state" })`Working`,
    idle: msg({ context: "Tot state" })`Watching`,
    offline: msg({ context: "Tot state" })`Offline`,
  },
  grown_up: TOT_STATE_LABEL,
};

/** One Tot's own words for its state. Group headings stay in `TOT_STATE_LABEL`, as they mix voices. */
export function totStateLabel(state: TotState, voice: TotVoice, resolve: M = mSource): string {
  return resolve(TOT_VOICE_STATE_LABEL[voice][state]);
}

export const TOT_VOICE_OPTIONS: ReadonlyArray<{
  readonly value: TotVoice;
  readonly label: string | Msg;
  readonly sample: string | Msg;
}> = [
  {
    value: "toddler",
    label: msg({ context: "Tot voice" })`Full toddler`,
    sample: msg("I did it! The checks are all green! Can I merge it? Pleeease?"),
  },
  {
    value: "polite",
    label: msg({ context: "Tot voice" })`Polite`,
    sample: msg("The checks passed. I'll merge it when you're happy."),
  },
  {
    value: "grown_up",
    label: msg({ context: "Tot voice" })`Grown-up`,
    sample: msg("Checks passed. Ready to merge."),
  },
];

export const TOT_JOB_LABEL: Record<TotJob, string | Msg> = {
  manager: msg("Project manager"),
  hands_on: msg({ context: "Tot job, does the work itself" })`Hands-on`,
};

export type TotCrewTone = "attention" | "failed" | "active" | "quiet";

/** How a crew thread reads on a Tot's Desk: what needs the user sorts first. */
export interface TotCrewStatus {
  readonly label: string | Msg;
  readonly rank: number;
  readonly tone: TotCrewTone;
}

const TOT_CREW_STATUS: Record<TotThreadStatus, TotCrewStatus> = {
  approval: {
    label: msg({ context: "crew thread status" })`Approval`,
    rank: 0,
    tone: "attention",
  },
  input: { label: msg({ context: "crew thread status" })`Question`, rank: 0, tone: "attention" },
  action: { label: msg({ context: "crew thread status" })`Question`, rank: 0, tone: "attention" },
  request: {
    label: msg({ context: "crew thread status" })`Request`,
    rank: 0,
    tone: "attention",
  },
  failed: { label: msg({ context: "crew thread status" })`Failed`, rank: 0, tone: "failed" },
  limited: {
    label: msg({ context: "crew thread status" })`Limited`,
    rank: 0,
    tone: "attention",
  },
  preparing: {
    label: msg({ context: "crew thread status" })`Preparing`,
    rank: 1,
    tone: "active",
  },
  working: { label: msg({ context: "crew thread status" })`Working`, rank: 1, tone: "active" },
  waiting: { label: msg({ context: "crew thread status" })`Waiting`, rank: 1, tone: "active" },
  ready: { label: msg({ context: "crew thread status" })`Ready`, rank: 2, tone: "quiet" },
  connecting: {
    label: msg({ context: "crew thread status" })`Connecting`,
    rank: 2,
    tone: "quiet",
  },
  reconnecting: {
    label: msg({ context: "crew thread status" })`Reconnecting`,
    rank: 2,
    tone: "quiet",
  },
  offline: { label: msg({ context: "crew thread status" })`Offline`, rank: 2, tone: "quiet" },
};

export const TOT_STATE_POSE: Record<TotState, TotPose> = {
  needs: "needs",
  working: "working",
  idle: "awake",
  offline: "asleep",
};

/** Failures need the user too: nothing else will restart a Tot that stopped. */
export function resolveTotState(input: {
  readonly connected: boolean;
  readonly threadStatus: TotThreadStatus | null;
  readonly hasCharterProposal: boolean;
  readonly hasOpenRequests: boolean;
}): TotState {
  if (!input.connected) return "offline";
  if (input.hasCharterProposal || input.hasOpenRequests) return "needs";
  switch (input.threadStatus) {
    case "connecting":
    case "reconnecting":
    case "offline":
      return "offline";
    case "approval":
    case "input":
    case "action":
    case "request":
    case "failed":
    case "limited":
      return "needs";
    case "preparing":
    case "working":
    case "waiting":
      return "working";
    case "ready":
    case null:
      return "idle";
  }
}

export interface ConnectedThreadInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly lineage: OrchestrationV2AppThreadLineage;
  readonly delegatedFrom?: OrchestrationV2DelegatedFrom | null | undefined;
}

export interface ConnectableTot {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
}

export type TotConnection = "self" | "launched" | "project";

const MAX_ANCESTORS = 32;

/**
 * Which Tot to show on a thread: the thread's own, else the nearest Tot up its
 * parents (delegated work can cross environments), else its project's first Tot.
 */
export function resolveConnectedTot<T extends ConnectableTot>(input: {
  readonly thread: ConnectedThreadInput;
  readonly tots: ReadonlyArray<T>;
  readonly readThread: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => Pick<ConnectedThreadInput, "lineage" | "delegatedFrom"> | null;
}): { readonly tot: T; readonly connection: TotConnection } | null {
  const { thread, tots, readThread } = input;
  const totFor = (environmentId: EnvironmentId, threadId: ThreadId) =>
    tots.find((tot) => tot.environmentId === environmentId && tot.threadId === threadId);

  const own = totFor(thread.environmentId, thread.threadId);
  if (own) return { tot: own, connection: "self" };

  let current: Pick<ConnectedThreadInput, "lineage" | "delegatedFrom"> = thread;
  let environmentId = thread.environmentId;
  for (let hops = 0; hops < MAX_ANCESTORS; hops += 1) {
    const parentEnvironmentId: EnvironmentId = current.lineage.parentThreadId
      ? environmentId
      : (current.delegatedFrom?.environmentId ?? environmentId);
    const parentThreadId: ThreadId | undefined =
      current.lineage.parentThreadId ?? current.delegatedFrom?.threadId;
    if (!parentThreadId) break;
    const parentTot = totFor(parentEnvironmentId, parentThreadId);
    if (parentTot) return { tot: parentTot, connection: "launched" };
    const parent = readThread(parentEnvironmentId, parentThreadId);
    if (parent === null) {
      // Finished subagents can drop out of the shell list, so the root is the best remaining link.
      const rootTot = totFor(environmentId, current.lineage.rootThreadId);
      if (rootTot) return { tot: rootTot, connection: "launched" };
      break;
    }
    environmentId = parentEnvironmentId;
    current = parent;
  }

  const projectTot = tots.find(
    (tot) => tot.environmentId === thread.environmentId && tot.projectId === thread.projectId,
  );
  return projectTot ? { tot: projectTot, connection: "project" } : null;
}

/** A stable first suggestion, so reopening the dialog doesn't reshuffle it. */
export function suggestTotCharacterIndex(threadId: string, characterCount: number): number {
  let hash = 0;
  for (const char of threadId) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return hash % characterCount;
}

export interface CharterDiffLine {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
}

/** A longest-common-subsequence line diff. Charters are capped, so the table stays small. */
export function diffCharterLines(before: string, after: string): ReadonlyArray<CharterDiffLine> {
  const left = before === "" ? [] : before.split("\n");
  const right = after === "" ? [] : after.split("\n");
  const widths = right.length + 1;
  const lengths = new Uint16Array((left.length + 1) * widths);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      lengths[i * widths + j] =
        left[i] === right[j]
          ? lengths[(i + 1) * widths + j + 1]! + 1
          : Math.max(lengths[(i + 1) * widths + j]!, lengths[i * widths + j + 1]!);
    }
  }
  const lines: Array<CharterDiffLine> = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      lines.push({ kind: "same", text: left[i]! });
      i += 1;
      j += 1;
    } else if (
      j < right.length &&
      (i === left.length || lengths[i * widths + j + 1]! >= lengths[(i + 1) * widths + j]!)
    ) {
      lines.push({ kind: "added", text: right[j]! });
      j += 1;
    } else {
      lines.push({ kind: "removed", text: left[i]! });
      i += 1;
    }
  }
  return lines;
}

export function totRequestsHeading(
  displayName: string,
  voice: TotVoice,
  resolve: M = mSource,
): string {
  return voice === "toddler"
    ? resolve(msg`${{ name: displayName }} needs you!`)
    : resolve(msg`${{ name: displayName }} needs you`);
}

export function totWakeFoldLabel(
  input: {
    readonly voice: TotVoice;
    readonly checkIns: number;
    readonly updates: number;
  },
  resolve: M = mSource,
): string {
  const { checkIns, updates } = input;
  const total = checkIns + updates;
  const headline =
    input.voice === "toddler"
      ? resolve(
          msg`${plural({ count: total }, { "=1": part`I woke up once. Nothing for you!`, other: part`I woke up ${{ count: total }} times. Nothing for you!` })}`,
        )
      : resolve(
          msg`${plural({ count: total }, { one: part`${{ count: total }} wake with nothing for you`, other: part`${{ count: total }} wakes with nothing for you` })}`,
        );
  const parts =
    checkIns === 0
      ? resolve(
          msg`${plural({ count: updates }, { one: part`${{ count: updates }} thread update`, other: part`${{ count: updates }} thread updates` })}`,
        )
      : updates === 0
        ? resolve(
            msg`${plural({ count: checkIns }, { one: part`${{ count: checkIns }} check-in`, other: part`${{ count: checkIns }} check-ins` })}`,
          )
        : resolve(
            msg`${plural({ checkIns }, { one: part`${{ checkIns }} check-in`, other: part`${{ checkIns }} check-ins` })}, ${plural({ updates }, { one: part`${{ updates }} thread update`, other: part`${{ updates }} thread updates` })}`,
          );
  return `${headline} · ${parts}`;
}

function totCharterProposalTitle(displayName: string, voice: TotVoice, resolve: M): string {
  return voice === "toddler"
    ? resolve(msg`${{ name: displayName }} wants new house rules!`)
    : resolve(msg`${{ name: displayName }} proposes a charter change`);
}

export type TotWaitingItem =
  | { readonly kind: "charter"; readonly id: string; readonly proposal: TotCharterProposal }
  | { readonly kind: "request"; readonly id: string; readonly request: TotRequest };

/** What's waiting on the user, oldest first. A charter change sorts by when it was proposed. */
export function totWaitingItems(
  tot: Pick<Tot, "charterProposal" | "requests">,
): ReadonlyArray<TotWaitingItem> {
  const items: Array<TotWaitingItem & { readonly at: string }> = tot.requests.map((request) => ({
    kind: "request",
    id: request.id,
    request,
    at: request.askedAt,
  }));
  if (tot.charterProposal !== null) {
    items.push({
      kind: "charter",
      id: tot.charterProposal.id,
      proposal: tot.charterProposal,
      at: tot.charterProposal.proposedAt,
    });
  }
  return [...items].sort((left, right) => left.at.localeCompare(right.at));
}

export function totWaitingItemTitle(
  item: TotWaitingItem,
  displayName: string,
  voice: TotVoice,
  resolve: M = mSource,
): string {
  return item.kind === "request"
    ? item.request.question
    : totCharterProposalTitle(displayName, voice, resolve);
}

/** The recommendation leads, so the quickest answer is also the one the Tot thinks is right. */
export function orderTotRequestOptions(request: TotRequest): ReadonlyArray<string> {
  return [...request.options].sort(
    (left, right) =>
      Number(right === request.recommendedOption) - Number(left === request.recommendedOption),
  );
}

/** Threads a Tot started or watches, while they're still open. */
export interface TotCrewThread {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  readonly lineage: { readonly parentThreadId: ThreadId | null };
  readonly archivedAt: string | null;
  readonly settledAt: string | null;
}

function isTotCrewThread(
  tot: Pick<Tot, "threadId" | "watchedThreadIds">,
  totEnvironmentId: EnvironmentId,
  thread: TotCrewThread,
): boolean {
  return (
    thread.environmentId === totEnvironmentId &&
    (thread.lineage.parentThreadId === tot.threadId || tot.watchedThreadIds.includes(thread.id)) &&
    thread.archivedAt === null &&
    thread.settledAt === null
  );
}

/** A Tot's open crew: who's working or needs the user, and the finished runs nobody settled yet. */
export function totCrew<T extends TotCrewThread>(input: {
  readonly tot: Pick<Tot, "threadId" | "watchedThreadIds">;
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<T>;
  readonly threadStatus: (thread: T) => TotThreadStatus;
}) {
  const active: Array<{ readonly thread: T; readonly status: TotCrewStatus }> = [];
  const finished: Array<T> = [];
  for (const thread of input.threads) {
    if (!isTotCrewThread(input.tot, input.environmentId, thread)) continue;
    const status = input.threadStatus(thread);
    if (status === "ready") finished.push(thread);
    else active.push({ thread, status: TOT_CREW_STATUS[status] });
  }
  active.sort(
    (left, right) =>
      left.status.rank - right.status.rank || left.thread.title.localeCompare(right.thread.title),
  );
  finished.sort((left, right) => left.title.localeCompare(right.title));
  return { active, finished };
}
