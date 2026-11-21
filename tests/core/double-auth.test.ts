import { describe, expect, it } from "vitest";
import {
  DOUBLE_AUTH_URL,
  SAVE_FINGER_URL,
  maskPhone,
  runDoubleAuth,
  type DoubleAuthApproaches,
  ResendCodeSignal,
  type DoubleAuthIO,
} from "../../src/core/auth/double-auth.js";
import { ThuError } from "../../src/core/errors.js";
import { availableMethods, buildMenu } from "../../src/cli/interactive-2fa.js";
interface Call {
  url: string;
  body?: string | undefined;
}

function mockFetch(
  responses: { match: (c: Call) => boolean; status?: number; reply: () => string }[],
) {
  const calls: Call[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const urlText = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    const body = init?.body;
    const bodyText =
      typeof body === "string"
        ? body
        : body instanceof URLSearchParams
          ? body.toString()
          : undefined;
    const call: Call = { url: urlText, body: bodyText };
    calls.push(call);
    for (const r of responses) {
      if (r.match(call)) {
        return new Response(r.reply(), { status: r.status ?? 200 });
      }
    }
    return new Response("{}", { status: 200 });
  };

  return { fetch, calls } as const;
}

const seq =
  (url: string, action: string): ((c: Call) => boolean) =>
  (c) =>
    c.url === url && (c.body ?? "").includes(`action=${action}`);

function fakeIO(overrides?: Partial<DoubleAuthIO>): DoubleAuthIO {
  return {
    pickMethod: async () => "mobile",
    enterCode: async () => "123456",
    confirmTrustDevice: async () => false,
    deviceName: () => "thu-cli@test",
    log: () => undefined,
    ...overrides,
  };
}

const HAPPY_FINAL_HTML =
  '<html><a href="https://learn.tsinghua.edu.cn/?ticket=TICKET123">go</a></html>';

describe("runDoubleAuth 协议（逆向自 thu-info-lib）", () => {
  it("mobile 全流程：FIND → SEND_CODE(mobile) → VERITY_CODE → 最终 HTML", async () => {
    const { fetch, calls } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: true, phone: "13812341234", hasTotp: true },
          }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "SEND_CODE"),
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "VERITY_CODE"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { redirectUrl: "/do/off/ui/auth/next?ticket=x" },
          }),
      },
      {
        match: (c) => c.url.startsWith("https://id.tsinghua.edu.cn/do/off/ui/auth/next"),
        reply: () => HAPPY_FINAL_HTML,
      },
    ]);

    const html = await runDoubleAuth({ fetch, io: fakeIO(), fingerPrint: "fp123" });
    expect(html).toBe(HAPPY_FINAL_HTML);

    const send = calls.find((c) => (c.body ?? "").includes("action=SEND_CODE"));
    expect(send?.body).toContain("type=mobile");
    const verity = calls.find((c) => (c.body ?? "").includes("VERITY_CODE"));
    expect(verity?.body).toContain("vericode=123456");
    // 未确认信任设备 → 不应打 saveFinger
    expect(calls.some((c) => c.url === SAVE_FINGER_URL)).toBe(false);
  });

  it("totp 走 VERITY_TOTP_CODE", async () => {
    const { fetch, calls } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: null, hasTotp: true },
          }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "SEND_CODE"),
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "VERITY_TOTP_CODE"),
        reply: () =>
          JSON.stringify({ result: "success", msg: "", object: { redirectUrl: "/next" } }),
      },
      { match: (c) => c.url.endsWith("/next"), reply: () => HAPPY_FINAL_HTML },
    ]);

    await runDoubleAuth({
      fetch,
      io: fakeIO({ pickMethod: async () => "totp", enterCode: async () => "000000" }),
      fingerPrint: "fp",
    });
    expect(calls.some((c) => (c.body ?? "").includes("VERITY_TOTP_CODE"))).toBe(true);
    expect(
      calls.some((c) => (c.body ?? "").includes("VERITY_CODE") && !(c.body ?? "").includes("TOTP")),
    ).toBe(false);
  });

  it("确认信任设备 → saveFinger 上报 fingerprint/deviceName/radioVal", async () => {
    const { fetch, calls } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: "13800000000", hasTotp: false },
          }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "SEND_CODE"),
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "VERITY_CODE"),
        reply: () =>
          JSON.stringify({ result: "success", msg: "", object: { redirectUrl: "/next" } }),
      },
      {
        match: (c) => c.url === SAVE_FINGER_URL,
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
      { match: (c) => c.url.endsWith("/next"), reply: () => HAPPY_FINAL_HTML },
    ]);

    await runDoubleAuth({
      fetch,
      io: fakeIO({ confirmTrustDevice: async () => true }),
      fingerPrint: "FPXYZ",
    });
    const save = calls.find((c) => c.url === SAVE_FINGER_URL);
    expect(save?.body).toContain("fingerprint=FPXYZ");
    expect(save?.body).toContain("deviceName=thu-cli%40test");
    expect(save?.body).toContain("radioVal=%E6%98%AF"); // “是”
  });

  it("saveFinger 达到设备上限 → 仅提示不失败", async () => {
    const { fetch } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: "13800000000", hasTotp: false },
          }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "SEND_CODE"),
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "VERITY_CODE"),
        reply: () =>
          JSON.stringify({ result: "success", msg: "", object: { redirectUrl: "/next" } }),
      },
      {
        match: (c) => c.url === SAVE_FINGER_URL,
        reply: () => JSON.stringify({ result: "error", msg: "信任设备数量已达上限", object: null }),
      },
      { match: (c) => c.url.endsWith("/next"), reply: () => HAPPY_FINAL_HTML },
    ]);

    const logs: string[] = [];
    const html = await runDoubleAuth({
      fetch,
      io: fakeIO({ confirmTrustDevice: async () => true, log: (m) => logs.push(m) }),
      fingerPrint: "fp",
    });
    expect(html).toBe(HAPPY_FINAL_HTML);
    expect(logs.some((m) => m.includes("上限"))).toBe(true);
  });

  it("FIND_APPROACHES 失败 → AUTH_REQUIRED (exit 3)", async () => {
    const { fetch } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () => JSON.stringify({ result: "error", msg: "会话超时", object: null }),
      },
    ]);
    await expect(runDoubleAuth({ fetch, io: fakeIO(), fingerPrint: "fp" })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      exitCode: 3,
    });
  });

  it("用户取消选择 → AUTH_REQUIRED", async () => {
    const { fetch } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: "13800000000", hasTotp: false },
          }),
      },
    ]);
    await expect(
      runDoubleAuth({ fetch, io: fakeIO({ pickMethod: async () => null }), fingerPrint: "fp" }),
    ).rejects.toBeInstanceOf(ThuError);
  });

  it("验证码错误 → AUTH_REQUIRED 且消息含上游 msg", async () => {
    const { fetch } = mockFetch([
      {
        match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: "13800000000", hasTotp: false },
          }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "SEND_CODE"),
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
      {
        match: seq(DOUBLE_AUTH_URL, "VERITY_CODE"),
        reply: () => JSON.stringify({ result: "error", msg: "验证码不正确", object: null }),
      },
    ]);
    await expect(runDoubleAuth({ fetch, io: fakeIO(), fingerPrint: "fp" })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      message: expect.stringContaining("验证码不正确"),
    });
  });

  it("上游返回非 JSON → UPSTREAM_CHANGED (exit 7)", async () => {
    const { fetch } = mockFetch([
      { match: seq(DOUBLE_AUTH_URL, "FIND_APPROACHES"), reply: () => "<html>not json</html>" },
    ]);
    await expect(runDoubleAuth({ fetch, io: fakeIO(), fingerPrint: "fp" })).rejects.toMatchObject({
      code: "UPSTREAM_CHANGED",
      exitCode: 7,
    });
  });
});

