import { describe, expect, it } from "vitest";
import {
  WEBVPN_HOST,
  WEBVPN_JXRL_PREFIX,
  WEBVPN_ROAMING_URL,
  establishWebVpnSession,
  fetchScheduleViaWebVpn,
  parseIdLoginPage,
  toWebVpnUrl,
  webVpnHostKey,
  decodeWebVpnHostKey,
  fromWebVpnUrl,
  unproxyText,
  createWebVpnFetch,
  ensureWebVpnSession,
  roamZhjwViaWebVpn,
  probeWebVpnSession,
  fetchPortalScheduleHtmlViaWebVpn,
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
      out.startsWith(`${WEBVPN_HOST}/https/${webVpnHostKey("zhjw.cic.tsinghua.edu.cn")}`),
    ).toBe(true);
    expect(out).toContain("/portal3rd.do?m=bks_yjkbSearch");
  });

  it("http 站点用 /http/ 前缀", () => {
    expect(toWebVpnUrl("http://zhjw.cic.tsinghua.edu.cn/x")).toContain(`${WEBVPN_HOST}/http/`);
  });

  it("非校内域名 → INVALID_ARGS", () => {
    expect(() => toWebVpnUrl("https://unknown.example.com/x")).toThrowError(
      expect.objectContaining({ code: "INVALID_ARGS" }),
    );
  });

  it("带端口：/https-8443/<key>/", () => {
    expect(toWebVpnUrl("https://seat.lib.tsinghua.edu.cn:8443/a")).toBe(
      `${WEBVPN_HOST}/https-8443/${webVpnHostKey("seat.lib.tsinghua.edu.cn")}/a`,
    );
  });

  it("已经是 WebVPN 地址 → 原样返回", () => {
    const u = `${WEBVPN_HOST}/https/${webVpnHostKey("info.tsinghua.edu.cn")}/x`;
    expect(toWebVpnUrl(u)).toBe(u);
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

describe("extractPortalCells（zhjw portal3rd JS 解析）", () => {
  // 真实页面结构（GBK 页面，这里直接用可读字符串模拟结构）
  const SAMPLE = `
    strHTML=""; strHTML1="";
    strHTML1 += "；吴烨"; strHTML1 += "；任选"; strHTML1 += "；前八周"; strHTML1 +="；三教3307";
    if(strHTML1 != "") { strHTML1 = "(" + strHTML1.substr(1) + ")"; }
    strHTML += "<a class='mainHref' href='js.vjsKcbBs.do?m=showToXs&p_id=x'> ";
    strHTML += '<span onmouseover="return overlib(1);">环境物联网与大数据';
    strHTML += "</span>"; strHTML += "</a>";
    document.getElementById('a6_2').innerHTML += strHTML+"<br>";
    strHTML=""; strHTML1="";
    strHTML1 += "；董汀"; strHTML1 += "；任选"; strHTML1 += "；8周"; strHTML1 +="；六教6C300";
    strHTML += '<span onmouseover="return overlib(2);">形势与政策（1）-秋';
    document.getElementById('a4_6').innerHTML += strHTML+"<br>";
    strHTML=""; strHTML1="";
    strHTML1 += "；董汀"; strHTML1 += "；任选"; strHTML1 += "；1-7周"; strHTML1 +="；雨课堂";
    strHTML += '<span onmouseover="return overlib(3);">形势与政策（1）-秋';
    document.getElementById('a4_6').innerHTML += strHTML+"<br>";
  `;

  it("解析格子与 4 字段记录", async () => {
    const { extractPortalCells } = await import("../../src/core/auth/zhjw-roam.js");
    const cells = extractPortalCells(SAMPLE);
    expect(cells).toHaveLength(2);
    const a62 = cells.find((c) => c.period === 6 && c.weekday === 2);
    expect(a62?.entries[0]).toMatchObject({
      teacher: "吴烨",
      nature: "任选",
      weeks: "前八周",
      location: "三教3307",
    });
    // 同格子两条记录（a4_6 出现两次）
    const a46 = cells.find((c) => c.period === 4 && c.weekday === 6);
    expect(a46?.entries).toHaveLength(2);
  });

  it("课程名从 span 提取", async () => {
    const { extractPortalCells } = await import("../../src/core/auth/zhjw-roam.js");
    const cells = extractPortalCells(SAMPLE);
    const a62 = cells.find((c) => c.period === 6 && c.weekday === 2);
    expect(a62?.entries[0]?.course_name).toContain("环境物联网");
  });

  it("无课格子不出现在结果里", async () => {
    const { extractPortalCells } = await import("../../src/core/auth/zhjw-roam.js");
    const cells = extractPortalCells("<div>no data</div>");
    expect(cells).toEqual([]);
  });
});

describe("parseReportHtml + summarizeGrades（成绩单）", () => {
  const REPORT_HTML = `
    <table cellspacing=1>
      <tr><th>序号</th><th>课程号</th><th>课序号</th><th>课程名</th><th>教师</th><th>学分</th><th>成绩</th><th>等级</th><th>绩点</th><th>绩点2</th><th>学期</th><th>考试性质</th><th>补考</th><th>备注</th></tr>
      <tr>
        <td>1</td><td>CAL1001</td><td>0</td><td>高等线性代数(1)</td><td>张友金</td><td>4.0</td>
        <td>95</td><td>A+</td><td>4.0</td><td>4.0</td>
        <td>2026-2027-1</td><td>必修</td><td></td><td></td>
      </tr>
      <tr>
        <td>2</td><td>MAT1002</td><td>0</td><td>数学分析(1)</td><td>张</td><td>6.0</td>
        <td>88</td><td>A-</td><td>3.8</td><td>3.8</td>
        <td>2026-2027-1</td><td>必修</td><td></td><td></td>
      </tr>
      <tr>
        <td>3</td><td>WRI1003</td><td>0</td><td>写作与沟通</td><td>邓耿</td><td>2.0</td>
        <td>92</td><td>A</td><td>4.0</td><td>4.0</td>
        <td>2026-2027-1</td><td>必修</td><td></td><td></td>
      </tr>
    </table>`;

  it("解析成绩行（name/credit/grade/point/semester）", async () => {
    const { parseReportHtml } = await import("../../src/core/auth/zhjw-roam.js");
    const items = parseReportHtml(REPORT_HTML);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      course_name: "高等线性代数(1)",
      credit: 4.0,
      grade: "A+",
      point: 4.0,
      semester: "2026-2027-1",
    });
  });

  it("GPA 统计：按学分加权", async () => {
    const { parseReportHtml, summarizeGrades } = await import("../../src/core/auth/zhjw-roam.js");
    const items = parseReportHtml(REPORT_HTML);
    const s = summarizeGrades(items);
    // 加权 GPA = (4*4 + 6*3.8 + 2*4) / 12 = (16+22.8+8)/12 = 46.8/12 = 3.9
    expect(s.overall_gpa).toBe(3.9);
    expect(s.overall_credits).toBe(12);
    expect(s.by_semester).toHaveLength(1);
    expect(s.by_semester[0]?.semester).toBe("2026-2027-1");
  });

  it("空表格 / 无 cellspacing 返回空数组", async () => {
    const { parseReportHtml } = await import("../../src/core/auth/zhjw-roam.js");
    expect(parseReportHtml("<html>登录超时</html>")).toEqual([]);
    expect(parseReportHtml("<table><tr><td>x</td></tr></table>")).toEqual([]);
  });

  it("多学期分组", async () => {
    const { summarizeGrades } = await import("../../src/core/auth/zhjw-roam.js");
    const items = [
      { course_name: "a", credit: 3, grade: "A", point: 4, semester: "2026-2027-1" },
      { course_name: "b", credit: 2, grade: "B", point: 3, semester: "2025-2026-2" },
    ];
    const s = summarizeGrades(items);
    expect(s.by_semester).toHaveLength(2);
    expect(s.by_semester[0]?.semester).toBe("2026-2027-1"); // 新学期在前
  });
});

