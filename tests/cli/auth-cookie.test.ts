import { describe, expect, it } from "vitest";
import { parseCookieHeader } from "../../src/cli/commands/auth.cmd.js";

describe("parseCookieHeader（--cookie 兜底通道）", () => {
  it("解析标准 Cookie 请求头", () => {
    expect(parseCookieHeader("XSRF-TOKEN=abc;  JSESSIONID=xyz=1; foo")).toEqual({
      "XSRF-TOKEN": "abc",
      JSESSIONID: "xyz=1",
      foo: "",
    });
  });

  it("空串与纯分号 → 空 jar", () => {
    expect(parseCookieHeader("")).toEqual({});
    expect(parseCookieHeader(" ; ; ")).toEqual({});
  });
});
