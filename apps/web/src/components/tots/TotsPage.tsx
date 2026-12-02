import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { PencilIcon, PlusIcon } from "lucide-react";

import { isElectron } from "~/env";
import { useTotEntries, type TotEntry } from "~/state/tots";
import { buildThreadRouteParams } from "~/threadRoutes";
import { cn } from "~/lib/utils";

import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { TOT_CHARACTERS } from "@t3tools/client-runtime/tots/character";
import { totLocationLabel } from "@t3tools/client-runtime/tots/entries";
import { TotCharacter } from "./TotCharacter";
import { TotNeedsYouQueue } from "./TotNeedsYouQueue";
import { openTotDialog } from "./totDialogState";
import {
  TOT_STATE_LABEL,
  TOT_STATE_ORDER,
  TOT_STATE_POSE,
  totStateLabel,
  type TotState,
} from "@t3tools/client-runtime/tots/logic";

const STATE_TEXT_CLASS: Record<TotState, string> = {
  needs: "text-warning-foreground",
  working: "text-info",
  idle: "text-muted-foreground",
  offline: "text-muted-foreground",
};

function TotTile({ entry }: { readonly entry: TotEntry }) {
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  const { tot, thread, state } = entry;
  const showsProject = tot.nameEnabled && entry.projectName !== null;
  const stateLabel = totStateLabel(state, tot.voice, m);
  return (
    <li className="group relative">
      <button
        type="button"
        data-testid="tot-tile"
        aria-label={gt`Open ${{ name: entry.displayName }}, ${{ state: stateLabel }}`}
        className="flex w-full min-w-0 items-center gap-3 rounded-lg border bg-card p-3 pr-10 text-left hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(entry.threadRef),
          })
        }
      >
        <TotCharacter
          character={tot.character}
          pose={TOT_STATE_POSE[state]}
          size={64}
          className="motion-safe:transition-transform motion-safe:group-hover:-translate-y-1"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold text-foreground">
            {entry.displayName}
          </span>
          <span className={cn("truncate text-xs font-medium", STATE_TEXT_CLASS[state])}>
            {stateLabel}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {totLocationLabel(showsProject ? entry.projectName : null, entry.machineLabel, m)}
          </span>
          {thread ? (
            <span className="truncate text-xs text-muted-foreground">
              {thread.archivedAt ? gt`Archived: ${{ title: thread.title }}` : thread.title}
            </span>
          ) : null}
          {tot.wakesHeld > 0 ? (
            <span className="truncate text-xs text-warning-foreground">
              {gt`${plural({ count: tot.wakesHeld }, { one: part`${{ count: tot.wakesHeld }} wake waiting`, other: part`${{ count: tot.wakesHeld }} wakes waiting` })}`}
            </span>
          ) : null}
        </span>
      </button>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Edit ${{ name: entry.displayName }}`}
              className="absolute top-2 right-2"
              onClick={() => openTotDialog({ kind: "thread", threadRef: entry.threadRef })}
            />
          }
        >
          <PencilIcon />
        </TooltipTrigger>
        <TooltipPopup side="top">
          <T context="verb, edit the Tot">Edit</T>
        </TooltipPopup>
      </Tooltip>
    </li>
  );
}

export function TotsPage() {
  const entries = useTotEntries();
  const m = useMessages();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="relative bg-background">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Tots</T>
        </h1>
        <Button
          size="xs"
          variant="outline"
          className="[-webkit-app-region:no-drag]"
          onClick={() => openTotDialog({ kind: "pick-thread" })}
        >
          <PlusIcon />
          <T>Add a Tot</T>
        </Button>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {entries.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader className="max-w-md">
              <div aria-hidden className="mb-4 flex flex-wrap justify-center gap-1">
                {TOT_CHARACTERS.map((character) => (
                  <TotCharacter
                    key={character.id}
                    character={character.id}
                    pose="awake"
                    size={48}
                  />
                ))}
              </div>
              <EmptyTitle>
                <T>No Tots yet</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Give a long-running thread a name, a face and a charter. Its history and
                  automations carry on, and you can turn it back at any time.
                </T>
              </EmptyDescription>
              <div className="mt-5 flex justify-center">
                <Button size="sm" onClick={() => openTotDialog({ kind: "pick-thread" })}>
                  <PlusIcon />
                  <T>Add your first Tot</T>
                </Button>
              </div>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
            <TotNeedsYouQueue entries={entries} />
            {TOT_STATE_ORDER.map((state) => {
              const group = entries.filter((entry) => entry.state === state);
              if (group.length === 0) return null;
              return (
                <section key={state} aria-label={m(TOT_STATE_LABEL[state])}>
                  <h2 className="mb-2 text-xs font-medium text-muted-foreground">
                    {m(TOT_STATE_LABEL[state])}
                  </h2>
                  <ul className="grid list-none grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-2">
                    {group.map((entry) => (
                      <TotTile key={entry.tot.id} entry={entry} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