describe("hostKey 算法（AES-128-CFB）", () => {
  it("与 thu-info-app HOST_MAP 的已知值一致", () => {
    expect(webVpnHostKey("zhjw.cic.tsinghua.edu.cn")).toBe(
      "77726476706e69737468656265737421eaff4b8b69336153301c9aa596522b20bc86e6e559a9b290",
    );
    expect(webVpnHostKey("info.tsinghua.edu.cn")).toBe(
      "77726476706e69737468656265737421f9f9479369247b59700f81b9991b2631506205de",
    );
    expect(webVpnHostKey("id.tsinghua.edu.cn")).toBe(
      "77726476706e69737468656265737421f9f30f8834396657761d88e29d51367bcfe7",
    );
  });

  it("可逆；乱串返回 null", () => {
    for (const h of [
      "card.tsinghua.edu.cn",
      "m.myhome.tsinghua.edu.cn",
      "discover.lib.tsinghua.edu.cn",
    ])
      expect(decodeWebVpnHostKey(webVpnHostKey(h))).toBe(h);
    expect(decodeWebVpnHostKey("deadbeef")).toBeNull();
    expect(decodeWebVpnHostKey("00".repeat(40))).toBeNull();
  });
});

describe("fromWebVpnUrl / unproxyText", () => {
  it("反代 URL 还原（含端口、查询）", () => {
    const orig = "https://seat.lib.tsinghua.edu.cn:8443/api.php?x=1";
    expect(fromWebVpnUrl(toWebVpnUrl(orig))).toBe(orig);
    expect(fromWebVpnUrl("http://zhjw.cic.tsinghua.edu.cn/x")).toBeNull();
    expect(fromWebVpnUrl(`${WEBVPN_HOST}/login`)).toBeNull();
  });

  it("正文里绝对 / 相对反代地址都还原，其它不动", () => {
    const key = webVpnHostKey("card.tsinghua.edu.cn");
    const html = `<a href="/https/${key}/userindex?ticket=T1">x</a> 'https://webvpn.tsinghua.edu.cn/http/${key}/p' /https/zzz/`;
    expect(unproxyText(html)).toBe(
      `<a href="https://card.tsinghua.edu.cn/userindex?ticket=T1">x</a> 'http://card.tsinghua.edu.cn/p' /https/zzz/`,
    );
  });
});

