import { describe, expect, it } from "vite-plus/test";

import { t3TotPrompt } from "./totPrompt.ts";

const tot = {
  prompt: "hi",
  name: "Brace",
  job: "manager",
  voice: "grown_up",
  charter: "Look after the release.",
  crewModels: [],
  openRequests: [],
} as const;

describe("t3TotPrompt", () => {
  // Captains only have the tools in `CAPTAIN_TOOLS`, and the user sees none of their plain replies.
  it("gives only a captain the captain rules, and keeps its charter", () => {
    const regular = t3TotPrompt({ ...tot, captain: false });
    const captain = t3TotPrompt({ ...tot, captain: true });
    expect(regular).not.toContain("captain");
    expect(regular).toContain("t3_thread_organize");
    expect(captain).not.toContain("t3_thread_organize");
    expect(captain).toContain("never do the work yourself");
    for (const prompt of [regular, captain]) {
      expect(prompt).toContain("<charter>\nLook after the release.\n</charter>");
      expect(prompt).toContain("t3_tot_ask_user");
    }
  });
});
