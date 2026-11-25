import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { Learn2018Helper } from "thu-learn-lib";
import { completeLoginFromIdSession } from "../../src/core/auth/helper-factory.js";
import { loadSessionSync } from "../../src/core/auth/session-store.js";

describe("completeLoginFromIdSession（扫码回调之后）", () => {
  it("把 fingerPrint 交给 login（以前不传 → no credential provided），学号取自 TSINGHUAUSERID", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thu-qr-"));
    const calls: unknown[][] = [];
    const jar = { "id.tsinghua.edu.cn": { TSINGHUAUSERID: "2026000001", JSESSIONID: "j" } };
    const helper = {
      login: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve();
      },
      getSemesterIdList: () => Promise.resolve(["2026-2027-1"]),
      getCookieJar: () => jar,
    } as unknown as Learn2018Helper;
    const s = await completeLoginFromIdSession({
      helper,
      fingerPrint: "fp",
      fingerGenPrint: "g",
      fingerGenPrint3: "g3",
      opts: { stateDirOverride: dir },
    });
    expect(calls).toEqual([[undefined, undefined, "fp", "g", "g3"]]);
    expect(s.username).toBe("2026000001");
    expect(loadSessionSync({ stateDirOverride: dir })?.username).toBe("2026000001");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
