import type { VcsStatusResult } from "@t3tools/contracts/git";
import type { ReviewDiffPreviewResult } from "@t3tools/contracts/review";
import { resolveAutoFeatureBranchName } from "@t3tools/shared/git";
import { assert, describe, it } from "vite-plus/test";
import {
  buildMenuItems,
  gitButlerChangesRevision,
  requiresDefaultBranchConfirmation,
  resolveChangesSummary,
  resolveChangesTotals,
  resolveLiveThreadBranchUpdate,
  resolveQuickAction,
  getMenuActionDisabledReason,
} from "./GitActionsControl.logic";

function status(overrides: Partial<VcsStatusResult> = {}): VcsStatusResult {
  return {
    isRepo: true,
    hasPrimaryRemote: true,
    isDefaultRef: false,
    refName: "feature/test",
    hasWorkingTreeChanges: false,
    workingTree: {
      files: [],
      insertions: 0,
      deletions: 0,
    },
    hasUpstream: true,
    aheadCount: 0,
    behindCount: 0,
    pr: null,
    ...overrides,
  };
}

function pushDisabledReason(gitStatus: VcsStatusResult): string | null {
  const item = buildMenuItems(gitStatus, false).find((menuItem) => menuItem.id === "push");
  assert.isDefined(item);
  return getMenuActionDisabledReason({ item, gitStatus, isBusy: false, hasPrimaryRemote: true });
}

describe("when: ref is clean, ahead, and has an open PR", () => {
  it("resolveQuickAction prefers push", () => {
    const quick = resolveQuickAction(
      status({
        aheadCount: 3,
        pr: {
          number: 13,
          title: "Open PR",
          url: "https://example.com/pr/13",
          baseRef: "main",
          headRef: "feature/test",
          state: "open",
        },
      }),
      false,
    );
    assert.deepInclude(quick, { kind: "run_action", action: "push", label: "Push" });
  });
});

describe("when: ref is clean, up to date, and has no open PR", () => {
  it("enables create PR when synced with upstream but ahead of default, even with local changes", () => {
    const syncedFeature = status({
      aheadCount: 0,
      behindCount: 0,
      aheadOfDefaultCount: 1,
      pr: null,
    });

    const quick = resolveQuickAction(syncedFeature, false);
    assert.deepInclude(quick, {
      label: "Create PR",
      disabled: false,
      kind: "run_action",
      action: "create_pr",
    });

    const items = buildMenuItems(syncedFeature, false);
    assert.equal(items.find((item) => item.id === "pr")?.disabled, false);

    const dirtyFeature = { ...syncedFeature, hasWorkingTreeChanges: true };
    assert.equal(
      buildMenuItems(dirtyFeature, false).find((item) => item.id === "pr")?.disabled,
      false,
    );
    assert.equal(pushDisabledReason(dirtyFeature), "No local commits to push.");
  });
});

describe("when: on default ref without open PR", () => {
  it("resolveQuickAction returns commit and push when local changes exist", () => {
    const quick = resolveQuickAction(
      status({ refName: "main", hasWorkingTreeChanges: true }),
      false,
      true,
    );
    assert.deepInclude(quick, {
      kind: "run_action",
      action: "commit_push",
      label: "Commit & push",
      disabled: false,
    });
  });
});

describe("when: local changes are behind upstream", () => {
  it("keeps the commit action available without pushing, with or without an open PR", () => {
    const behind = status({ hasWorkingTreeChanges: true, behindCount: 2 });
    const commit = {
      label: "Commit",
      disabled: false,
      kind: "run_action",
      action: "commit",
    } as const;
    assert.deepEqual(resolveQuickAction(behind, false), commit);
    assert.equal(
      pushDisabledReason({ ...behind, aheadCount: 1 }),
      "Branch is behind upstream. Pull/rebase before pushing.",
    );
    assert.deepEqual(
      resolveQuickAction(
        {
          ...behind,
          pr: {
            number: 13,
            title: "Open PR",
            url: "https://example.com/pr/13",
            baseRef: "main",
            headRef: "feature/test",
            state: "open",
          },
        },
        false,
      ),
      commit,
    );
  });
});

