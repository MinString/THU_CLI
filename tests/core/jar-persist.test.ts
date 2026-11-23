import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyJarDiff,
  createLearnHelperFromSession,
  diffJar,
  flushTrackedJars,
} from "../../src/core/auth/helper-factory.js";
import {
  clearSession,
  loadSessionSync,
  saveSession,
  type StoredSession,
} from "../../src/core/auth/session-store.js";

const base = (over: Partial<StoredSession> = {}): StoredSession => ({
  version: 1,
  username: "2026000001",
  fingerPrint: "fp",
  learnJar: { "learn.tsinghua.edu.cn": { JSESSIONID: "old", "XSRF-TOKEN": "x1" } },
  updatedAt: "2026-11-23T00:00:00Z",
  ...over,
});

describe("diffJar / applyJarDiff", () => {
  it("只算出变化与删除", () => {
    const d = diffJar({ a: { k1: "1", k2: "2" } }, { a: { k1: "1", k2: "22" }, b: { n: "new" } });
    expect(d.set).toEqual({ a: { k2: "22" }, b: { n: "new" } });
    const d2 = diffJar({ a: { k1: "1", gone: "x" } }, { a: { k1: "1" } });
    expect(d2.removed).toEqual({ a: ["gone"] });
    const target = { a: { k1: "1", gone: "x", other: "keep" } };
    expect(applyJarDiff(target, d2)).toBe(true);
    expect(target).toEqual({ a: { k1: "1", other: "keep" } });
    expect(applyJarDiff(target, d2)).toBe(false);
  });
});

describe("flushTrackedJars（跨进程 cookie 回写）", () => {
  let dir: string;
  const opts = () => ({ stateDirOverride: dir });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "thu-jar-"));
  });
  afterEach(() => {
    flushTrackedJars(); // 清空残留跟踪
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("命令里上游轮换的 cookie 会写回磁盘（以前会被丢掉）", async () => {
    await saveSession(base(), opts());
    const { helper } = await createLearnHelperFromSession(opts());
    helper.getCookieJar()["learn.tsinghua.edu.cn"]!.JSESSIONID = "rotated";
    (helper.getCookieJar()["id.tsinghua.edu.cn"] ??= {}).JSESSIONID = "id-new";
    flushTrackedJars();
    const s = loadSessionSync(opts())!;
    expect(s.learnJar["learn.tsinghua.edu.cn"]?.JSESSIONID).toBe("rotated");
    expect(s.learnJar["id.tsinghua.edu.cn"]?.JSESSIONID).toBe("id-new");
    expect(fs.statSync(path.join(dir, "sessions.json")).mode & 0o777).toBe(0o600);
  });

  it("只合并差量：另一个进程期间写入的其它 cookie 保留", async () => {
    await saveSession(base(), opts());
    const { helper } = await createLearnHelperFromSession(opts());
    // 另一进程（如 MCP）这时更新了 XSRF-TOKEN
    await saveSession(
      base({ learnJar: { "learn.tsinghua.edu.cn": { JSESSIONID: "old", "XSRF-TOKEN": "x2" } } }),
      opts(),
    );
    helper.getCookieJar()["learn.tsinghua.edu.cn"]!.JSESSIONID = "rotated";
    flushTrackedJars();
    expect(loadSessionSync(opts())!.learnJar["learn.tsinghua.edu.cn"]).toEqual({
      JSESSIONID: "rotated",
      "XSRF-TOKEN": "x2",
    });
  });

  it("期间 logout 了 → 不复活会话；换了账号 → 丢弃旧账号的 cookie", async () => {
    await saveSession(base(), opts());
    const a = await createLearnHelperFromSession(opts());
    a.helper.getCookieJar()["learn.tsinghua.edu.cn"]!.JSESSIONID = "stale";
    await clearSession(opts());
    flushTrackedJars();
    expect(loadSessionSync(opts())).toBeNull();

    await saveSession(base(), opts());
    const b = await createLearnHelperFromSession(opts());
    b.helper.getCookieJar()["learn.tsinghua.edu.cn"]!.JSESSIONID = "stale";
    await saveSession(base({ username: "2026000002" }), opts());
    flushTrackedJars();
    expect(loadSessionSync(opts())!.learnJar["learn.tsinghua.edu.cn"]?.JSESSIONID).toBe("old");
  });

  it("没有变化时不改写文件", async () => {
    await saveSession(base(), opts());
    await createLearnHelperFromSession(opts());
    flushTrackedJars();
    expect(loadSessionSync(opts())!.updatedAt).toBe("2026-11-23T00:00:00Z");
  });
});
