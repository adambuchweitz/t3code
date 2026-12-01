import { describe, expect, it } from "vite-plus/test";
import { parsePenDocument, renderPenArtboard } from "./penPreview.ts";

describe("saved Pen previews", () => {
  it.each([
    { version: "2.25", page: false, labels: ["Light", "Dark"] },
    { version: "2.26", page: true, labels: ["Screens / Light", "Screens / Dark"] },
  ])("lists saved artboards in version $version", ({ page, version, labels }) => {
    const layers = [
      { type: "frame", id: "light", name: "Light" },
      { type: "frame", id: "component", reusable: true },
      { type: "rectangle", id: "rectangle" },
      { type: "frame", id: "hidden", enabled: false },
      { type: "frame", id: "dark", name: "Dark" },
    ];
    const children = page
      ? [{ type: "page", id: "screens", name: "Screens", children: layers }]
      : layers;
    const document = parsePenDocument(`{ // pen.dev accepts comments
      "version": ${JSON.stringify(version)},
      "children": ${JSON.stringify(children)},
    }`);
    expect(document?.artboards.map(({ label }) => label)).toEqual(labels);
  });

  it("resolves default and explicit variants, nested overrides, and themed colors", () => {
    const document = parsePenDocument(
      JSON.stringify({
        version: "2.25",
        themes: { mode: ["light", "dark"] },
        variables: {
          ink: {
            type: "color",
            value: [{ value: "#111" }, { value: "#EFE", theme: { mode: "dark" } }],
          },
        },
        children: [
          {
            id: "variants",
            type: "variants",
            reusable: { size: ["large", "small"] },
            children: [
              {
                id: "small",
                type: "frame",
                reusable: { size: "small" },
                children: [{ id: "small-label", type: "text", content: "Small" }],
              },
              {
                id: "large",
                type: "frame",
                reusable: { size: "large" },
                children: [
                  {
                    id: "nested-frame",
                    type: "frame",
                    children: [{ id: "label", type: "text", content: "Large", fill: "$ink" }],
                  },
                ],
              },
            ],
          },
          {
            id: "template",
            type: "frame",
            reusable: true,
            children: [{ id: "nested-instance", type: "ref", ref: "variants" }],
          },
          {
            id: "artboard",
            type: "frame",
            theme: { mode: "dark" },
            children: [
              {
                id: "instance",
                type: "ref",
                ref: "template",
                descendants: {
                  "nested-instance/label": { content: "Nested override" },
                },
              },
              { id: "another", type: "ref", ref: "variants", variant: { size: "small" } },
            ],
          },
        ],
      }),
    );
    const artboard = document?.artboards[0];
    if (!document || !artboard) throw new Error("Expected an artboard");
    const preview = renderPenArtboard(document, artboard);
    expect(preview.partial).toBe(false);
    expect(preview.html).toContain("color:#EFE");
    expect(preview.html).toContain(">Nested override<");
    expect(preview.html).toContain(">Small<");
    expect(preview.html).not.toContain(">Large<");
  });

  it("escapes text and keeps unsupported layers and cyclic references out of the preview", () => {
    const document = parsePenDocument(
      JSON.stringify({
        version: "2.26",
        children: [
          {
            id: "page",
            type: "page",
            children: [
              { id: "cycle", type: "ref", ref: "cycle", reusable: true },
              {
                id: "board",
                type: "frame",
                children: [
                  { id: "label", type: "text", content: "<b>Text & symbols</b>" },
                  { id: "browser", type: "browser", url: "https://example.com" },
                  { id: "instance", type: "ref", ref: "cycle" },
                ],
              },
            ],
          },
        ],
      }),
    );
    const artboard = document?.artboards[0];
    if (!document || !artboard) throw new Error("Expected an artboard");
    const preview = renderPenArtboard(document, artboard);
    expect(preview.partial).toBe(true);
    expect(preview.html).toContain("&lt;b&gt;Text &amp; symbols&lt;/b&gt;");
    expect(preview.html).not.toContain("example.com");
    expect(parsePenDocument('{"version":"2.26",')).toBeNull();
  });
});