describe("when: ref has no upstream configured", () => {
  it("resolveQuickAction runs push and create PR when no upstream and commits are ahead", () => {
    const quick = resolveQuickAction(
      status({
        hasUpstream: false,
        aheadCount: 2,
        pr: null,
      }),
      false,
    );
    assert.deepInclude(quick, {
      kind: "run_action",
      action: "create_pr",
      label: "Push & create PR",
      disabled: false,
    });
  });

  it("resolveQuickAction publishes when no origin remote exists", () => {
    const quick = resolveQuickAction(
      status({
        hasUpstream: false,
        aheadCount: 2,
        pr: null,
      }),
      false,
      false,
      false,
    );
    assert.deepEqual(quick, {
      kind: "open_publish",
      label: "Publish repository",
      disabled: false,
    });
  });

  it("avoids push and PR actions when tracking a local branch with no remote", () => {
    const localTracking = status({ hasPrimaryRemote: false, hasUpstream: true, aheadCount: 1 });
    assert.deepEqual(
      buildMenuItems(localTracking, false, false).map((item) => item.id),
      ["commit"],
    );
    assert.deepEqual(
      resolveQuickAction({ ...localTracking, hasWorkingTreeChanges: true }, false, false, false),
      { kind: "run_action", action: "commit", label: "Commit", disabled: false },
    );
    const publish = { kind: "open_publish", label: "Publish repository", disabled: false };
    assert.deepEqual(resolveQuickAction(localTracking, false, false, false), publish);
    assert.deepEqual(
      resolveQuickAction(
        { ...localTracking, aheadCount: 0, aheadOfDefaultCount: 1 },
        false,
        false,
        false,
      ),
      publish,
    );
  });
});

describe("requiresDefaultBranchConfirmation", () => {
  it("requires confirmation for push actions on default ref", () => {
    assert.isFalse(requiresDefaultBranchConfirmation("commit", true));
    assert.isTrue(requiresDefaultBranchConfirmation("push", true));
    assert.isTrue(requiresDefaultBranchConfirmation("create_pr", true));
    assert.isTrue(requiresDefaultBranchConfirmation("commit_push", true));
    assert.isTrue(requiresDefaultBranchConfirmation("commit_push_pr", true));
    assert.isFalse(requiresDefaultBranchConfirmation("commit_push", false));
    assert.isFalse(requiresDefaultBranchConfirmation("push", false));
  });
});

describe("resolveLiveThreadBranchUpdate", () => {
  it("returns a branch update when live git status differs from stored thread metadata", () => {
    const update = resolveLiveThreadBranchUpdate({
      threadBranch: "feature/old-ref",
      gitStatus: status({ refName: "effect-atom" }),
    });

    assert.deepEqual(update, {
      branch: "effect-atom",
    });
  });
});

describe("resolveAutoFeatureBranchName", () => {
  it("increments suffix when the preferred ref name already exists", () => {
    const ref = resolveAutoFeatureBranchName(
      ["main", "feature/fix-toast-copy", "feature/fix-toast-copy-2"],
      "fix toast copy",
    );
    assert.equal(ref, "feature/fix-toast-copy-3");
  });
});

describe("resolveChangesTotals", () => {
  it("omits the file breakdown when workingTree.files are omitted and no branch preview is cached", () => {
    assert.deepEqual(
      resolveChangesTotals(
        status({
          workingTree: {
            files: [],
            filesOmitted: true,
            fileCount: 3,
            insertions: 7,
            deletions: 2,
          },
        }),
      ),
      { insertions: 7, deletions: 2, baseRef: null, breakdown: null },
    );
  });
});

