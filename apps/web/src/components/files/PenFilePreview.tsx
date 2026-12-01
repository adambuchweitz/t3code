import { parsePenDocument, renderPenArtboard } from "@t3tools/shared/penPreview";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

export default function PenFilePreview({ contents }: { readonly contents: string | null }) {
  const gt = useGT();
  const document = contents === null ? null : parsePenDocument(contents);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const artboard =
    document?.artboards.find(({ id }) => id === selectedId) ?? document?.artboards[0];
  const preview = document && artboard ? renderPenArtboard(document, artboard) : null;

  if (!preview || !artboard || !document) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-center text-sm text-muted-foreground">
        {contents === null
          ? gt("This file is too large to preview. Open Source to read it.")
          : document
            ? gt("This Pen file has no artboards.")
            : gt("The Pen file format is invalid or unsupported.")}
      </div>
    );
  }

  return (
    <section aria-label={gt("Pen file preview")} className="flex min-h-0 flex-1 flex-col">
      {document.artboards.length > 1 ? (
        <div className="border-b px-3 py-2">
          <Select
            value={artboard.id}
            onValueChange={setSelectedId}
            items={document.artboards.map(({ id, label }) => ({ value: id, label }))}
          >
            <SelectTrigger aria-label={gt("Artboard")} size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {document.artboards.map(({ id, label }) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      ) : null}
      {preview.partial ? (
        <p className="border-b px-3 py-2 text-xs text-muted-foreground">
          {gt("Some layers could not be rendered.")}
        </p>
      ) : null}
      <iframe
        title={artboard.label}
        className="min-h-0 w-full flex-1"
        sandbox=""
        srcDoc={preview.html}
      />
    </section>
  );
}