describe("createWebVpnFetch", () => {
  it("校内请求改走反代，外部请求不动；响应 url / text 还原", async () => {
    const seen: string[] = [];
    const key = webVpnHostKey("m.myhome.tsinghua.edu.cn");
    const base = async (input: string | URL | Request): Promise<Response> => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seen.push(u);
      const r = new Response(`go /https/${key}/weixin/?ticket=abc`);
      Object.defineProperty(r, "url", { value: u });
      return r;
    };
    const f = createWebVpnFetch(base);
    const resp = await f("https://m.myhome.tsinghua.edu.cn/weixin/a.aspx?q=1");
    expect(seen[0]).toBe(`${WEBVPN_HOST}/https/${key}/weixin/a.aspx?q=1`);
    expect(resp.url).toBe("https://m.myhome.tsinghua.edu.cn/weixin/a.aspx?q=1");
    expect(await resp.clone().text()).toBe(
      "go https://m.myhome.tsinghua.edu.cn/weixin/?ticket=abc",
    );
    await f("https://example.com/x");
    expect(seen[1]).toBe("https://example.com/x");
  });
});

/** 模拟 WebVPN 的 OAuth + checkSingle 链（只关心 URL 落点）。 */
function vpnChain(opts: { ipChange?: boolean; neverSticks?: boolean } = {}) {
  const state = { vpnOk: false, posts: 0, roams: 0 };
  const CHECK_FORM = `<form action="/do/off/ui/auth/login/checkSingle" method="POST"></form>`;
  const res = (body: string, url: string) => {
    const r = new Response(body);
    Object.defineProperty(r, "url", { value: url });
    return r;
  };
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (u.includes("/login/checkSingle")) {
      state.posts++;
      return res(
        `<a href="https://oauth.tsinghua.edu.cn/thu-oauth/callback?sig=s&ticket=T">go</a>`,
        u,
      );
    }
    if (u.startsWith("https://oauth.tsinghua.edu.cn/thu-oauth/callback")) {
      if (opts.ipChange)
        return res("<title>清华大学WebVPN</title>", `${WEBVPN_HOST}/login?logoutByIpChange=true`);
      if (opts.neverSticks)
        return res(CHECK_FORM, "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/h/0");
      state.vpnOk = true;
      return res("<title>清华大学WebVPN</title>", `${WEBVPN_HOST}/`);
    }
    if (u === `${WEBVPN_HOST}/`) {
      return state.vpnOk
        ? res("<title>清华大学WebVPN</title>", u)
        : res(
            CHECK_FORM,
            "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/h/0?/thu-oauth/callback",
          );
    }
    if (u.startsWith(WEBVPN_ROAMING_URL)) {
      state.roams++;
      return state.vpnOk
        ? res(
            '{"object":{"roamingurl":"https://zhjw.cic.tsinghua.edu.cn/j_acegi_login.do?ticket=Z"}}',
            u,
          )
        : res(CHECK_FORM, "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/h/0");
    }
    return res("", u);
  };
  return { fetch, state };
}

