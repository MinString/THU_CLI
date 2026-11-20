import { describe, expect, it } from "vitest";
import { NetAdapter, formatBytes, parseRadUserInfo } from "../../src/core/adapters/net.adapter.js";

const ONLINE_JSONP =
  'x({"ServerFlag":4294967040,"add_time":1795134951,"all_bytes":2688179441,' +
  '"billing_name":"计费","bytes_in":2173641186,"bytes_out":2063590786,' +
  '"error":"ok","user_name":"2026012539","online_ip":"59.66.75.7"})';

function fakeFetch(body: string): typeof globalThis.fetch {
  return () =>
    Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/plain" } }));
}

describe("parseRadUserInfo（容错解析）", () => {
  it("JSONP 形态", () => {
    expect(parseRadUserInfo(ONLINE_JSONP)).toMatchObject({
      error: "ok",
      user_name: "2026012539",
      online_ip: "59.66.75.7",
    });
  });

  it("裸 JSON 形态", () => {
    const bare = '{"error":"ok","user_name":"u","online_ip":"1.2.3.4"}';
    expect(parseRadUserInfo(bare)).toMatchObject({ error: "ok", user_name: "u" });
  });

  it("离线：not_online_error / 空串", () => {
    expect(parseRadUserInfo("not_online_error")).toMatchObject({ error: "not_online_error" });
    expect(parseRadUserInfo("   ")).toMatchObject({ error: "not_online_error" });
  });

  it("无法解析 → UPSTREAM_CHANGED / exit 7", () => {
    expect(() => parseRadUserInfo("<html>oops")).toThrowError(
      expect.objectContaining({ code: "UPSTREAM_CHANGED", exitCode: 7 }),
    );
  });
});

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [512, "512 B"],
    [1024, "1.00 KB"],
    [1536, "1.50 KB"],
    [2688179441, "2.50 GB"],
  ])("%s → %s", (input, expected) => {
    expect(formatBytes(input)).toBe(expected);
  });

  it("非法值降级 0 B", () => {
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(-1)).toBe("0 B");
  });
});

describe("NetAdapter.status", () => {
  it("在线：字段归一 + 累计流量人类可读", async () => {
    const status = await new NetAdapter(fakeFetch(ONLINE_JSONP)).status();
    expect(status).toMatchObject({
      online: true,
      username: "2026012539",
      ip: "59.66.75.7",
      total_bytes: 2688179441,
      total_human: "2.50 GB",
      billing_name: "计费",
    });
    expect(status.online_since).toBe(new Date(1795134951 * 1000).toISOString());
  });

  it("离线：返回全零且 online=false（不抛错）", async () => {
    const status = await new NetAdapter(fakeFetch("not_online_error")).status();
    expect(status.online).toBe(false);
    expect(status.total_bytes).toBe(0);
    expect(status.total_human).toBe("0 B");
  });

  it("网络不可达 → NETWORK_OFF_CAMPUS / exit 4", async () => {
    const failing = () => Promise.reject(new Error("getaddrinfo ENOTFOUND"));
    await expect(new NetAdapter(failing).status()).rejects.toMatchObject({
      code: "NETWORK_OFF_CAMPUS",
      exitCode: 4,
    });
  });

  it("上游 error 字段异常 → UPSTREAM_CHANGED", async () => {
    const body = 'x({"error":"some_weird_error"})';
    await expect(new NetAdapter(fakeFetch(body)).status()).rejects.toMatchObject({
      code: "UPSTREAM_CHANGED",
    });
  });
});
