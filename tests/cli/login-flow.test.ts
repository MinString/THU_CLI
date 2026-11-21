import { describe, expect, it } from "vitest";
import { ThuError } from "../../src/core/errors.js";
import {
  DEFAULT_BUDGET,
  canRetry,
  decideRetry,
  decrement,
  isUserCancel,
} from "../../src/cli/login-flow.js";

function err(code: ConstructorParameters<typeof ThuError>[0]["code"], message: string) {
  return new ThuError({ code, message });
}

describe("decideRetry —— 失败退回哪一层", () => {
  it("密码错误 → 回到「输入账号密码」层", () => {
    const d = decideRetry(err("INVALID_ARGS", "用户名或密码错误。"));
    expect(d.layer).toBe("credentials");
  });

  it("验证码错误 → 回到「二次认证方式选择」层（可重发）", () => {
    const d = decideRetry(err("AUTH_REQUIRED", "二次认证失败: 验证码不正确"));
    expect(d.layer).toBe("twoFactor");
  });

  it("验证码过期 / 二维码过期 → 二次认证层", () => {
    expect(
      decideRetry(err("AUTH_REQUIRED", "二维码已过期（4 分钟内未完成扫码确认）。")).layer,
    ).toBe("twoFactor");
    expect(decideRetry(err("AUTH_REQUIRED", "二次认证失败: 验证码已过期")).layer).toBe("twoFactor");
  });

  it("网络/超时 → 整轮重来", () => {
    expect(decideRetry(err("NETWORK_OFF_CAMPUS", "无法访问")).layer).toBe("whole");
    expect(decideRetry(err("UPSTREAM_TIMEOUT", "超时")).layer).toBe("whole");
    expect(decideRetry(err("RATE_LIMITED", "限流")).layer).toBe("whole");
  });

  it("上游改版/内部错误 → 不重试（重试无意义）", () => {
    expect(decideRetry(err("UPSTREAM_CHANGED", "接口改版")).layer).toBe("abort");
    expect(decideRetry(err("INTERNAL_ERROR", "boom")).layer).toBe("abort");
  });

  it("用户取消 → 立即退出，不重试", () => {
    expect(decideRetry(err("AUTH_REQUIRED", "用户取消登录（方式选择）")).layer).toBe("abort");
    expect(decideRetry(new Error("用户取消登录"))).toMatchObject({ layer: "abort" });
  });

  it("非 ThuError → abort", () => {
    expect(decideRetry("字符串错误").layer).toBe("abort");
  });
});

describe("isUserCancel", () => {
  it("识别用户取消（不应重试）", () => {
    expect(isUserCancel(new Error("用户取消登录（验证码输入）"))).toBe(true);
    expect(isUserCancel(new Error("操作被 aborted"))).toBe(true);
    expect(isUserCancel(new Error("SIGINT"))).toBe(true);
  });

  it("普通错误不误判", () => {
    expect(isUserCancel(new Error("验证码不正确"))).toBe(false);
    expect(isUserCancel(new ThuError({ code: "INVALID_ARGS", message: "密码错误" }))).toBe(false);
  });
});

describe("重试预算", () => {
  it("默认：账号 3 次 / 二次认证 3 次 / 整轮 2 次", () => {
    expect(DEFAULT_BUDGET).toEqual({ credentials: 3, twoFactor: 3, whole: 2 });
  });

  it("扣减后判定正确", () => {
    let b = { ...DEFAULT_BUDGET };
    expect(canRetry(b, "credentials")).toBe(true);
    b = decrement(b, "credentials");
    expect(b.credentials).toBe(2);
    b = decrement(decrement(b, "credentials"), "credentials");
    expect(canRetry(b, "credentials")).toBe(false);
    // 不影响其它层
    expect(canRetry(b, "twoFactor")).toBe(true);
  });

  it("abort 层不消耗预算", () => {
    const b = decrement({ ...DEFAULT_BUDGET }, "abort");
    expect(b).toEqual(DEFAULT_BUDGET);
    expect(canRetry(b, "abort")).toBe(false);
  });
});
