import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import {
  GitButlerForcePushConfirmationError,
  GitButlerPublicationHoldError,
  GitManagerServiceError,
} from "./git.ts";

const encodeGitManagerError = Schema.encodeUnknownSync(GitManagerServiceError);
const decodeGitManagerError = Schema.decodeUnknownSync(GitManagerServiceError);

it.each(["origin/release/v2\u3000", "\u00a0release", "\u3000"])(
  "keeps the confirmed GitButler branch %j across the wire",
  (branch) => {
    const ask = { cwd: "/repo", branch, approval: "approval", staleApproval: false };
    const errors = [
      new GitButlerForcePushConfirmationError({ ...ask, targets: [] }),
      new GitButlerPublicationHoldError({ ...ask, holds: [] }),
    ];
    for (const error of errors) {
      expect(decodeGitManagerError(encodeGitManagerError(error))).toMatchObject({ branch });
    }
  },
);
