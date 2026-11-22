import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearCache,
  getCacheDir,
  lastCacheHit,
  setCacheBypass,
  withCache,
} from "../../src/core/cache.js";

describe("withCache", () => {
  let tmp: string;
  const saved = process.env.XDG_STATE_HOME;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "thu-cache-"));
    process.env.XDG_STATE_HOME = tmp;
    delete process.env.THU_NO_CACHE; // setup.ts 全局关了缓存，这里显式打开
    setCacheBypass(false);
  });
  afterEach(() => {
    process.env.XDG_STATE_HOME = saved;
    process.env.THU_NO_CACHE = "1";
    setCacheBypass(false);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("TTL 内命中、过期后重新请求", async () => {
    let calls = 0;
    let t = 1_000_000;
    const fn = () => Promise.resolve(++calls);
    expect(await withCache("ns", { a: 1 }, 1000, fn, () => t)).toBe(1);
    expect(lastCacheHit()).toBe(false);
    t += 999;
    expect(await withCache("ns", { a: 1 }, 1000, fn, () => t)).toBe(1);
    expect(lastCacheHit()).toBe(true);
    t += 2;
    expect(await withCache("ns", { a: 1 }, 1000, fn, () => t)).toBe(2);
  });

  it("参数不同互不干扰；ttl=0 不缓存", async () => {
    let calls = 0;
    const fn = () => Promise.resolve(++calls);
    await withCache("ns", { a: 1 }, 60_000, fn);
    await withCache("ns", { a: 2 }, 60_000, fn);
    expect(calls).toBe(2);
    await withCache("live", null, 0, fn);
    await withCache("live", null, 0, fn);
    expect(calls).toBe(4);
  });

  it("--no-cache 跳过读取但刷新写入", async () => {
    let calls = 0;
    const fn = () => Promise.resolve(++calls);
    await withCache("ns", null, 60_000, fn);
    setCacheBypass(true);
    expect(await withCache("ns", null, 60_000, fn)).toBe(2);
    setCacheBypass(false);
    expect(await withCache("ns", null, 60_000, fn)).toBe(2); // 读到的是刷新后的值
  });

  it("失败结果不缓存", async () => {
    await expect(
      withCache("ns", null, 60_000, () => Promise.reject(new Error("x"))),
    ).rejects.toThrow();
    expect(await withCache("ns", null, 60_000, () => Promise.resolve("ok"))).toBe("ok");
    expect(lastCacheHit()).toBe(false);
  });

  it("嵌套调用时 meta.cached 只看最外层", async () => {
    await withCache("inner", null, 60_000, () => Promise.resolve(1));
    await withCache("outer", null, 60_000, async () => {
      await withCache("inner", null, 60_000, () => Promise.resolve(1)); // 内层命中
      return 2;
    });
    expect(lastCacheHit()).toBe(false);
  });

  it("损坏的缓存文件当作未命中；文件权限 0600；clearCache 清空", async () => {
    await withCache("ns", null, 60_000, () => Promise.resolve(1));
    const files = fs.readdirSync(getCacheDir());
    expect(files).toHaveLength(1);
    const f = path.join(getCacheDir(), files[0] ?? "");
    expect(fs.statSync(f).mode & 0o777).toBe(0o600);
    fs.writeFileSync(f, "{not json");
    expect(await withCache("ns", null, 60_000, () => Promise.resolve(9))).toBe(9);
    expect(clearCache()).toBe(1);
    expect(fs.readdirSync(getCacheDir())).toHaveLength(0);
  });
});