describe("gitButlerChangesRevision", () => {
  it("changes when lines move between files without changing the workspace totals", () => {
    const withCounts = (a: number, b: number) =>
      status({
        workingTree: {
          files: [
            { path: "a.ts", insertions: a, deletions: 0 },
            { path: "b.ts", insertions: b, deletions: 0 },
          ],
          insertions: a + b,
          deletions: 0,
        },
      });
    assert.notEqual(
      gitButlerChangesRevision(withCounts(3, 7), null),
      gitButlerChangesRevision(withCounts(4, 6), null),
    );
  });

  it("changes when a run ends, since a moved commit leaves status identical", () => {
    const run = (runStatus: string) => ({ runId: "run-1", status: runStatus });
    assert.notEqual(
      gitButlerChangesRevision(status(), run("running")),
      gitButlerChangesRevision(status(), run("completed")),
    );
  });
});

describe("resolveChangesSummary", () => {
  const workspaceStatus = (unassignedChangeCount = 0) =>
    status({
      refName: "gitbutler/workspace",
      branchChanges: { baseRef: "main", insertions: 90, deletions: 40 },
      workspace: {
        _tag: "gitbutler",
        targetRefs: ["origin/main"],
        stacks: [{ branches: ["feature/api"], assignedChangeCount: 0 }],
        unassignedChangeCount,
      },
    });
  const noPreview = { data: null, error: null };
  const previewOf = (files: ReadonlyArray<{ additions: number; deletions: number }>) => ({
    error: null,
    data: {
      sources: [{ files: files.map((file) => ({ path: "a", previousPath: null, ...file })) }],
    } as unknown as ReviewDiffPreviewResult,
  });

  it("totals only the linked branch and names unassigned changes it leaves out", () => {
    const summary = resolveChangesSummary({
      status: workspaceStatus(2),
      linkedBranch: "feature/api",
      branchPreview: previewOf([
        { additions: 5, deletions: 1 },
        { additions: 2, deletions: 0 },
      ]),
    });
    assert.deepInclude(summary.totals, { insertions: 7, deletions: 1 });
    assert.equal(summary.label, "Changes");
    assert.include(summary.title, "2 unassigned changes are not included");
  });

  it("reports a clean branch as zero, not the workspace totals", () => {
    const summary = resolveChangesSummary({
      status: workspaceStatus(),
      linkedBranch: "feature/api",
      branchPreview: previewOf([]),
    });
    assert.deepInclude(summary.totals, { insertions: 0, deletions: 0 });
  });

  it("shows no totals while loading or after a failed read", () => {
    const base = { status: workspaceStatus(), linkedBranch: "feature/api" };
    const loading = resolveChangesSummary({ ...base, branchPreview: noPreview });
    assert.isNull(loading.totals);
    assert.equal(loading.placeholder, "…");
    const failed = resolveChangesSummary({
      ...base,
      branchPreview: { ...previewOf([{ additions: 1, deletions: 1 }]), error: "but failed" },
    });
    assert.isNull(failed.totals);
    assert.equal(failed.placeholder, "Unavailable");
    assert.include(failed.title, "but failed");
  });

  it("labels combined totals as the workspace without an applied linked branch", () => {
    for (const linkedBranch of [null, "feature/gone"]) {
      const summary = resolveChangesSummary({
        status: workspaceStatus(),
        linkedBranch,
        branchPreview: noPreview,
      });
      assert.equal(summary.label, "Workspace changes");
      assert.deepInclude(summary.totals, { insertions: 90, deletions: 40, baseRef: "main" });
    }
  });

  it("leaves an ordinary branch unchanged", () => {
    const summary = resolveChangesSummary({
      status: status({ branchChanges: { baseRef: "main", insertions: 3, deletions: 2 } }),
      linkedBranch: "feature/api",
      branchPreview: noPreview,
    });
    assert.deepInclude(summary, { label: "Changes", placeholder: null, title: undefined });
    assert.deepInclude(summary.totals, { insertions: 3, deletions: 2, baseRef: "main" });
  });
});
