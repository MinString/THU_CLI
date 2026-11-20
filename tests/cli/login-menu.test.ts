import { describe, expect, it } from "vitest";
import { buildLoginMenu, parseLoginChoice } from "../../src/cli/interactive-login.js";

describe("登录方式菜单", () => {
  it("无 passkey 时不显示选项 3，并提示 enroll", () => {
    const menu = buildLoginMenu(false, true);
    expect(menu).toContain("1) 账号密码登录");
    expect(menu).toContain("2) 实名认证登录");
    expect(menu).not.toContain("3) 无密码登录");
    expect(menu).toContain("thu auth passkey enroll");
  });

  it("有 passkey 时显示选项 3", () => {
    expect(buildLoginMenu(true, true)).toContain("3) 无密码登录");
  });

  it("选择解析：默认密码；3 仅在有 passkey 时有效", () => {
    expect(parseLoginChoice("", false)).toBe("password");
    expect(parseLoginChoice("1", true)).toBe("password");
    expect(parseLoginChoice("2", false)).toBe("smrz");
    expect(parseLoginChoice("3", true)).toBe("passkey");
    expect(parseLoginChoice("3", false)).toBeNull();
    expect(parseLoginChoice("q", true)).toBeNull();
    expect(parseLoginChoice("x", true)).toBeNull();
  });
});
