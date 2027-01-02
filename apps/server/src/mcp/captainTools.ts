import type { T3McpToolId } from "@t3tools/shared/t3McpToolPresentation";

import type { TotToolkit } from "./toolkits/tot/tools.ts";

/**
 * All a captain can call: what it takes to talk to the user and to run threads. Whatever is
 * missing here is for its threads to do.
 */
export const CAPTAIN_TOOLS: ReadonlySet<string> = new Set<
  T3McpToolId | keyof typeof TotToolkit.tools
>([
  "message_user",
  "user_status_update",
  "request_secret",
  "delegate_task",
  "task_status",
  "task_cancel",
  "orchestrator_capabilities",
  "t3_thread_list",
  "t3_thread_read",
  "t3_thread_send",
  "t3_thread_interrupt",
  "t3_captain_thread",
  "t3_pending_request",
  // Its threads may not watch: T3 Code has the parent do it, and the captain passes the news on.
  "watch_pull_request",
  "unwatch_pull_request",
  "t3_project_list",
  "t3_environment_links",
  "t3_environment_link",
  "schedule_task",
  "list_scheduled_tasks",
  "delete_scheduled_task",
  // Answers a request for structured output, which only the thread that got it can.
  "t3_submit_output",
  // For a Tot that is a captain. They refuse every other thread.
  "t3_tot_ask_user",
  "t3_tot_close_request",
  "t3_tot_propose_charter",
  "t3_tot_watch",
  "t3_tot_crew_approval",
]);

export const CAPTAIN_TOOL_REFUSAL =
  "Captains cannot use this tool; delegate the work with `delegate_task` or `t3_thread_send` instead.";
