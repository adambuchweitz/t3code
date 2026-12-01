import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";

// The producing tool call restricts each app to its source server.
const McpAppTarget = {
  threadId: ThreadId,
  itemId: TurnItemId,
};

export const McpAppCallToolInput = Schema.Struct({
  ...McpAppTarget,
  name: TrimmedNonEmptyString,
  arguments: Schema.Record(Schema.String, Schema.Unknown),
});
export type McpAppCallToolInput = typeof McpAppCallToolInput.Type;

export const McpAppCallToolResult = Schema.Struct({
  content: Schema.Array(Schema.Unknown),
  structuredContent: Schema.optional(Schema.Unknown),
  isError: Schema.optional(Schema.Boolean),
  _meta: Schema.optional(Schema.Unknown),
});
export type McpAppCallToolResult = typeof McpAppCallToolResult.Type;

export const McpAppToolInfoInput = Schema.Struct({
  ...McpAppTarget,
  name: TrimmedNonEmptyString,
});
export type McpAppToolInfoInput = typeof McpAppToolInfoInput.Type;

export const McpAppToolInfo = Schema.Struct({
  callable: Schema.Boolean,
  readOnly: Schema.Boolean,
  title: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.Unknown),
});
export type McpAppToolInfo = typeof McpAppToolInfo.Type;

export const McpAppReadResourceInput = Schema.Struct({
  ...McpAppTarget,
  uri: TrimmedNonEmptyString,
});
export type McpAppReadResourceInput = typeof McpAppReadResourceInput.Type;

export const McpAppReadResourceResult = Schema.Struct({
  contents: Schema.Array(Schema.Unknown),
});
export type McpAppReadResourceResult = typeof McpAppReadResourceResult.Type;

/** Replaces prior context; no content clears it. */
export const McpAppUpdateModelContextInput = Schema.Struct({
  ...McpAppTarget,
  conversationThreadId: ThreadId,
  content: Schema.optional(Schema.Array(Schema.Unknown)),
  structuredContent: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type McpAppUpdateModelContextInput = typeof McpAppUpdateModelContextInput.Type;

export const McpAppRequestErrorReason = Schema.Literals([
  "not-an-app",
  "provider-unsupported",
  "session-stopped",
  "tool-not-callable",
  "unsupported-content",
  "request-failed",
]);
export type McpAppRequestErrorReason = typeof McpAppRequestErrorReason.Type;

export class McpAppRequestError extends Schema.TaggedError<McpAppRequestError>()(
  "McpAppRequestError",
  {
    threadId: ThreadId,
    reason: McpAppRequestErrorReason,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-an-app":
        return "This tool call has no MCP app.";
      case "provider-unsupported":
        return "This thread's provider cannot run MCP app requests.";
      case "session-stopped":
        return "The app's thread is not running. Send a message in the thread that created it to use the app again.";
      case "tool-not-callable":
        return "This app cannot call that tool.";
      case "unsupported-content":
        return "Only text and structured content are supported.";
      case "request-failed":
        return "The app's MCP server request failed.";
    }
  }
}

const PenDocumentUri = TrimmedNonEmptyString.check(
  Schema.isMaxLength(4096),
  Schema.isPattern(/^file:\/\/[^\r\n]+\.pen$/i),
);
const PenArtboardId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));

export const PenArtboardsRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list"), threadId: ThreadId }),
  Schema.Struct({
    kind: Schema.Literal("capture"),
    threadId: ThreadId,
    uri: PenDocumentUri,
    artboardId: PenArtboardId,
  }),
]);
export type PenArtboardsRequest = typeof PenArtboardsRequest.Type;

export const PenArtboardsResult = Schema.Struct({
  kind: Schema.Literal("artboards"),
  uri: PenDocumentUri,
  artboards: Schema.Array(
    Schema.Struct({
      id: PenArtboardId,
      name: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
    }),
  ).check(Schema.isMaxLength(200)),
});
export type PenArtboardsResult = typeof PenArtboardsResult.Type;

export const PenArtboardImage = Schema.Struct({
  kind: Schema.Literal("image"),
  mimeType: Schema.Literals(["image/png", "image/jpeg", "image/webp"]),
  data: Schema.String.check(
    Schema.isMaxLength(2 * 1024 * 1024),
    Schema.isPattern(/^[A-Za-z0-9+/]+={0,2}$/),
  ),
});

export const PenArtboardsResponse = Schema.Union([PenArtboardsResult, PenArtboardImage]);
export type PenArtboardsResponse = typeof PenArtboardsResponse.Type;

export class PenArtboardsError extends Schema.TaggedError<PenArtboardsError>()(
  "PenArtboardsError",
  {
    reason: Schema.Literals([
      "session-stopped",
      "provider-unsupported",
      "pen-unavailable",
      "no-document",
      "document-changed",
      "invalid-response",
      "request-failed",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "session-stopped":
        return "Start or resume the agent in this thread, then refresh.";
      case "provider-unsupported":
        return "This provider cannot preview Pen artboards. Use a Codex or Claude thread.";
      case "pen-unavailable":
        return "Enable Pen's desktop MCP for this thread's provider and refresh.";
      case "no-document":
        return "Open a .pen document in Pen on this environment and refresh.";
      case "document-changed":
        return "The open Pen document changed. Refresh to see its artboards.";
      case "invalid-response":
        return "Pen didn't return an artboard preview T3 Code could display.";
      case "request-failed":
        return "Couldn't read the open Pen canvas. Check that Pen is running and refresh.";
    }
  }
}
