import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { usernameFromJar } from "../../src/core/auth/helper-factory.js";
import {
  isStoredSession,
  loadSession,
  loadSessionSync,
} from "../../src/core/auth/session-store.js";

describe("usernameFromJar（扫码登录取学号）", () => {
  it("取 id 域的 TSINGHUAUSERID", () => {
    expect(usernameFromJar({ "id.tsinghua.edu.cn": { TSINGHUAUSERID: "2026000001" } })).toBe(
      "2026000001",
    );
  });
  it("没有或格式可疑时返回 undefined", () => {
    expect(usernameFromJar({})).toBeUndefined();
    expect(usernameFromJar({ "id.tsinghua.edu.cn": { TSINGHUAUSERID: "" } })).toBeUndefined();
    expect(usernameFromJar({ "id.tsinghua.edu.cn": { TSINGHUAUSERID: "a b<c>" } })).toBeUndefined();
  });
});

describe("会话文件结构校验", () => {
  let dir: string;
  const opts = () => ({ stateDirOverride: dir });
  const write = (v: unknown) => {
    fs.writeFileSync(
      path.join(dir, "sessions.json"),
      typeof v === "string" ? v : JSON.stringify(v),
    );
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "thu-sess-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const good = {
    version: 1,
    username: "2026000001",
    fingerPrint: "fp",
    learnJar: { "learn.tsinghua.edu.cn": { JSESSIONID: "x" } },
    updatedAt: "2026-11-24T00:00:00Z",
  };

  it("合法会话通过", async () => {
    expect(isStoredSession(good)).toBe(true);
    write(good);
    await expect(loadSession(opts())).resolves.toMatchObject({ username: "2026000001" });
  });

  it("缺字段 / 类型不对 → AUTH_REQUIRED，并提示 logout 后重登", async () => {
    for (const bad of [
      { ...good, learnJar: null },
      { ...good, learnJar: { h: { a: 1 } } },
      { ...good, fingerPrint: "" },
      { ...good, version: 2 },
      [],
    ]) {
      expect(isStoredSession(bad)).toBe(false);
      write(bad);
      await expect(loadSession(opts())).rejects.toMatchObject({
        code: "AUTH_REQUIRED",
        hint: expect.stringContaining("logout") as unknown,
      });
      expect(loadSessionSync(opts())).toBeNull();
    }
  });

  it("截断的 JSON → AUTH_REQUIRED（不是 SyntaxError）", async () => {
    write('{"version":1,"fingerPr');
    await expect(loadSession(opts())).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("文件不存在 → null", async () => {
    await expect(loadSession(opts())).resolves.toBeNull();
  });
});

describe("坏的会话文件不挡登录", () => {
  it("loadSessionForLogin 对损坏文件返回 null", async () => {
    const { loadSessionForLogin } = await import("../../src/core/auth/session-store.js");
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "thu-sess-"));
    fs.writeFileSync(path.join(d, "sessions.json"), "{broken");
    await expect(loadSessionForLogin({ stateDirOverride: d })).resolves.toBeNull();
    fs.rmSync(d, { recursive: true, force: true });
  });
});

describe("withoutIdCookies（扫码登录要新 id 会话）", () => {
  it("只去掉 id 域，其它域保留且不改原对象", async () => {
    const { withoutIdCookies } = await import("../../src/core/auth/helper-factory.js");
    const jar = { "id.tsinghua.edu.cn": { JSESSIONID: "a" }, "learn.tsinghua.edu.cn": { X: "1" } };
    expect(withoutIdCookies(jar)).toEqual({ "learn.tsinghua.edu.cn": { X: "1" } });
    expect(jar["id.tsinghua.edu.cn"]).toBeDefined();
    expect(withoutIdCookies(undefined)).toEqual({});
  });
});
