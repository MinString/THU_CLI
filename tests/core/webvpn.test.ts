import { describe, expect, it } from "vitest";
import {
  KNOWN_HOST_KEYS,
  WEBVPN_HOST,
  WEBVPN_JXRL_PREFIX,
  WEBVPN_ROAMING_URL,
  establishWebVpnSession,
  fetchScheduleViaWebVpn,
  parseIdLoginPage,
  toWebVpnUrl,
} from "../../src/core/auth/webvpn.js";

const LOGIN_HTML = `
<html><body>
<form method="post" action="/do/off/ui/auth/login/check" id="theform">
  <input name="i_user" type="text">
  <input name="i_pass" type="hidden">
  <input name="singleLogin" type="checkbox">
  <input name="fingerPrint" type="hidden">
</form>
<form action="/f/common/public/locale/change">
  <input name="locale">
</form>
<span id="sm2publicKey">04af5eb3f7afa4ce344e91587529e490087de8747942aa2d031bd331e8095ca4974c3a1f1987db52083013f885059129ad25103dfd962140885dcb112bf828b84f</span>
</body></html>`;

/** 记录调用的 mock fetch。 */
function mockFetch(handlers: {
  onEntry?: () => string;
  onPost?: () => { body: string; ok: boolean };
}) {
  const calls: { url: string; method: string }[] = [];
  const state = { ticket: null as string | null };
  const fetch = async (url: string | URL | Request, _init?: RequestInit): Promise<Response> => {
    const urlText = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    calls.push({ url: urlText, method: _init?.method ?? "GET" });
    if (urlText === `${WEBVPN_HOST}/login` && (_init?.method ?? "GET") === "GET") {
      return new Response(handlers.onEntry?.() ?? LOGIN_HTML, { status: 200 });
    }
    if (urlText.includes("login/check")) {
      const result = handlers.onPost?.() ?? { body: "<html>ok</html>", ok: true };
      if (result.ok) state.ticket = "ticket-abc";
      return new Response(result.body, { status: 200 });
    }
    return new Response("", { status: 200 });
  };
  return { fetch: fetch, calls, state };
}

describe("parseIdLoginPage", () => {
  it("提取 SM2 公钥与含 i_user 的表单 action", () => {
    const parsed = parseIdLoginPage(LOGIN_HTML);
    expect(parsed.publicKey).toBe(
      "04af5eb3f7afa4ce344e91587529e490087de8747942aa2d031bd331e8095ca4974c3a1f1987db52083013f885059129ad25103dfd962140885dcb112bf828b84f",
    );
    expect(parsed.action).toBe("/do/off/ui/auth/login/check");
  });

  it("缺少公钥时返回空串（由调用方报错）", () => {
    expect(parseIdLoginPage("<html></html>").publicKey).toBe("");
  });

  it("忽略语言切换表单（不带 i_user）", () => {
    expect(parseIdLoginPage(LOGIN_HTML).action).not.toContain("locale");
  });
});

describe("establishWebVpnSession", () => {
  it("成功：先 GET 登录页，再 POST check，最终拿到 ticket", async () => {
    const { fetch, calls, state } = mockFetch({});
    const result = await establishWebVpnSession({
      fetch,
      username: "2026000001",
      password: "pw",
      fingerPrint: "fp",
      getCookie: (host, name) =>
        host === "webvpn.tsinghua.edu.cn" && name === "wengine_vpn_ticket"
          ? state.ticket
          : undefined,
    });
    expect(result).toMatchObject({ established: true, ticket: "ticket-abc" });
    expect(calls[0]?.url).toBe(`${WEBVPN_HOST}/login`);
    expect(calls.some((c) => c.url.includes("login/check") && c.method === "POST")).toBe(true);
  });

  it("登录页没有 i_user → UPSTREAM_CHANGED", async () => {
    const { fetch } = mockFetch({ onEntry: () => "<html>changed</html>" });
    await expect(
      establishWebVpnSession({
        fetch,
        username: "u",
        password: "p",
        fingerPrint: "fp",
        getCookie: () => undefined,
      }),
    ).rejects.toMatchObject({ code: "UPSTREAM_CHANGED" });
  });

  it("响应含二次认证 → AUTH_REQUIRED（提示在浏览器完成）", async () => {
    const { fetch } = mockFetch({ onPost: () => ({ body: "<html>二次认证</html>", ok: false }) });
    await expect(
      establishWebVpnSession({
        fetch,
        username: "u",
        password: "p",
        fingerPrint: "fp",
        getCookie: () => undefined,
      }),
    ).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      hint: expect.stringContaining("浏览器") as string,
    });
  });

  it("密码错误（c_note 多次出现）→ INVALID_ARGS", async () => {
    const note = '$("#c_note").show();';
    const { fetch } = mockFetch({ onPost: () => ({ body: note.repeat(5), ok: false }) });
    await expect(
      establishWebVpnSession({
        fetch,
        username: "u",
        password: "bad",
        fingerPrint: "fp",
        getCookie: () => undefined,
      }),
    ).rejects.toMatchObject({ code: "INVALID_ARGS" });
  });

  it("没有 ticket → established=false（不抛错）", async () => {
    const { fetch } = mockFetch({});
    const result = await establishWebVpnSession({
      fetch,
      username: "u",
      password: "p",
      fingerPrint: "fp",
      getCookie: () => undefined,
    });
    expect(result.established).toBe(false);
  });
});

