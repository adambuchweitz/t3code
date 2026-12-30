import * as Exit from "effect/Exit";

import { decodeLenientUnknown } from "./schemaJson.ts";

type Fields = Readonly<Record<string, unknown>>;
type Axis = "width" | "height";
type Flow = "horizontal" | "vertical" | "none";

interface Artboard {
  readonly id: string;
  readonly label: string;
  readonly layer: Fields;
}

interface PenDocument {
  readonly artboards: readonly Artboard[];
  readonly components: ReadonlyMap<string, Fields>;
  readonly variables: Fields;
  readonly theme: Fields;
}

const NODE_LIMIT = 20_000;
const DEPTH_LIMIT = 64;
const CONTENT_LIMIT = 2_000_000;
const EMPTY = {};

function fields(value: unknown): Fields | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

function children(layer: Fields): Fields[] {
  return Array.isArray(layer.children)
    ? layer.children.map((value: unknown) => fields(value)).filter((value) => value !== undefined)
    : [];
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function parsePenDocument(source: string): PenDocument | null {
  let file: Fields | undefined;
  try {
    const decoded = decodeLenientUnknown(source);
    file = Exit.isSuccess(decoded) ? fields(decoded.value) : undefined;
  } catch {
    return null;
  }
  if (!file || !/^2\.\d+$/.test(text(file.version))) {
    return null;
  }
  if (file.children !== undefined && !Array.isArray(file.children)) return null;
  const components = new Map<string, Fields>();
  const roots = children(file);
  const pending = [...roots];
  let count = 0;
  while (pending.length) {
    if (++count > NODE_LIMIT) return null;
    const layer = pending.pop();
    if (!layer) break;
    if (typeof layer.id === "string") components.set(layer.id, layer);
    for (const child of children(layer)) pending.push(child);
  }

  const artboards: Artboard[] = [];
  const addArtboards = (layers: Fields[], page?: string) => {
    for (const layer of layers) {
      if (
        layer.type !== "frame" ||
        typeof layer.id !== "string" ||
        layer.reusable ||
        layer.enabled === false
      )
        continue;
      const name = text(layer.name) || "Untitled artboard";
      artboards.push({ id: layer.id, label: page ? `${page} / ${name}` : name, layer });
    }
  };
  for (const root of roots) {
    if (root.type === "page") addArtboards(children(root), text(root.name));
    else addArtboards([root]);
  }
  return {
    artboards,
    components,
    variables: fields(file.variables) ?? EMPTY,
    theme: Object.fromEntries(
      Object.entries(fields(file.themes) ?? EMPTY).map(([axis, choices]) => [
        axis,
        Array.isArray(choices) ? choices[0] : undefined,
      ]),
    ),
  };
}

function number(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(-100_000, Math.min(100_000, value))
    : fallback;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function color(value: unknown): string | undefined {
  return typeof value === "string" && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)
    ? value
    : undefined;
}

const FIT_OR_FILL = /^(fit_content|fill_container)(?:\((\d+(?:\.\d+)?)\))?$/;

function sizing(value: unknown, parent: Flow, axis: Axis): string[] {
  if (typeof value === "number") return [`${axis}:${Math.max(0, number(value))}px`];
  const match = FIT_OR_FILL.exec(text(value));
  if (match?.[1] === "fill_container") {
    if (parent === "none") return [`${axis}:${Math.min(100_000, Number(match[2] ?? 0))}px`];
    const mainAxis = parent === "horizontal" ? "width" : "height";
    return axis === mainAxis ? ["flex:1 1 0"] : ["align-self:stretch"];
  }
  return match?.[2]
    ? [`min-${axis}:${Math.min(100_000, Number(match[2]))}px`, `${axis}:max-content`]
    : [`${axis}:max-content`];
}

function sides(value: unknown) {
  return (Array.isArray(value) && (value.length === 2 || value.length === 4) ? value : [value])
    .map((part: unknown) => `${Math.max(0, number(part))}px`)
    .join(" ");
}

function flow(layer: Fields): Flow {
  if (layer.layout === "none" || layer.type === "group") return "none";
  return layer.layout === "vertical" ? "vertical" : "horizontal";
}

function alignment(value: unknown) {
  return value === "center" ? "center" : value === "end" ? "flex-end" : "flex-start";
}

interface Overrides {
  readonly mapping: Fields;
  readonly path: string;
}

export function renderPenArtboard(document: PenDocument, artboard: Artboard) {
  let partial = false;
  let remaining = NODE_LIMIT;
  let remainingContent = CONTENT_LIMIT;
  const boundedContent = (raw: string) => {
    const content = raw.slice(0, remainingContent);
    remainingContent -= content.length;
    if (content.length < raw.length) partial = true;
    return content;
  };
  const resolve = (value: unknown, theme: Fields, hops = 0): unknown => {
    if (typeof value !== "string" || !value.startsWith("$")) return value;
    const variable = fields(document.variables[value.slice(1)])?.value;
    if (hops >= 16 || variable === undefined) {
      partial = true;
      return undefined;
    }
    if (!Array.isArray(variable)) return resolve(variable, theme, hops + 1);
    // Later matching definitions override earlier ones, including an unthemed fallback.
    const match = variable.findLast((entry: unknown) => {
      const choices = fields(fields(entry)?.theme) ?? EMPTY;
      return Object.entries(choices).every(([axis, choice]) => theme[axis] === choice);
    });
    return resolve(fields(match)?.value, theme, hops + 1);
  };

  function render(
    original: Fields,
    parent: Flow,
    inheritedTheme: Fields,
    overrides: readonly Overrides[],
    references: readonly string[],
    depth: number,
  ): string {
    if (depth > DEPTH_LIMIT || remaining-- <= 0) {
      partial = true;
      return "";
    }
    const paths = overrides.map(({ mapping, path }) => ({
      mapping,
      path: path ? `${path}/${text(original.id)}` : text(original.id),
    }));
    let node = original;
    for (const { mapping, path } of paths) {
      const patch = Object.hasOwn(mapping, path) ? fields(mapping[path]) : undefined;
      if (patch) node = typeof patch.type === "string" ? patch : { ...node, ...patch };
    }

    const nextRefs = [...references];
    const scopes = node.type === "ref" ? paths : [...overrides];
    while (node.type === "ref") {
      const ref = text(node.ref);
      let target = document.components.get(ref);
      if (!target || nextRefs.includes(ref) || nextRefs.length >= DEPTH_LIMIT) {
        partial = true;
        return "";
      }
      nextRefs.push(ref);
      if (target.type === "variants") {
        const defaults = Object.fromEntries(
          Object.entries(fields(target.reusable) ?? EMPTY).flatMap(([axis, choices]) =>
            Array.isArray(choices) ? [[axis, choices[0]]] : [],
          ),
        );
        const variant = { ...defaults, ...fields(node.variant) };
        target = children(target).find((entry) => {
          const choices = fields(entry.reusable);
          return (
            choices && Object.entries(choices).every(([axis, choice]) => variant[axis] === choice)
          );
        });
        if (!target) {
          partial = true;
          return "";
        }
      }
      scopes.unshift({ mapping: fields(node.descendants) ?? EMPTY, path: "" });
      const { ref: _ref, type: _type, descendants: _descendants, ...instance } = node;
      node = { ...target, x: 0, y: 0, ...instance };
    }

    const theme = { ...inheritedTheme, ...fields(node.theme) };
    const value = (key: string) => resolve(node[key], theme);
    if (value("enabled") === false) return "";
    const nodeType = text(node.type);
    const container = nodeType === "frame" || nodeType === "group" || nodeType === "variants";
    const isText = nodeType === "text" || nodeType === "note";
    if (!container && !isText && !["rectangle", "ellipse", "path", "polygon"].includes(nodeType)) {
      partial = true;
      return "";
    }

    const styles: string[] = [];
    const itemFlow = node.layoutPosition === "absolute" ? "none" : parent;
    if (depth > 0 && itemFlow === "none") {
      styles.push(`position:absolute;left:${number(value("x"))}px;top:${number(value("y"))}px`);
    } else {
      styles.push("position:relative;flex-shrink:0");
    }
    const autoText =
      isText &&
      nodeType === "text" &&
      !["fixed-width", "fixed-width-height"].includes(text(node.textGrowth));
    const width = autoText ? undefined : value("width");
    const height =
      isText && nodeType === "text" && node.textGrowth !== "fixed-width-height"
        ? undefined
        : value("height");
    styles.push(...sizing(width, itemFlow, "width"), ...sizing(height, itemFlow, "height"));
    const rotation = number(value("rotation"));
    const flipX = value("flipX") === true ? -1 : 1;
    const flipY = value("flipY") === true ? -1 : 1;
    if (rotation || flipX < 0 || flipY < 0) {
      styles.push(
        `transform:rotate(${-rotation}deg) scale(${flipX},${flipY});transform-origin:top left`,
      );
    }
    const opacity = number(value("opacity"), 1);
    if (opacity !== 1) styles.push(`opacity:${Math.max(0, Math.min(1, opacity))}`);
    if (value("clip") === true) styles.push("overflow:hidden");

    const paint = (fill: unknown) => {
      const entry = fields(fill);
      if (entry && resolve(entry.enabled, theme) === false) return undefined;
      const solid = color(resolve(entry?.color ?? fill, theme));
      if (solid) return solid;
      if (entry?.type === "gradient" && Array.isArray(entry.colors)) {
        if (entry.colors.length > 128) partial = true;
        const stops = entry.colors.slice(0, 128).flatMap((item: unknown) => {
          const stop = fields(item);
          const stopColor = color(resolve(stop?.color, theme));
          const position = number(resolve(stop?.position, theme));
          return stopColor ? [`${stopColor} ${position * 100}%`] : [];
        });
        if (stops.length > 1) {
          const suffix = stops.join(",");
          const angle = -number(resolve(entry.rotation, theme));
          return entry.gradientType === "radial"
            ? `radial-gradient(${suffix})`
            : entry.gradientType === "angular"
              ? `conic-gradient(from ${angle}deg,${suffix})`
              : `linear-gradient(${angle}deg,${suffix})`;
        }
      }
      if (fill !== undefined) partial = true;
      return undefined;
    };
    const inputFills = Array.isArray(node.fill) ? node.fill : [node.fill];
    if (inputFills.length > 16) partial = true;
    const fills = inputFills
      .slice(-16)
      .map(paint)
      .filter((fill) => fill !== undefined)
      .reverse();
    const fill = fills[0];
    const stroke = color(paint(Array.isArray(node.stroke) ? node.stroke.at(-1) : node.stroke));
    const strokeWidth = value("strokeWidth");
    if (node.effect !== undefined || node.strokeDash !== undefined) partial = true;
    const corners = value("cornerRadius");
    if (corners !== undefined)
      styles.push(
        `border-radius:${sides(Array.isArray(corners) ? corners.map((part) => resolve(part, theme)) : corners)}`,
      );
    if (nodeType === "ellipse") {
      styles.push("border-radius:50%");
      if (node.innerRadius !== undefined || node.sweepAngle !== undefined) partial = true;
    }

    let content = "";
    if (isText) {
      if (fill) styles.push(`color:${color(fill) ?? "#222"}`);
      if (nodeType === "note") styles.push(`background:${color(value("color")) ?? "#FEE484"}`);
      const size = Math.max(1, number(value("fontSize"), 16));
      const family = text(value("fontFamily"));
      if (/^[\w -]{1,96}$/.test(family)) styles.push(`font-family:'${family}',sans-serif`);
      const weight = text(value("fontWeight"));
      if (/^(normal|bold|[1-9]\d{2})$/.test(weight)) styles.push(`font-weight:${weight}`);
      styles.push(
        `font-size:${size}px;line-height:${number(value("lineHeight"), 1.2)};letter-spacing:${number(value("letterSpacing"))}px`,
      );
      if (value("fontStyle") === "italic") styles.push("font-style:italic");
      const decoration = [
        value("underline") === true ? "underline" : "",
        value("strikethrough") === true ? "line-through" : "",
      ].filter(Boolean);
      if (decoration.length) styles.push(`text-decoration:${decoration.join(" ")}`);
      const align = value("textAlign");
      if (align === "center" || align === "right" || align === "justify")
        styles.push(`text-align:${align}`);
      if (!autoText) styles.push("white-space:pre-wrap;overflow-wrap:anywhere");
      else styles.push("white-space:pre");
      const raw = value("content");
      if (typeof raw === "string") content = escapeHtml(boundedContent(raw));
      else if (raw !== undefined) partial = true;
    } else if (nodeType === "path" || nodeType === "polygon") {
      const w = Math.max(1, number(width, 24));
      const h = Math.max(1, number(height, 24));
      const box =
        Array.isArray(node.viewBox) && node.viewBox.length === 4
          ? node.viewBox.map((part: unknown) => number(part)).join(" ")
          : `0 0 ${w} ${h}`;
      const geometry = boundedContent(text(node.geometry));
      const shape =
        nodeType === "polygon"
          ? polygon(Math.max(3, Math.min(100, Math.round(number(value("polygonCount"), 3)))), w, h)
          : /^[\d\s.,+\-eEaAcChHlLmMqQsStTvVzZ]+$/.test(geometry)
            ? `<path d="${escapeHtml(geometry)}" fill-rule="${node.fillRule === "evenodd" ? "evenodd" : "nonzero"}"/>`
            : "";
      content = `<svg viewBox="${box}" width="100%" height="100%" preserveAspectRatio="none" fill="${color(fill) ?? "none"}" stroke="${stroke ?? "none"}" stroke-width="${number(strokeWidth, 1)}">${shape}</svg>`;
    } else {
      if (fill) {
        const backgrounds = fills.map((entry) =>
          color(entry) ? `linear-gradient(${entry},${entry})` : entry,
        );
        styles.push(`background-image:${backgrounds.join(",")}`);
      }
      if (stroke) {
        const perSide = fields(strokeWidth);
        const widths = perSide
          ? ["top", "right", "bottom", "left"].map((side) => resolve(perSide[side], theme))
          : strokeWidth;
        styles.push(`border:solid ${stroke};border-width:${sides(widths ?? 1)}`);
      }
      if (container) {
        const direction = flow(node);
        if (direction !== "none") {
          const justify =
            node.justifyContent === "space_between"
              ? "space-between"
              : node.justifyContent === "space_around"
                ? "space-around"
                : alignment(node.justifyContent);
          const padding = value("padding");
          styles.push(
            `display:flex;flex-direction:${direction === "vertical" ? "column" : "row"}`,
            `gap:${Math.max(0, number(value("gap")))}px;justify-content:${justify};align-items:${alignment(node.alignItems)}`,
            `padding:${sides(Array.isArray(padding) ? padding.map((part) => resolve(part, theme)) : padding)}`,
          );
        }
        const layers = [];
        for (const layer of children(node)) {
          if (remaining <= 0) {
            partial = true;
            break;
          }
          layers.push(render(layer, direction, theme, scopes, nextRefs, depth + 1));
        }
        content = layers.join("");
      }
    }
    return `<div style="${escapeHtml(styles.join(";"))}">${content}</div>`;
  }

  const markup = render(artboard.layer, "none", document.theme, [], [], 0);
  const width = number(
    resolve(artboard.layer.width, { ...document.theme, ...fields(artboard.layer.theme) }),
  );
  const scale =
    width > 0
      ? `@supports (zoom:calc(1px / 1px)){main{zoom:clamp(.15,calc((100vw - 24px) / ${width}px),1)}}`
      : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>*{box-sizing:border-box}body{margin:12px;background:Canvas;color:CanvasText;font:16px system-ui,sans-serif}main{width:max-content;margin-inline:auto}svg{display:block}${scale}</style></head><body><main>${markup}</main></body></html>`;
  return { html, partial };
}

function polygon(sides: number, width: number, height: number) {
  const points = Array.from({ length: sides }, (_, index) => {
    const angle = (index / sides) * 2 * Math.PI - Math.PI / 2;
    return `${((Math.cos(angle) + 1) * width) / 2},${((Math.sin(angle) + 1) * height) / 2}`;
  });
  return `<polygon points="${points.join(" ")}"/>`;
}
