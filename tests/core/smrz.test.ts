import { describe, expect, it } from "vitest";
import { resolveCallbackUrl } from "../../src/core/auth/smrz.js";
import {
  extractSmrzParams,
  isCheckFailure,
  isCheckSuccess,
  runSmrzLogin,
} from "../../src/core/auth/smrz.js";
import { ThuError } from "../../src/core/errors.js";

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
      if (r.match(call)) return new Response(r.reply(), { status: r.status ?? 200 });
    }
    return new Response("{}", { status: 200 });
  };
  return { fetch, calls } as const;
}

const LOGIN_PAGE = `<html><input type="hidden" id="SMRZAppid" value="abc123"><input type="hidden" id="SMRZSeq" value="0"></html>`;
const is = (fragment: string) => (c: Call) => c.url.includes(fragment);
const noSleep = async () => undefined;

const OPTS = {
  loginPageUrl: "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/x/0",
  fingerPrint: "fp",
  fingerGenPrint: "fgp",
  fingerGenPrint3: "fgp3",
  deviceName: "thu-cli@test",
  renderQr: async () => undefined,
  log: () => undefined,
  sleep: noSleep,
};

describe("extractSmrzParams", () => {
  it("解析 SMRZAppid / SMRZSeq", () => {
    expect(extractSmrzParams(LOGIN_PAGE)).toEqual({ appId: "abc123", seq: "0" });
  });
  it("缺 SMRZAppid → UPSTREAM_CHANGED", () => {
    expect(() => extractSmrzParams("<html></html>")).toThrowError(ThuError);
  });
});

describe("check 响应判定", () => {
  it("object 为非空字符串即成功", () => {
    expect(isCheckSuccess({ result: "success", object: "https://id.tsinghua.edu.cn/cb" })).toBe(
      true,
    );
    expect(isCheckSuccess({ result: "success", object: "0" })).toBe(false);
    expect(isCheckSuccess({ result: "success", object: "" })).toBe(false);
    expect(isCheckSuccess({ result: "error" })).toBe(false);
  });
  it("msg 为认证失败即失败", () => {
    expect(isCheckFailure({ result: "success", msg: "认证失败，返回结果码", object: "500" })).toBe(
      true,
    );
    expect(isCheckFailure({ result: "success", msg: "等待" })).toBe(false);
  });
});

describe("runSmrzLogin 协议", () => {
  it("全流程：登录页 → 出码 → 轮询 → 成功回调", async () => {
    let polls = 0;
    const { fetch, calls } = mockFetch([
      { match: (c) => c.url.includes("/do/off/ui/auth/login/form/"), reply: () => LOGIN_PAGE },
      {
        match: is("/api/identity/identityVerification_for_login"),
        reply: () =>
          JSON.stringify({
            success: true,
            qrCode: "https://smrz.example/scan?token=t",
            bizSeq: "BIZ1",
          }),
      },
      {
        match: is("/api/identity/check"),
        reply: () => {
          polls += 1;
          return polls >= 2
            ? JSON.stringify({
                result: "success",
                msg: "ok",
                object: "https://id.tsinghua.edu.cn/callback?x=1",
              })
            : JSON.stringify({ result: "success", msg: "等待扫码中", object: 0 });
        },
      },
    ]);

    const rendered: string[] = [];
    const callbackUrl = await runSmrzLogin({
      ...OPTS,
      fetch,
      renderQr: async (content) => {
        rendered.push(content);
      },
    });

    expect(callbackUrl).toBe("https://id.tsinghua.edu.cn/callback?x=1");
    expect(rendered).toEqual(["https://smrz.example/scan?token=t"]); // QR 内容原样给渲染器
    const check = calls.find((c) => c.url.includes("/api/identity/check"));
    expect(check?.body).toContain("bizSeq=BIZ1");
    expect(check?.body).toContain("singleLogin_SMRZ=true");
    expect(check?.body).toContain("fingerPrint=fp");
  });

  it("实名认证失败（返回结果码）→ AUTH_REQUIRED 且含原因", async () => {
    const { fetch } = mockFetch([
      { match: (c) => c.url.includes("/do/off/ui/auth/login/form/"), reply: () => LOGIN_PAGE },
      {
        match: is("/api/identity/identityVerification_for_login"),
        reply: () => JSON.stringify({ success: true, qrCode: "q", bizSeq: "B" }),
      },
      {
        match: is("/api/identity/check"),
        reply: () =>
          JSON.stringify({ result: "success", msg: "认证失败，返回结果码", object: "用户取消" }),
      },
    ]);
    await expect(runSmrzLogin({ ...OPTS, fetch })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      message: expect.stringContaining("用户取消"),
    });
  });

  it("二维码接口返回 HTML（未绑定实名）→ UPSTREAM_CHANGED", async () => {
    const { fetch } = mockFetch([
      { match: (c) => c.url.includes("/do/off/ui/auth/login/form/"), reply: () => LOGIN_PAGE },
      {
        match: is("/api/identity/identityVerification_for_login"),
        reply: () => "<html>login</html>",
      },
    ]);
    await expect(runSmrzLogin({ ...OPTS, fetch })).rejects.toMatchObject({
      code: "UPSTREAM_CHANGED",
    });
  });

  it("二维码接口 success=false → AUTH_REQUIRED 引导绑定", async () => {
    const { fetch } = mockFetch([
      { match: (c) => c.url.includes("/do/off/ui/auth/login/form/"), reply: () => LOGIN_PAGE },
      {
        match: is("/api/identity/identityVerification_for_login"),
        reply: () => JSON.stringify({ success: false, msg: "未绑定" }),
      },
    ]);
    await expect(runSmrzLogin({ ...OPTS, fetch })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      message: expect.stringContaining("未绑定"),
    });
  });

  it("轮询 120 次无确认 → 超时错误", async () => {
    const { fetch } = mockFetch([
      { match: (c) => c.url.includes("/do/off/ui/auth/login/form/"), reply: () => LOGIN_PAGE },
      {
        match: is("/api/identity/identityVerification_for_login"),
        reply: () => JSON.stringify({ success: true, qrCode: "q", bizSeq: "B" }),
      },
      {
        match: is("/api/identity/check"),
        reply: () => JSON.stringify({ result: "success", msg: "等待", object: 0 }),
      },
    ]);
    await expect(runSmrzLogin({ ...OPTS, fetch })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      message: expect.stringContaining("超时"),
    });
  });
});

describe("resolveCallbackUrl", () => {
  it("相对路径补成 id 域绝对地址；绝对地址与实体原样还原", () => {
    expect(resolveCallbackUrl("/do/off/ui/auth/login/smrz/callback?ticket=T&a=1")).toBe(
      "https://id.tsinghua.edu.cn/do/off/ui/auth/login/smrz/callback?ticket=T&a=1",
    );
    expect(resolveCallbackUrl("do/x?t=1")).toBe("https://id.tsinghua.edu.cn/do/x?t=1");
    expect(resolveCallbackUrl(' "https://id.tsinghua.edu.cn/a?x=1&amp;y=2" ')).toBe(
      "https://id.tsinghua.edu.cn/a?x=1&y=2",
    );
  });
});

describe("extractSmrzParams 已登录页", () => {
  it("免密页不报改版，而是 AUTH_REQUIRED", async () => {
    const { extractSmrzParams } = await import("../../src/core/auth/smrz.js");
    expect(() => extractSmrzParams('<form action="/do/off/ui/auth/login/checkSingle">')).toThrow(
      /仍有效/,
    );
  });
});
