import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  GitCommandError,
  VcsProcessExitError,
  type VcsStatusLocalResult,
} from "@t3tools/contracts";
import { ChildProcessSpawner } from "effect/process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as GitButlerWorkspace from "../vcs/GitButlerWorkspace.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";

const layerGitWorkflow = (platformLayer: Layer.Layer<never> = Layer.empty) =>
  GitWorkflowService.layerGitOnly.pipe(
    Layer.provide(VcsDriverRegistry.layer),
    Layer.provideMerge(GitVcsDriver.layer),
    Layer.provideMerge(VcsProcess.layer),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-git-workflow-" }).pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    Layer.provideMerge(platformLayer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("GitWorkflowService", (it) => {
  it.effect(
    "routes manual and automatic workspace pulls through GitButler without requiring a git upstream",
    () => {
      const calls: Array<readonly string[]> = [];
      let invalidations = 0;
      const process = VcsProcess.VcsProcess.of({
        run: (request) =>
          Effect.sync(() => {
            calls.push(request.args);
            return {
              exitCode: ChildProcessSpawner.ExitCode(0),
              stderr: "",
              stdoutTruncated: false,
              stderrTruncated: false,
              stdout: JSON.stringify(
                request.args[0] === "status"
                  ? { uncommittedChanges: [], stacks: [] }
                  : request.args.includes("--check")
                    ? {
                        upToDate: false,
                        hasWorktreeConflicts: false,
                        branchStatuses: [{ status: "updatable" }],
                      }
                    : { status: "completed", conflicts: [], summary: { branchesConflicted: 0 } },
              ),
            };
          }),
      });
      const layerTest = GitWorkflowService.layer.pipe(
        Layer.provide(
          GitButlerWorkspace.layer.pipe(
            Layer.provide(Layer.succeed(VcsProcess.VcsProcess, process)),
          ),
        ),
        Layer.provide(
          Layer.mock(GitVcsDriver.GitVcsDriver)({
            statusDetailsRemote: () =>
              Effect.succeed({
                isRepo: true,
                hasPrimaryRemote: true,
                defaultBranch: "main",
                isDefaultBranch: false,
                branch: "gitbutler/workspace",
                upstreamRef: null,
                hasUpstream: false,
                aheadCount: 0,
                behindCount: 0,
                aheadOfDefaultCount: 0,
              }),
            statusDetails: () =>
              Effect.succeed({
                isRepo: true,
                branch: "gitbutler/workspace",
                isDefaultBranch: false,
                hasOriginRemote: true,
                hasWorkingTreeChanges: false,
                workingTree: { files: [], insertions: 0, deletions: 0 },
                hasUpstream: false,
                upstreamRef: null,
                aheadCount: 0,
                behindCount: 0,
                aheadOfDefaultCount: 0,
              }),
            pullCurrentBranch: () => Effect.die("git pull must never run in the workspace"),
          }),
        ),
        Layer.provide(
          Layer.mock(GitManager.GitManager)({
            invalidateStatus: () =>
              Effect.sync(() => {
                invalidations += 1;
              }),
          }),
        ),
        Layer.provide(
          Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
            resolve: () =>
              Effect.succeed({
                kind: "git",
                repository: { rootPath: "/repo" },
              } as VcsDriverRegistry.VcsDriverHandle),
          }),
        ),
      );
      return Effect.gen(function* () {
        const workflow = yield* GitWorkflowService.GitWorkflowService;
        assert.strictEqual((yield* workflow.pullCurrentBranch("/repo")).status, "pulled");
        const result = yield* workflow.autoPullCurrentBranch("/repo");
        assert.strictEqual(typeof result === "string" ? result : result?.status, "pulled");
        assert.deepStrictEqual(
          calls.filter((args) => args[0] === "pull"),
          [
            ["pull", "--json"],
            ["pull", "--check", "--json"],
            ["pull", "--json"],
          ],
        );
        assert.strictEqual(invalidations, 2);
      }).pipe(Effect.provide(layerTest));
    },
  );
  it.effect("names the applied GitButler branches on a GitButler workspace checkout", () => {
    const localStatusFor = (refName: string): VcsStatusLocalResult => ({
      isRepo: true,
      hasPrimaryRemote: true,
      isDefaultRef: false,
      refName,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
    });
    const butCalls: Array<string> = [];
    const butStdout = new Map<string, string>();
    const butProcess = VcsProcess.VcsProcess.of({
      run: (request) =>
        Effect.suspend(() => {
          if (request.command === "but" && request.args[0] !== "config") butCalls.push(request.cwd);
          const stdout =
            request.command === "git"
              ? request.args.at(-1) === "refs/t3/gitbutler-holds/"
                ? ""
                : "main\u0000origin/main\n"
              : request.args[0] === "config"
                ? JSON.stringify({ branch: "origin/main" })
                : butStdout.get(request.cwd);
          return stdout === undefined
            ? Effect.fail(
                new VcsProcessExitError({
                  operation: request.operation,
                  command: request.command,
                  cwd: request.cwd,
                  exitCode: 1,
                  detail: "Process exited with a non-zero status.",
                }),
              )
            : Effect.succeed({
                exitCode: ChildProcessSpawner.ExitCode(0),
                stdout,
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
              });
        }),
    });
    butStdout.set(
      "/butler",
      JSON.stringify({
        uncommittedChanges: [{}],
        stacks: [
          { assignedChanges: [{}, {}], branches: [{ name: "feature/api" }] },
          { assignedChanges: [], branches: [{ name: "ui/base" }, { name: "ui/top" }] },
        ],
      }),
    );
    const refByCwd: Record<string, string> = {
      "/butler": "gitbutler/workspace",
      "/broken-butler": "gitbutler/workspace",
      "/plain": "main",
    };

    const layerTest = GitWorkflowService.layer.pipe(
      Layer.provide(
        GitButlerWorkspace.layer.pipe(
          Layer.provide(Layer.succeed(VcsProcess.VcsProcess, butProcess)),
        ),
      ),
      Layer.provide(
        Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({
          detect: () => Effect.succeed({ kind: "git" } as VcsDriverRegistry.VcsDriverHandle),
        }),
      ),
      Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
      Layer.provide(
        Layer.mock(GitManager.GitManager)({
          localStatus: (input) => Effect.succeed(localStatusFor(refByCwd[input.cwd] ?? "main")),
          invalidateLocalStatus: () => Effect.void,
          invalidateStatus: () => Effect.void,
        }),
      ),
    );

    return Effect.gen(function* () {
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const refOnly = yield* workflow.localStatus({ cwd: "/butler" }, { includeWorkspace: false });
      assert.deepStrictEqual(refOnly, localStatusFor("gitbutler/workspace"));
      assert.deepStrictEqual(butCalls, []);
      const butler = yield* workflow.localStatus({ cwd: "/butler" });
      const broken = yield* workflow.localStatus({ cwd: "/broken-butler" });
      const plain = yield* workflow.localStatus({ cwd: "/plain" });

      assert.deepStrictEqual(butler.workspace, {
        _tag: "gitbutler",
        targetRefs: ["origin/main", "main"],
        stacks: [
          { branches: ["feature/api"], assignedChangeCount: 2 },
          { branches: ["ui/base", "ui/top"], assignedChangeCount: 0 },
        ],
        unassignedChangeCount: 1,
      });
      assert.deepStrictEqual(broken, localStatusFor("gitbutler/workspace"));
      assert.deepStrictEqual(plain, localStatusFor("main"));
      assert.deepStrictEqual(butCalls, ["/butler", "/broken-butler", "/broken-butler"]);

      // Repeated reads share one `but status`; each status invalidation forces a new one.
      yield* workflow.localStatus({ cwd: "/butler" });
      assert.deepStrictEqual(butCalls, ["/butler", "/broken-butler", "/broken-butler"]);
      yield* workflow.invalidateLocalStatus("/butler");
      yield* workflow.localStatus({ cwd: "/butler" });
      yield* workflow.invalidateStatus("/butler");
      yield* workflow.localStatus({ cwd: "/butler" });
      assert.deepStrictEqual(butCalls, [
        "/butler",
        "/broken-butler",
        "/broken-butler",
        "/butler",
        "/butler",
      ]);
    }).pipe(Effect.provide(layerTest));
  });
  it.effect("looks up a change request by the applied branch, never the workspace ref", () => {
    const lookups: Array<unknown> = [];
    let headSha: string | null = null;
    const pr = {
      number: 7,
      title: "API",
      url: "https://example.com/pr/7",
      baseRef: "main",
      headRef: "api",
      state: "open" as const,
    };
    return Effect.gen(function* () {
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const input = { cwd: "/butler", branch: "api" };
      // No head to compare, so a name match stays a candidate.
      assert.deepStrictEqual(yield* workflow.gitButlerBranchChangeRequest(input), {
        pr: { ...pr, updatedAt: null },
        association: "candidate",
      });
      assert.deepStrictEqual(lookups, [input]);

      // Positive proof confirms it; a head it cannot place, or cannot read, leaves it a candidate.
      for (const [sha, association] of [
        ["ours", "confirmed"],
        ["theirs", "candidate"],
        ["unreadable", "candidate"],
      ] as const) {
        headSha = sha;
        assert.strictEqual(
          (yield* workflow.gitButlerBranchChangeRequest(input)).association,
          association,
        );
      }
      lookups.length = 1;

      const error = yield* workflow
        .gitButlerBranchChangeRequest({ cwd: "/butler", branch: "removed" })
        .pipe(Effect.flip);
      assert.include(error.message, "no longer applied");
      assert.deepStrictEqual(lookups, [input]);
    }).pipe(
      Effect.provide(
        GitWorkflowService.layer.pipe(
          Layer.provide(
            Layer.mock(GitButlerWorkspace.GitButlerWorkspace)({
              readStatus: () =>
                Effect.succeed({
                  _tag: "gitbutler" as const,
                  stacks: [{ branches: ["api"], assignedChangeCount: 0 }],
                  unassignedChangeCount: 0,
                }),
              branchHasRevision: ({ cwd, sha }) =>
                sha === "unreadable"
                  ? Effect.fail(
                      new GitCommandError({
                        operation: "test",
                        command: "but status",
                        cwd,
                        detail: "unreadable",
                      }),
                    )
                  : Effect.succeed(sha === "ours"),
            }),
          ),
          Layer.provide(Layer.mock(VcsDriverRegistry.VcsDriverRegistry)({})),
          Layer.provide(
            Layer.mock(GitManager.GitManager)({
              branchPullRequest: (input) =>
                Effect.sync(() => {
                  lookups.push(input);
                  return {
                    ...pr,
                    updatedAt: null,
                    closedAt: null,
                    mergedAt: null,
                    headSha,
                    repositoryKey: "example/repo",
                  };
                }),
            }),
          ),
          Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
  });
  it.effect("finds a name among the refs of every namespace", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-ref-named-" });
      const workflow = yield* GitWorkflowService.GitWorkflowService;
      const driver = yield* GitVcsDriver.GitVcsDriver;
      for (const args of [
        ["init", "-b", "main"],
        ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"],
        ["update-ref", "refs/remotes/upstream/feature/topic", "HEAD"],
        ["symbolic-ref", "refs/remotes/origin/alias", "refs/heads/main"],
        ["update-ref", "refs/mirror/origin/mirrored", "HEAD"],
      ]) {
        yield* driver.execute({ operation: "test.setupRepo", cwd, args });
      }
      const found = yield* Effect.forEach(
        ["main", "feature/topic", "alias", "mirrored", "topic", "t3/renamed", "feature/*"],
        (refName) => workflow.hasRefNamed({ cwd, refName }),
      );
      assert.deepEqual(found, [true, true, true, true, false, false, false]);
    }).pipe(Effect.scoped, Effect.provide(layerGitWorkflow())),
  );

  // Status polls on a WSL drive mount relax the stat check while the index refresh runs.
  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "shows a WSL drive checkout's hidden edit once a slow refresh finishes, and never pulls over it",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const remote = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-wsl-remote-" });
        const mountPoint = yield* fileSystem.realPath(
          yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-wsl-drive-" }),
        );
        // The first refresh is held until released; any later one counts as slow and never ends.
        const refreshHeld = yield* Deferred.make<void>();
        const releaseRefresh = yield* Deferred.make<void>();
        const laterRefreshStarted = yield* Deferred.make<void>();
        const testDone = yield* Deferred.make<void>();
        let refreshes = 0;
        let released = false;
        const holdRefreshes = Layer.effect(
          ChildProcessSpawner.ChildProcessSpawner,
          Effect.map(ChildProcessSpawner.ChildProcessSpawner, (delegate) =>
            ChildProcessSpawner.make((command) =>
              Effect.map(delegate.spawn(command), (handle) => {
                if (!ChildProcess.isStandardCommand(command) || !command.args.includes("--refresh"))
                  return handle;
                const hold =
                  ++refreshes === 1
                    ? Deferred.succeed(refreshHeld, undefined).pipe(
                        Effect.andThen(Deferred.await(releaseRefresh)),
                      )
                    : released
                      ? Deferred.succeed(laterRefreshStarted, undefined).pipe(
                          Effect.andThen(Deferred.await(testDone)),
                        )
                      : Effect.void;
                return ChildProcessSpawner.makeHandle({
                  ...handle,
                  exitCode: hold.pipe(Effect.andThen(handle.exitCode)),
                });
              }),
            ),
          ),
        );
        const onWslDrive = Layer.mergeAll(
          holdRefreshes,
          Layer.succeed(HostProcess.Platform, "linux"),
          Layer.effect(
            FileSystem.FileSystem,
            Effect.map(FileSystem.FileSystem, (delegate) => ({
              ...delegate,
              readFileString: (path: string, encoding?: string) =>
                path === "/proc/self/mountinfo"
                  ? Effect.succeed(
                      [
                        "1 0 8:32 / / rw,relatime - ext4 /dev/sdc rw",
                        `2 1 0:52 / ${mountPoint} rw - 9p C:\\134 rw,aname=drvfs;path=C:\\`,
                      ].join("\n"),
                    )
                  : delegate.readFileString(path, encoding),
            })),
          ),
        ).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

        yield* Effect.gen(function* () {
          const driver = yield* GitVcsDriver.GitVcsDriver;
          const workflow = yield* GitWorkflowService.GitWorkflowService;
          const path = yield* Path.Path;
          const git = (cwd: string, args: ReadonlyArray<string>) =>
            driver
              .execute({
                operation: "test.setupRepo",
                cwd,
                args: ["-c", "user.email=t@t", "-c", "user.name=t", ...args],
              })
              .pipe(Effect.map((result) => result.stdout.trim()));
          const cwd = path.join(mountPoint, "repo");
          const assetPath = path.join(cwd, "asset.txt");
          yield* git(remote, ["init", "--bare", "-b", "main"]);
          yield* git(mountPoint, ["init", "-b", "main", "repo"]);
          // The host's own Git config may already relax the stat check; pin Git's default.
          yield* git(cwd, ["config", "core.checkStat", "default"]);
          yield* git(cwd, ["config", "core.trustctime", "true"]);
          yield* fileSystem.writeFileString(assetPath, "original\n");
          // An mtime older than the index keeps Git's racy-entry check from reading the file anyway.
          yield* fileSystem.utimes(assetPath, 1, 1);
          yield* git(cwd, ["add", "."]);
          yield* git(cwd, ["commit", "-m", "asset"]);
          yield* git(cwd, ["remote", "add", "origin", remote]);
          yield* git(cwd, ["commit", "--allow-empty", "-m", "upstream"]);
          yield* git(cwd, ["push", "-u", "origin", "main"]);
          yield* git(cwd, ["reset", "--keep", "HEAD~1"]);
          const head = yield* git(cwd, ["rev-parse", "HEAD"]);
          // Same size and mtime, new inode and contents.
          yield* fileSystem.writeFileString(`${assetPath}.copy`, "modified\n");
          yield* fileSystem.utimes(`${assetPath}.copy`, 1, 1);
          yield* fileSystem.rename(`${assetPath}.copy`, assetPath);

          const poll = yield* driver
            .statusDetailsLocal(cwd, { includeNumstat: false })
            .pipe(Effect.forkChild);
          yield* Deferred.await(refreshHeld);
          yield* TestClock.adjust("3 seconds");
          assert.isFalse((yield* Fiber.join(poll)).hasWorkingTreeChanges);

          assert.equal(yield* workflow.autoPullDefaultBranch(cwd, "main"), "working-tree-changes");
          assert.equal(yield* git(cwd, ["rev-parse", "HEAD"]), head);

          // The refresh leaves the dirty entry stale, so the index stays byte for byte the same.
          released = true;
          yield* Deferred.succeed(releaseRefresh, undefined);
          for (const _ of [1, 2]) {
            const status = yield* Effect.raceFirst(
              driver.statusDetailsLocal(cwd),
              Deferred.await(laterRefreshStarted).pipe(
                Effect.andThen(Effect.die("a poll waited on another timed index refresh")),
              ),
            );
            assert.deepStrictEqual(status.workingTree.files, [
              { path: "asset.txt", insertions: 1, deletions: 1 },
            ]);
          }
        }).pipe(
          Effect.ensuring(
            Deferred.succeed(releaseRefresh, undefined).pipe(
              Effect.andThen(Deferred.succeed(testDone, undefined)),
            ),
          ),
          Effect.provide(layerGitWorkflow(onWslDrive)),
        );
      }).pipe(Effect.scoped),
  );
});