describe("ensureWebVpnSession（免密建立）", () => {
  it("信任设备：checkSingle → oauth callback → WebVPN 首页，全程不要密码", async () => {
    const { fetch, state } = vpnChain();
    await ensureWebVpnSession({ fetch, device: { fingerPrint: "fp" } });
    expect(state.vpnOk).toBe(true);
    expect(state.posts).toBe(1);
  });

  it("logoutByIpChange → 明确报网络问题（exit 4），不报改版", async () => {
    const { fetch } = vpnChain({ ipChange: true });
    await expect(
      ensureWebVpnSession({ fetch, device: { fingerPrint: "fp" } }),
    ).rejects.toMatchObject({
      code: "NETWORK_OFF_CAMPUS",
      message: expect.stringContaining("IP") as unknown,
    });
  });
});

describe("ensureWebVpnSession（会话立即失效）", () => {
  it("checkSingle 一直成功却总被打回登录页 → 报 IP 不稳定，而不是笼统的重试超时", async () => {
    const { fetch, state } = vpnChain({ neverSticks: true });
    await expect(
      ensureWebVpnSession({ fetch, device: { fingerPrint: "fp" } }),
    ).rejects.toMatchObject({
      code: "NETWORK_OFF_CAMPUS",
      message: expect.stringContaining("立即失效") as unknown,
    });
    expect(state.posts).toBeGreaterThan(1);
  });
});

describe("roamZhjwViaWebVpn 自动恢复", () => {
  it("给了 device：WebVPN 会话失效时先免密重建再漫游", async () => {
    const { fetch, state } = vpnChain();
    await roamZhjwViaWebVpn(fetch, undefined, { fingerPrint: "fp" });
    expect(state.vpnOk).toBe(true);
    expect(state.roams).toBe(2);
  });

  it("没给 device：保持原行为，报 AUTH_REQUIRED", async () => {
    const { fetch } = vpnChain();
    await expect(roamZhjwViaWebVpn(fetch)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });
});

/**
 * 2026-11-25 校外实测链：WebVPN 会话有效，但 info 未登录 → onlineAppRedirect 403；
 * 反代内 roamingToApp 跳到**真实** id 的 checkSingle 表单，ticket 经反代交给 info 后落到 zhjw portal3rd。
 */
function portalChain() {
  const state = { infoOk: false, directCheck: 0, proxiedCheck: 0, roams: 0 };
  const infoKey = webVpnHostKey("info.tsinghua.edu.cn");
  const zhjwKey = webVpnHostKey("zhjw.cic.tsinghua.edu.cn");
  const res = (body: string, url: string, status = 200) => {
    const r = new Response(body, { status });
    Object.defineProperty(r, "url", { value: url });
    return r;
  };
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (u === `${WEBVPN_HOST}/`) return res("<title>清华大学WebVPN</title>", u);
    if (u.startsWith(WEBVPN_ROAMING_URL)) {
      state.roams++;
      return res("<title>403</title>", u, 403);
    }
    if (u === "https://id.tsinghua.edu.cn/do/off/ui/auth/login/checkSingle") {
      state.directCheck++;
      return res(
        `<a href="https://info.tsinghua.edu.cn/f/j_spring_security_thauth_roaming_entry?atOnce=atOnce&&ticket=T">go</a>`,
        u,
      );
    }
    if (u.includes("/login/checkSingle")) {
      state.proxiedCheck++;
      return res("", u, 405);
    }
    if (u.startsWith(`${WEBVPN_HOST}/https/${infoKey}/f/j_spring_security_thauth_roaming_entry`)) {
      state.infoOk = true;
      return res(
        "",
        `${WEBVPN_HOST}/http/${zhjwKey}/portal3rd.do?url=/portal3rd.do&m=bks_yjkbSearch`,
      );
    }
    if (u.startsWith(`${WEBVPN_HOST}/https/${infoKey}/f/info/portal_fg/teacher/roamingToApp`)) {
      return state.infoOk
        ? res("", `${WEBVPN_HOST}/http/${zhjwKey}/portal3rd.do?url=/portal3rd.do&m=bks_yjkbSearch`)
        : res(
            `<form action="/do/off/ui/auth/login/checkSingle" method="POST"></form>`,
            "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/abc",
          );
    }
    if (u.startsWith(`${WEBVPN_HOST}/http/${zhjwKey}/portal3rd.do`)) return res("KB-PAGE", u);
    return res("", u);
  };
  return { fetch, state };
}

