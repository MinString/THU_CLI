import { describe, expect, it } from "vitest";
import { classifyIdFormHtml } from "../../src/core/auth/status.js";

describe("classifyIdFormHtml（统一身份认证会话探测）", () => {
  it("信任设备免密表单 → valid", () => {
    expect(
      classifyIdFormHtml('<form action="/do/off/ui/auth/login/checkSingle" id="logined">'),
    ).toBe("valid");
  });
  it("密码登录表单 → expired", () => {
    expect(classifyIdFormHtml('<input id="i_user" name="i_user">')).toBe("expired");
  });
  it("其它页面 → unknown", () => {
    expect(classifyIdFormHtml("<html>维护中</html>")).toBe("unknown");
  });
});
