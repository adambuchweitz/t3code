import type { ProviderThreadId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  McpAppRequestError,
  PenArtboardImage,
  PenArtboardsError,
  PenArtboardsResult,
  type McpAppCallToolInput,
  type McpAppCallToolResult,
  type McpAppReadResourceInput,
  type McpAppReadResourceResult,
  type McpAppToolInfo,
  type McpAppToolInfoInput,
  type McpAppUpdateModelContextInput,
  type PenArtboardsRequest,
  type PenArtboardsResponse,
} from "@t3tools/contracts/mcpApps";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { mcpAppToolCallableByApp, type McpAppReference } from "@t3tools/shared/mcpApp";
import { mcpAppFromToolItem } from "@t3tools/shared/toolOutput";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as McpAppModelContext from "./McpAppModelContext.ts";

/** Reports stopped sessions without starting them; app views must not spend provider turns. */
export class McpAppRequests extends Context.Service<
  McpAppRequests,
  {
    readonly callTool: (
      input: McpAppCallToolInput,
    ) => Effect.Effect<McpAppCallToolResult, McpAppRequestError>;
    readonly toolInfo: (
      input: McpAppToolInfoInput,
    ) => Effect.Effect<McpAppToolInfo, McpAppRequestError>;
    readonly readResource: (
      input: McpAppReadResourceInput,
    ) => Effect.Effect<McpAppReadResourceResult, McpAppRequestError>;
    readonly updateModelContext: (
      input: McpAppUpdateModelContextInput,
    ) => Effect.Effect<void, McpAppRequestError>;
    readonly penArtboards: (
      input: PenArtboardsRequest,
    ) => Effect.Effect<PenArtboardsResponse, PenArtboardsError>;
  }
>()("t3/mcpApps/McpAppRequests") {}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const utf8 = new TextEncoder();
const PEN_SERVER = "pencil";
const PEN_LIST_ARTBOARDS = `Print(JSON.stringify(Get((node, ctx) =>
  node.type === "frame" && !node.reusable && (ctx.depth === 0 || ctx.parentCtx?.node.type === "page")
    ? { id: node.id, name: (node.name?.trim() || "Untitled artboard").slice(0, 256) }
    : undefined, { depth: 2 }).slice(0, 200)))`;
const decodePenArtboards = Schema.decodeUnknownEffect(PenArtboardsResult);
const decodePenArtboardImage = Schema.decodeUnknownEffect(PenArtboardImage);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

function penText(result: McpAppCallToolResult) {
  return result.content.find(
    (block): block is { type: "text"; text: string } =>
      Predicate.isObject(block) && block.type === "text" && typeof block.text === "string",
  )?.text;
}

const readOnlyHint = (tool: ProviderAdapter.ProviderAdapterMcpTool) =>
  Predicate.isObject(tool.annotations) && tool.annotations.readOnlyHint === true;

