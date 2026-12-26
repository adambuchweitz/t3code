import { uuidv4 } from "../../lib/uuid";
import * as Dialog from "../../components/ui/Dialog";
import { useNavigation } from "@react-navigation/native";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { vcsActionLabelText } from "@t3tools/client-runtime/state/vcs";
import { useGT, useMessages } from "gt-react-native";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AuthFilesystemReadScope, AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { useEnvironmentQuery } from "../../state/query";
import { useGitButlerActionStatus } from "../../state/use-gitbutler-action-status";
import { confirmGitButlerPublish } from "../../state/confirm-gitbutler-force-push";
import {
  gitButlerForcePushRetryAction,
  gitButlerPublishConfirmation,
} from "@t3tools/client-runtime/state/vcs";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsActionManager, vcsEnvironment } from "../../state/vcs";
import { useVcsActionState } from "../../state/use-vcs-action-state";
import { ThreadHeader } from "./ThreadHeader";

export function DraftThreadHeader(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject;
  readonly cwd: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const environmentId = props.thread.environmentId;
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canWriteGit = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const status = useEnvironmentQuery(
    props.cwd ? vcsEnvironment.status({ environmentId, input: { cwd: props.cwd } }) : null,
  );
  const gitActionStatus = useGitButlerActionStatus({
    environmentId,
    cwd: props.cwd,
    status: status.data,
    linkedBranch: props.thread.gitbutlerBranch,
  });
  const target = { environmentId, cwd: props.cwd };
  const progress = useVcsActionState(target);
  const runAction = useAtomCommand(vcsActionManager.runStackedAction(target), {
    reportFailure: false,
  });
  const pull = useAtomCommand(vcsEnvironment.pull, { reportFailure: false });
  const resolveGitButlerHolds = useAtomCommand(vcsEnvironment.gitButlerResolveHolds, {
    reportFailure: false,
  });
  const openFiles = () => {
    if (!props.cwd || !canReadFiles) return;
    navigation.navigate("NewTaskFiles", {
      environmentId,
      cwd: props.cwd,
      projectName: props.project.title,
    });
  };
  const requiresThread = () =>
    Dialog.alert(gt`Available after the first message`, gt`This action needs a saved thread.`);
  return (
    <ThreadHeader
      draft
      title={gt`New thread`}
      subtitle=""
      hasThreadCwd={props.cwd !== null}
      cwd={props.cwd}
      inspectorMode={null}
      onOpenFilesInspector={openFiles}
      gitControls={{
        environmentId,
        threadId: props.thread.id,
        hasThread: false,
        tracksRepositories: (props.project.trackedFolders?.length ?? 0) > 0,
        currentBranch: props.thread.branch,
        gitbutlerBranch: props.thread.gitbutlerBranch ?? null,
        gitStatus: gitActionStatus,
        gitOperationLabel: vcsActionLabelText(progress, messages),
        canOpenTerminal: false,
        canOperateTerminal: false,
        canOpenFiles: canReadFiles && props.cwd !== null,
        projectScripts: [],
        terminalSessions: [],
        onOpenFilesInspector: openFiles,
        onOpenGitInspector: requiresThread,
        onOpenTerminal: requiresThread,
        onOpenNewTerminal: requiresThread,
        onRunProjectScript: async () => {
          requiresThread();
        },
        onPull: async () => {
          if (!canWriteGit || !props.cwd) return;
          const result = await pull({ environmentId, input: { cwd: props.cwd } });
          if (AsyncResult.isFailure(result))
            Dialog.alert(gt`Could not pull`, atomCommandFailureMessage(result, messages));
        },
        onRunAction: async (input) => {
          if (!canWriteGit || !props.cwd) return null;
          let result = await runAction({
            ...input,
            projectId: props.project.id,
            actionId: uuidv4(),
          });
          while (AsyncResult.isFailure(result)) {
            const error = Cause.squash(result.cause);
            const confirmation = gitButlerPublishConfirmation(error, messages);
            if (confirmation === null) {
              Dialog.alert(gt`Git action failed`, atomCommandFailureMessage(result, messages));
              return null;
            }
            const decision = await confirmGitButlerPublish(confirmation);
            if (decision === "cancel") return null;
            if (decision === "end_holds") {
              const ended = await resolveGitButlerHolds({
                environmentId,
                input: { cwd: props.cwd, resolutions: [...confirmation.resolutions] },
              });
              if (AsyncResult.isFailure(ended)) {
                Dialog.alert(gt`Git action failed`, atomCommandFailureMessage(ended, messages));
              }
              return null;
            }
            result = await runAction({
              action: gitButlerForcePushRetryAction(input.action),
              gitbutlerBranch: confirmation.branch,
              ...confirmation.approval,
              projectId: props.project.id,
              actionId: uuidv4(),
            });
          }
          return result.value;
        },
      }}
    />
  );
}
