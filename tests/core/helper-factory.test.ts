import { describe, expect, it } from "vitest";
import { ApiError, FailReason } from "thu-learn-lib";
import { mapLoginError } from "../../src/core/auth/helper-factory.js";

describe("mapLoginError（上游错误 → Agent 契约）", () => {
  it("二次认证 → AUTH_REQUIRED / exit 3 / ASK_USER_LOGIN", () => {
    const err = mapLoginError(new ApiError(FailReason.DOUBLE_AUTH));
    expect(err.code).toBe("AUTH_REQUIRED");
    expect(err.exitCode).toBe(3);
    expect(err.action).toBe("ASK_USER_LOGIN");
    expect(err.hint).toContain("finger-print");
  });

  it("验证码 → 提示走 --cookie 通道", () => {
    const err = mapLoginError(new ApiError(FailReason.CAPTCHA_REQUIRED));
    expect(err.code).toBe("AUTH_REQUIRED");
    expect(err.hint).toContain("--cookie");
  });

  it("密码错误 → INVALID_ARGS / exit 2", () => {
    const err = mapLoginError(new ApiError(FailReason.BAD_CREDENTIAL));
    expect(err.code).toBe("INVALID_ARGS");
    expect(err.exitCode).toBe(2);
  });

  it("无凭证（会话与信任设备都不可用）→ AUTH_REQUIRED / exit 3", () => {
    const err = mapLoginError(new ApiError(FailReason.NO_CREDENTIAL));
    expect(err.code).toBe("AUTH_REQUIRED");
    expect(err.exitCode).toBe(3);
  });

  it("取票失败 → NETWORK_OFF_CAMPUS / exit 4", () => {
    const err = mapLoginError(new ApiError(FailReason.ERROR_FETCH_FROM_ID));
    expect(err.code).toBe("NETWORK_OFF_CAMPUS");
    expect(err.exitCode).toBe(4);
  });

  it("其他上游异常 → UPSTREAM_CHANGED / exit 7", () => {
    const err = mapLoginError(new ApiError(FailReason.INVALID_RESPONSE));
    expect(err.code).toBe("UPSTREAM_CHANGED");
    expect(err.exitCode).toBe(7);
  });

  it("非 ApiError 异常 → INTERNAL_ERROR / exit 1，原错误挂在 cause 上", () => {
    const raw = new Error("boom");
    const err = mapLoginError(raw);
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.cause).toBe(raw);
  });
});