describe("toWebVpnUrl", () => {
  it("已知 host → 生成反代 URL（保留路径与查询）", () => {
    const out = toWebVpnUrl("https://zhjw.cic.tsinghua.edu.cn/portal3rd.do?m=bks_yjkbSearch");
    expect(
      out.startsWith(`${WEBVPN_HOST}/https/${KNOWN_HOST_KEYS["zhjw.cic.tsinghua.edu.cn"]}`),
    ).toBe(true);
    expect(out).toContain("/portal3rd.do?m=bks_yjkbSearch");
  });

  it("http 站点用 /http/ 前缀", () => {
    expect(toWebVpnUrl("http://zhjw.cic.tsinghua.edu.cn/x")).toContain(`${WEBVPN_HOST}/http/`);
  });

  it("未收录 host → INVALID_ARGS 并提示如何补", () => {
    expect(() => toWebVpnUrl("https://unknown.example.com/x")).toThrowError(
      expect.objectContaining({
        code: "INVALID_ARGS",
        hint: expect.stringContaining("KNOWN_HOST_KEYS") as string,
      }),
    );
  });

  it("非法 URL → INVALID_ARGS", () => {
    expect(() => toWebVpnUrl("not-a-url")).toThrowError(
      expect.objectContaining({ code: "INVALID_ARGS" }),
    );
  });
});

describe("fetchScheduleViaWebVpn（教务漫游）", () => {
  const ROAM_JSON = JSON.stringify({
    object: {
      roamingurl: "https://zhjw.cic.tsinghua.edu.cn/portal3rd.do?m=bks_yjkbSearch&amp;x=1",
    },
  });
  const JXRL = `m([{"nq":"2026-09-14","kssj":"08:00","jssj":"09:35","nr":"高代","dd":"二教401","fl":"上课"}])`;

  function mockFetch(responses: Map<string, string>) {
    const fetch = async (url: string | URL | Request, _init?: RequestInit): Promise<Response> => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      const body = responses.get(u) ?? responses.get(u.split("?")[0] ?? u) ?? "";
      return new Response(body, { status: 200 });
    };
    return fetch;
  }

  it("漫游 → 抓 JSONP 成功", async () => {
    const responses = new Map<string, string>([
      [`${WEBVPN_ROAMING_URL}?yyfwid=TEST&machine=p`, ROAM_JSON],
      [`${WEBVPN_JXRL_PREFIX}20260901&p_end_date=20270301&jsoncallback=m`, JXRL],
    ]);
    const text = await fetchScheduleViaWebVpn({
      fetch: mockFetch(responses),
      semesterStart: "20260901",
      semesterEnd: "20270301",
      yyfwid: "TEST",
    });
    expect(text).toBe(JXRL);
  });

  it("漫游返回非 JSON（会话无效）→ AUTH_REQUIRED", async () => {
    const responses = new Map<string, string>([
      [`${WEBVPN_ROAMING_URL}?yyfwid=TEST&machine=p`, "<html>login</html>"],
    ]);
    await expect(
      fetchScheduleViaWebVpn({
        fetch: mockFetch(responses),
        semesterStart: "20260901",
        semesterEnd: "20270301",
        yyfwid: "TEST",
      }),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("教务超时页 → AUTH_REQUIRED（提示重新 login）", async () => {
    const responses = new Map<string, string>([
      [`${WEBVPN_ROAMING_URL}?yyfwid=TEST&machine=p`, ROAM_JSON],
      [
        `${WEBVPN_JXRL_PREFIX}20260901&p_end_date=20270301&jsoncallback=m`,
        "用户登陆超时或访问内容不存在",
      ],
    ]);
    await expect(
      fetchScheduleViaWebVpn({
        fetch: mockFetch(responses),
        semesterStart: "20260901",
        semesterEnd: "20270301",
        yyfwid: "TEST",
      }),
    ).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      hint: expect.stringContaining("webvpn login") as string,
    });
  });

  it("roamingurl 的 &amp; 被解码、且被转成反代 URL", async () => {
    const visited: string[] = [];
    const fetch = async (url: string | URL | Request): Promise<Response> => {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      visited.push(u);
      if (u.includes("onlineAppRedirect")) return new Response(ROAM_JSON, { status: 200 });
      return new Response("", { status: 200 });
    };
    await fetchScheduleViaWebVpn({
      fetch,
      semesterStart: "20260901",
      semesterEnd: "20270301",
      yyfwid: "TEST",
    });
    const roamVisit = visited.find((u) => u.includes("portal3rd"));
    expect(roamVisit).toBeDefined();
    expect(roamVisit).toContain("x=1"); // &amp; 已解码
    expect(roamVisit).toContain(WEBVPN_HOST); // 已转反代
  });
});