describe("验证码重发（r 键）", () => {
  it("第一次要求重发 → 再输入正确码 → 成功；SEND_CODE 被调用两次", async () => {
    let sendCodeCount = 0;
    let enterCount = 0;
    const responses: { match: (c: Call) => boolean; reply: () => string }[] = [
      {
        match: (c) => (c.body ?? "").includes("FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: "13800000000", hasTotp: false },
          }),
      },
      {
        match: (c) => (c.body ?? "").includes("SEND_CODE"),
        reply: () => {
          sendCodeCount += 1;
          return JSON.stringify({ result: "success", msg: "", object: null });
        },
      },
      {
        match: (c) => (c.body ?? "").includes("VERITY_CODE"),
        reply: () =>
          JSON.stringify({ result: "success", msg: "", object: { redirectUrl: "/next" } }),
      },
      { match: (c) => c.url.endsWith("/next"), reply: () => "<html>ok</html>" },
    ];
    const { fetch } = mockFetch(responses);

    const io = fakeIO({
      enterCode: async () => {
        enterCount += 1;
        if (enterCount === 1) throw new ResendCodeSignal();
        return "654321";
      },
    });

    const html = await runDoubleAuth({ fetch, io, fingerPrint: "fp" });
    expect(html).toBe("<html>ok</html>");
    expect(sendCodeCount).toBe(2); // 首发 + 重发
    expect(enterCount).toBe(2);
  });

  it("一直要求重发超过上限 → AUTH_REQUIRED", async () => {
    const { fetch } = mockFetch([
      {
        match: (c) => (c.body ?? "").includes("FIND_APPROACHES"),
        reply: () =>
          JSON.stringify({
            result: "success",
            msg: "",
            object: { hasWeChatBool: false, phone: "13800000000", hasTotp: false },
          }),
      },
      {
        match: (c) => (c.body ?? "").includes("SEND_CODE"),
        reply: () => JSON.stringify({ result: "success", msg: "", object: null }),
      },
    ]);
    const io = fakeIO({
      enterCode: async () => {
        throw new ResendCodeSignal();
      },
    });
    await expect(runDoubleAuth({ fetch, io, fingerPrint: "fp" })).rejects.toBeInstanceOf(ThuError);
  });
});

describe("maskPhone", () => {
  it.each([
    ["13812341234", "138****1234"],
    ["123", "123"],
    [null, null],
  ])("%s → %s", (input, expected) => {
    expect(maskPhone(input)).toBe(expected);
  });
});

describe("终端菜单", () => {
  const full: DoubleAuthApproaches = { hasWeChat: true, phone: "13812341234", hasTotp: true };
  it("availableMethods 顺序 wechat→mobile→totp", () => {
    expect(availableMethods(full)).toEqual(["wechat", "mobile", "totp"]);
  });
  it("菜单包含脱敏手机号与放弃选项", () => {
    const menu = buildMenu(full);
    expect(menu).toContain("138****1234");
    expect(menu).toContain("q) 放弃登录");
  });
});
