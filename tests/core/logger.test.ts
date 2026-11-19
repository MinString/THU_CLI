import { describe, expect, it } from "vitest";
import { redact } from "../../src/core/logger.js";

describe("日志脱敏（DESIGN.md 第六节安全原则）", () => {
  it("过滤 Cookie / Authorization 头", () => {
    const out = redact("Cookie: JSESSIONID=abc123; path=/ Authorization: Bearer xyz");
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("Bearer xyz");
    expect(out).toContain("Cookie=<redacted>");
    expect(out).toContain("Authorization=<redacted>");
  });

  it("过滤 JSON 形态与表单形态的 password 字段", () => {
    expect(redact('body {"password":"my-secret"}')).not.toContain("my-secret");
    expect(redact("i_pass=encryptedblob")).not.toContain("encryptedblob");
  });

  it("过滤 10 位学号", () => {
    const out = redact("user 2026000001 logged in");
    expect(out).not.toContain("2026000001");
    expect(out).toContain("<student-id>");
  });

  it("普通文本不受影响", () => {
    expect(redact("course 高等线性代数 deadline 2026-11-20")).toBe(
      "course 高等线性代数 deadline 2026-11-20",
    );
  });
});
