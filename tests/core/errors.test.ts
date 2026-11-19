import { describe, expect, it } from "vitest";
import { ThuError, exitCodeFor } from "../../src/core/errors.js";

describe("ThuError 退出码契约（DESIGN.md 第四节）", () => {
  const cases: [ThuError["code"], number][] = [
    ["INTERNAL_ERROR", 1],
    ["INVALID_ARGS", 2],
    ["CONFIG_MISSING", 2],
    ["AUTH_REQUIRED", 3],
    ["AUTH_EXPIRED", 3],
    ["NETWORK_OFF_CAMPUS", 4],
    ["CONFIRMATION_REQUIRED", 5],
    ["RATE_LIMITED", 6],
    ["UPSTREAM_TIMEOUT", 6],
    ["UPSTREAM_CHANGED", 7],
  ];

  it.each(cases)("%s → exit %i", (code, expected) => {
    const err = new ThuError({ code, message: "x" });
    expect(err.exitCode).toBe(expected);
    expect(exitCodeFor(code)).toBe(expected);
  });

  it("默认 action 与 retryable 符合规范", () => {
    expect(new ThuError({ code: "AUTH_EXPIRED", message: "x" }).action).toBe("ASK_USER_LOGIN");
    expect(new ThuError({ code: "CONFIRMATION_REQUIRED", message: "x" }).action).toBe(
      "ASK_USER_CONFIRM",
    );
    expect(new ThuError({ code: "RATE_LIMITED", message: "x" }).retryable).toBe(true);
    expect(new ThuError({ code: "AUTH_REQUIRED", message: "x" }).retryable).toBe(false);
  });

  it("toJSON 输出标准错误信封", () => {
    const err = new ThuError({
      code: "AUTH_EXPIRED",
      message: "网络学堂会话已失效。",
      hint: "请执行 thu auth login",
    });
    expect(err.toJSON()).toEqual({
      ok: false,
      error: {
        code: "AUTH_EXPIRED",
        message: "网络学堂会话已失效。",
        retryable: false,
        action: "ASK_USER_LOGIN",
        hint: "请执行 thu auth login",
      },
    });
  });
});