describe("onlineAppRedirect 403 时走网页漫游", () => {
  it("checkSingle 直连真实 id（不走反代），ticket 经反代交给 info，落到 zhjw portal3rd", async () => {
    const { fetch, state } = portalChain();
    await roamZhjwViaWebVpn(fetch, undefined, { fingerPrint: "fp" });
    expect(state.directCheck).toBe(1);
    expect(state.proxiedCheck).toBe(0);
    expect(state.infoOk).toBe(true);
  });

  it("device 里混着 fetch 等字段（空教室传整个 params）也不会覆盖反代 fetch", async () => {
    const { fetch, state } = portalChain();
    const bogus = async () => new Response("wrong fetch");
    const device = { fingerPrint: "fp", fetch: bogus } as { fingerPrint: string };
    await roamZhjwViaWebVpn(fetch, undefined, device);
    expect(state.infoOk).toBe(true);
  });

  it("课表兜底：漫游后经反代取 portal3rd 课表页", async () => {
    const { fetch } = portalChain();
    const html = await fetchPortalScheduleHtmlViaWebVpn({ fetch, device: { fingerPrint: "fp" } });
    expect(html).toBe("KB-PAGE");
  });
});

describe("createWebVpnFetch directHosts", () => {
  it("directHosts 里的校内域名直连，其余校内域名照常走反代", async () => {
    const seen: string[] = [];
    const base = async (input: string | URL | Request): Promise<Response> => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seen.push(u);
      return new Response("");
    };
    const f = createWebVpnFetch(base, { directHosts: ["id.tsinghua.edu.cn"] });
    await f("https://id.tsinghua.edu.cn/do/off/ui/auth/login/checkSingle");
    await f("https://info.tsinghua.edu.cn/x");
    expect(seen[0]).toBe("https://id.tsinghua.edu.cn/do/off/ui/auth/login/checkSingle");
    expect(seen[1]).toBe(toWebVpnUrl("https://info.tsinghua.edu.cn/x"));
  });
});

describe("probeWebVpnSession", () => {
  const at =
    (url: string, body = "") =>
    async () => {
      const r = new Response(body);
      Object.defineProperty(r, "url", { value: url });
      return r;
    };
  it("停在 WebVPN 首页 → 有效", async () => {
    expect(await probeWebVpnSession(at(`${WEBVPN_HOST}/`, "<title>资源站点</title>"))).toBe(true);
  });
  it("被打回 /login 或 id 登录页 → 无效", async () => {
    expect(await probeWebVpnSession(at(`${WEBVPN_HOST}/login`))).toBe(false);
    expect(
      await probeWebVpnSession(
        at("https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/x", '<input name="i_user">'),
      ),
    ).toBe(false);
  });
});