const toolTitle = (tool: ProviderAdapter.ProviderAdapterMcpTool) =>
  Predicate.isObject(tool.annotations) && typeof tool.annotations.title === "string"
    ? tool.annotations.title
    : undefined;

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const modelContext = yield* McpAppModelContext.McpAppModelContext;

  const fail = (threadId: ThreadId, reason: McpAppRequestError["reason"], cause?: unknown) =>
    new McpAppRequestError({ threadId, reason, ...(cause === undefined ? {} : { cause }) });
  const adapterFailure = (threadId: ThreadId) => (cause: ProviderAdapter.ProviderAdapterError) =>
    fail(
      threadId,
      cause._tag === "ProviderAdapterSessionStoppedError" ? "session-stopped" : "request-failed",
      cause,
    );

  const resolveApp = Effect.fn("McpAppRequests.resolveApp")(function* (input: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) {
    const item = yield* orchestrator
      .getTurnItem({ threadId: input.threadId, itemId: input.itemId })
      .pipe(Effect.mapError((cause) => fail(input.threadId, "request-failed", cause)));
    const app: McpAppReference | undefined =
      item?.type === "dynamic_tool" ? mcpAppFromToolItem(item) : undefined;
    if (item === null || app === undefined || item.providerThreadId == null) {
      return yield* fail(input.threadId, "not-an-app");
    }
    return { app, providerThreadId: item.providerThreadId };
  });

  const resolveRuntime = Effect.fn("McpAppRequests.resolveRuntime")(function* (
    threadId: ThreadId,
    providerThreadId?: ProviderThreadId,
  ) {
    const projection = yield* threadManagement
      .getThreadRecords(
        threadId,
        ["providerThreads"],
        providerThreadId === undefined ? undefined : { providerThreadIds: [providerThreadId] },
      )
      .pipe(Effect.mapError((cause) => fail(threadId, "request-failed", cause)));
    const providerThread = projection.providerThreads.find(
      (candidate) =>
        candidate.id === (providerThreadId ?? projection.thread.activeProviderThreadId),
    );
    if (providerThread?.providerSessionId == null) {
      return yield* fail(threadId, "session-stopped");
    }
    const runtime = Option.getOrUndefined(
      yield* providerSessions
        .get(providerThread.providerSessionId)
        .pipe(Effect.mapError((cause) => fail(threadId, "request-failed", cause))),
    );
    if (runtime === undefined) return yield* fail(threadId, "session-stopped");
    const mcpApps: ProviderAdapter.ProviderAdapterMcpApps | undefined = runtime.mcpApps;
    if (mcpApps === undefined) return yield* fail(threadId, "provider-unsupported");
    return { providerThread, mcpApps };
  });

  const resolve = Effect.fn("McpAppRequests.resolve")(function* (input: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) {
    const { app, providerThreadId } = yield* resolveApp(input);
    return { app, ...(yield* resolveRuntime(input.threadId, providerThreadId)) };
  });

  const findTool = Effect.fn("McpAppRequests.findTool")(function* (
    threadId: ThreadId,
    resolved: Effect.Success<ReturnType<typeof resolve>>,
    name: string,
  ) {
    const tools = yield* resolved.mcpApps
      .listTools({ providerThread: resolved.providerThread, server: resolved.app.server })
      .pipe(Effect.mapError(adapterFailure(threadId)));
    return tools.find((tool) => tool.name === name);
  });

  const toolInfo = Effect.fn("McpAppRequests.toolInfo")(function* (input: McpAppToolInfoInput) {
    const resolved = yield* resolve(input);
    const tool = yield* findTool(input.threadId, resolved, input.name);
    const title = tool === undefined ? undefined : toolTitle(tool);
    return {
      callable: tool !== undefined && mcpAppToolCallableByApp(tool._meta),
      readOnly: tool !== undefined && readOnlyHint(tool),
      ...(title === undefined ? {} : { title }),
      ...(tool === undefined ? {} : { tool }),
    } satisfies McpAppToolInfo;
  });

  const callTool = Effect.fn("McpAppRequests.callTool")(function* (input: McpAppCallToolInput) {
    const resolved = yield* resolve(input);
    // Enforce hidden-tool restrictions server-side; client checks cannot enforce the spec.
    const tool = yield* findTool(input.threadId, resolved, input.name);
    if (tool === undefined || !mcpAppToolCallableByApp(tool._meta)) {
      return yield* fail(input.threadId, "tool-not-callable");
    }
    return yield* resolved.mcpApps
      .callTool({
        providerThread: resolved.providerThread,
        server: resolved.app.server,
        tool: input.name,
        arguments: input.arguments,
      })
      .pipe(Effect.mapError(adapterFailure(input.threadId)));
  });

  const readResource = Effect.fn("McpAppRequests.readResource")(function* (
    input: McpAppReadResourceInput,
  ) {
    const resolved = yield* resolve(input);
    return yield* resolved.mcpApps
      .readResource({
        providerThread: resolved.providerThread,
        server: resolved.app.server,
        uri: input.uri,
      })
      .pipe(Effect.mapError(adapterFailure(input.threadId)));
  });

  const descendsFrom = Effect.fn("McpAppRequests.descendsFrom")(function* (
    threadId: ThreadId,
    ancestorId: ThreadId,
  ) {
    const seen = new Set<ThreadId>();
    let current: ThreadId | null = threadId;
    while (current !== null && !seen.has(current)) {
      if (current === ancestorId) return true;
      seen.add(current);
      const records: { readonly thread: OrchestrationV2AppThread } = yield* threadManagement
        .getThreadRecords(current, [])
        .pipe(Effect.mapError((cause) => fail(threadId, "request-failed", cause)));
      const { lineage } = records.thread;
      current = lineage.relationshipToParent === "fork" ? lineage.parentThreadId : null;
    }
    return false;
  });

  const updateModelContext = Effect.fn("McpAppRequests.updateModelContext")(function* (
    input: McpAppUpdateModelContextInput,
  ) {
    const { app } = yield* resolveApp(input);
    // Context belongs only to the app's thread or its descendants.
    if (!(yield* descendsFrom(input.conversationThreadId, input.threadId))) {
      return yield* fail(input.threadId, "not-an-app");
    }
    const texts: Array<string> = [];
    for (const block of input.content ?? []) {
      if (!Predicate.isObject(block) || block.type !== "text" || typeof block.text !== "string") {
        return yield* fail(input.threadId, "unsupported-content");
      }
      texts.push(block.text);
    }
    if (input.structuredContent !== undefined) {
      texts.push(encodeJson(input.structuredContent));
    }
    const text = texts.join("\n");
    if (utf8.encode(text).byteLength > McpAppModelContext.MCP_APP_MODEL_CONTEXT_MAX_BYTES) {
      return yield* fail(
        input.threadId,
        "request-failed",
        new Error("Model context is too large."),
      );
    }
    yield* modelContext
      .set({
        threadId: input.conversationThreadId,
        itemId: input.itemId,
        server: app.server,
        tool: app.tool,
        text,
      })
      .pipe(Effect.mapError((cause) => fail(input.threadId, "request-failed", cause)));
  });

  const penArtboards = Effect.fn("McpAppRequests.penArtboards")(function* (
    input: PenArtboardsRequest,
  ) {
    const { providerThread, mcpApps } = yield* resolveRuntime(input.threadId).pipe(
      Effect.mapError(
        (cause) =>
          new PenArtboardsError({
            reason:
              cause.reason === "session-stopped" || cause.reason === "provider-unsupported"
                ? cause.reason
                : "request-failed",
            cause,
          }),
      ),
    );
    const requestFailed = (cause: unknown) =>
      new PenArtboardsError({ reason: "request-failed", cause });
    const invalidResponse = (cause: unknown) =>
      new PenArtboardsError({ reason: "invalid-response", cause });
    const tools = yield* mcpApps
      .listTools({ providerThread, server: PEN_SERVER })
      .pipe(Effect.mapError(requestFailed));
    if (!["get_app_state", "execute"].every((name) => tools.some((tool) => tool.name === name))) {
      return yield* new PenArtboardsError({ reason: "pen-unavailable" });
    }
    const state = yield* mcpApps
      .callTool({
        providerThread,
        server: PEN_SERVER,
        tool: "get_app_state",
        arguments: {},
      })
      .pipe(Effect.mapError(requestFailed));
    const uri = /^- Currently active canvas editor URI: `(file:\/\/[^\r\n`]+\.pen)`\s*$/im.exec(
      penText(state) ?? "",
    )?.[1];
    if (state.isError || uri === undefined || uri.length > 4096) {
      return yield* new PenArtboardsError({ reason: "no-document" });
    }
    if (input.kind === "capture" && uri !== input.uri) {
      return yield* new PenArtboardsError({ reason: "document-changed" });
    }
    const result = yield* mcpApps
      .callTool({
        providerThread,
        server: PEN_SERVER,
        tool: "execute",
        arguments: {
          uri,
          description:
            input.kind === "list" ? "List open Pen artboards" : "Preview open Pen artboard",
          input:
            input.kind === "list"
              ? PEN_LIST_ARTBOARDS
              : `TakeScreenshot(${encodeJson([input.artboardId])})`,
        },
      })
      .pipe(Effect.mapError(requestFailed));
    if (result.isError) return yield* new PenArtboardsError({ reason: "request-failed" });
    if (input.kind === "capture") {
      const image = result.content.find(
        (block) => Predicate.isObject(block) && block.type === "image",
      );
      return yield* decodePenArtboardImage(
        Predicate.isObject(image)
          ? { kind: "image", mimeType: image.mimeType, data: image.data }
          : null,
      ).pipe(Effect.mapError(invalidResponse));
    }
    const output = penText(result)?.split("## Print output\n")[1]?.trim();
    if (output === undefined || output.length > 256 * 1024) {
      return yield* new PenArtboardsError({ reason: "invalid-response" });
    }
    const artboards = yield* decodeJson(output).pipe(Effect.mapError(invalidResponse));
    return yield* decodePenArtboards({ kind: "artboards", uri, artboards }).pipe(
      Effect.mapError(invalidResponse),
    );
  });

  return McpAppRequests.of({ callTool, toolInfo, readResource, updateModelContext, penArtboards });
});

export const layer = Layer.effect(McpAppRequests, make);
