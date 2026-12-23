import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PenArtboardsRequest, PenArtboardsResult } from "@t3tools/contracts/mcpApps";
import { useGT } from "gt-react";
import { RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";

import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { mcpAppEnvironment } from "~/state/mcpApps";
import { useAtomCommand } from "~/state/use-atom-command";

export default function PenArtboardPanel({
  threadRef: { environmentId, threadId },
}: {
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const request = useAtomCommand(mcpAppEnvironment.penArtboards, { reportFailure: false });
  const canRefresh = useAtomValue(mcpAppEnvironment.penArtboards.permissionAtom(environmentId));
  const [pending, startTransition] = useTransition();
  const [document, setDocument] = useState<PenArtboardsResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = document?.artboards.find((artboard) => artboard.id === selectedId);

  async function fetchArtboards(input: PenArtboardsRequest) {
    const result = await request({ environmentId, input });
    if (result._tag === "Success") return result.value;
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? cause.message : gt`Couldn't load Pen artboards.`);
    return null;
  }

  async function capture(uri: string, artboardId: string) {
    setSelectedId(artboardId);
    const result = await fetchArtboards({ kind: "capture", threadId, uri, artboardId });
    if (result?.kind === "image") setImage(`data:${result.mimeType};base64,${result.data}`);
  }

  function refresh() {
    setError(null);
    startTransition(async () => {
      const result = await fetchArtboards({ kind: "list", threadId });
      if (result?.kind !== "artboards") {
        setDocument(null);
        setSelectedId(null);
        setImage(null);
        return;
      }
      const previousId = document?.uri === result.uri ? selected?.id : undefined;
      const artboard =
        result.artboards.find((candidate) => candidate.id === previousId) ?? result.artboards[0];
      setDocument(result);
      setImage(null);
      if (artboard) await capture(result.uri, artboard.id);
      else setSelectedId(null);
    });
  }

  return (
    <section aria-label={gt`Pen artboards`} className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        {document ? (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {document.uri.split("/").at(-1)}
          </span>
        ) : (
          <span className="flex-1 text-xs text-muted-foreground">{gt`Open Pen canvas`}</span>
        )}
        <Button variant="outline" size="sm" onClick={refresh} disabled={pending || !canRefresh}>
          <RefreshCw />
          {gt`Refresh`}
        </Button>
      </div>
      {document && document.artboards.length > 0 ? (
        <div className="px-3 pt-3">
          <Select
            items={document.artboards.map(({ id, name }) => ({ value: id, label: name }))}
            value={selectedId}
            disabled={pending || !canRefresh}
            onValueChange={(boardId) => {
              if (boardId === null || boardId === selectedId) return;
              setError(null);
              setImage(null);
              startTransition(() => capture(document.uri, boardId));
            }}
          >
            <SelectTrigger aria-label={gt`Artboard`} size="sm">
              <SelectValue placeholder={gt`Choose an artboard`} />
            </SelectTrigger>
            <SelectPopup>
              {document.artboards.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      ) : null}
      <div aria-busy={pending} className="min-h-0 flex-1 overflow-auto p-3 scrollbar-gutter-both">
        {!canRefresh ? (
          <p className="text-sm text-muted-foreground">
            {gt`You don't have permission to use Pen in this environment.`}
          </p>
        ) : pending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {gt`Loading Pen artboard…`}
          </p>
        ) : error ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {error}
          </p>
        ) : image && selected ? (
          <img className="mx-auto block h-auto max-w-full" src={image} alt={selected.name} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {document
              ? gt`No artboards found in this document.`
              : gt`Open a document in Pen, then choose Refresh.`}
          </p>
        )}
      </div>
    </section>
  );
}
