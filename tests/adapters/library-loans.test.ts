import { describe, expect, it } from "vitest";
import {
  calendarDaysBetween,
  extractAutoForm,
  loginDiscover,
  parseLoansResponse,
  parseSeatBookingsHtml,
} from "../../src/core/adapters/library.adapter.js";

const loan = (over: Record<string, string> = {}) => ({
  title: "测试书名 / 某某著",
  author: "某某",
  callnumber: "TP3 X1",
  mainlocationname: "文科馆",
  secondarylocationname: "文科馆（二层）  大型文献专藏",
  itembarcode: "C00000001",
  loandate: "20261118",
  duedate: "20261125",
  duehour: "2359",
  renew: "Y",
  maxrenewdate: "20270630",
  loanstatus: "正常",
  ...over,
});
const ok = (list: unknown[], more = "N") => ({
  code: 200,
  msg: "请求成功",
  data: { status: "ok", "reply-code": "0000", data: { loans: { loan: list, showmore: [more] } } },
});
const NOW = new Date(2026, 10, 23, 13, 0); // 本地 2026-11-23

describe("parseLoansResponse（真实响应形态，数据为虚构）", () => {
  it("在借：日期格式化、剩余天数按本地日历日、可续借", () => {
    const { items, more } = parseLoansResponse(ok([loan()]), NOW);
    expect(more).toBe(false);
    expect(items[0]).toMatchObject({
      due_date: "2026-11-25",
      due_time: "23:59",
      loan_date: "2026-11-18",
      days_left: 2,
      overdue: false,
      renewable: true,
      max_renew_date: "2027-06-30",
      location: "文科馆（二层） 大型文献专藏",
    });
  });
  it("逾期为负数并标 overdue；showmore=Y 表示还有下一页", () => {
    const { items, more } = parseLoansResponse(
      ok([loan({ duedate: "20261120", renew: "N" })], "Y"),
      NOW,
    );
    expect(items[0]).toMatchObject({ days_left: -3, overdue: true, renewable: false });
    expect(more).toBe(true);
  });
  it("历史记录有 returndate 时不算剩余天数", () => {
    const { items } = parseLoansResponse(
      ok([loan({ duedate: "20261001", returndate: "20261020" })]),
      NOW,
    );
    expect(items[0]).toMatchObject({ return_date: "2026-10-20", days_left: null, overdue: false });
  });
  it("访客 JWT（读者ID无效）与会话缺失（code -1）→ AUTH_EXPIRED", () => {
    const guest = {
      code: 200,
      data: { status: "failed", "reply-text": "读者ID无效", data: { loans: { loan: [] } } },
    };
    expect(() => parseLoansResponse(guest)).toThrow(/读者ID无效/);
    try {
      parseLoansResponse({ code: -1, msg: "未登录", data: null });
    } catch (e) {
      expect((e as { code: string }).code).toBe("AUTH_EXPIRED");
    }
  });
  it("结构不对 → UPSTREAM_CHANGED", () => {
    expect(() => parseLoansResponse("<html>")).toThrow(/异常/);
  });
});

describe("calendarDaysBetween", () => {
  it("23:59 前后都按日历日（不受时刻影响）", () => {
    expect(calendarDaysBetween(new Date(2026, 10, 23, 0, 1), "2026-11-24")).toBe(1);
    expect(calendarDaysBetween(new Date(2026, 10, 23, 23, 59), "2026-11-24")).toBe(1);
    expect(calendarDaysBetween(new Date(2026, 11, 31), "2027-01-01")).toBe(1);
  });
});

describe("extractAutoForm", () => {
  it("取 Shibboleth 表单全部字段（含无 value 的）并解析相对 action、实体", () => {
    const html = `<form name="form1" action="/idp/profile/SAML2/POST/SSO?execution=e1s1" method="post">
      <input type="hidden" name="csrf_token" value="_abc" />
      <input name="shib_idp_ls_supported" type="hidden" />
      <input name="_eventId_proceed" type="hidden" /><input type="submit" value="Continue" /></form>`;
    expect(extractAutoForm(html, "https://idp.tsinghua.edu.cn/idp/profile/SAML2/POST/SSO")).toEqual(
      {
        action: "https://idp.tsinghua.edu.cn/idp/profile/SAML2/POST/SSO?execution=e1s1",
        fields: [
          ["csrf_token", "_abc"],
          ["shib_idp_ls_supported", ""],
          ["_eventId_proceed", ""],
        ],
      },
    );
    const saml = `<form action="https&#x3a;&#x2f;&#x2f;discover.lib.tsinghua.edu.cn&#x2f;samlsp&#x2f;saml&#x2f;SSO" method="post"><input type="hidden" name="SAMLResponse" value="PD94&#x3d;"/></form>`;
    expect(extractAutoForm(saml, "https://idp.tsinghua.edu.cn/")).toEqual({
      action: "https://discover.lib.tsinghua.edu.cn/samlsp/saml/SSO",
      fields: [["SAMLResponse", "PD94="]],
    });
  });
});

describe("parseSeatBookingsHtml", () => {
  const page = (rows: string) => `<table><thead><tr>
    <!-- <th><input type="checkbox"/></th> --><th>预约号</th><th>预约空间</th><th>开始时间</th><th>结束时间</th><th>当前状态</th><th>预约目的</th><th>操作</th>
    </tr></thead><tbody>${rows}</tbody></table>`;
  it("按表头定列；被注释掉的复选框列不会让列错位", () => {
    const html = page(`<tr><!-- <td><input type="checkbox" value="1" /></td> -->
      <td>202611210001</td><td> 文科图书馆-三层-C区:F3C001 </td><td>2026-11-21 09:37:43</td>
      <td>2026-11-21 21:59:59</td><td id="status_1"> 已使用 </td><td></td><td><a>查看</a></td></tr>`);
    expect(parseSeatBookingsHtml(html)).toEqual([
      {
        id: "202611210001",
        space: "文科图书馆-三层-C区:F3C001",
        start: "2026-11-21 09:37:43",
        end: "2026-11-21 21:59:59",
        status: "已使用",
      },
    ]);
  });
  it("没有 tbody（未进入用户态，被重定向回首页）→ null", () => {
    expect(parseSeatBookingsHtml("<html>首页</html>")).toBeNull();
    expect(parseSeatBookingsHtml(page(""))).toEqual([]);
  });
});

describe("loginDiscover（模拟整条 SAML 链）", () => {
  const res = (url: string, body: string) => {
    const r = new Response(body, { status: 200 });
    Object.defineProperty(r, "url", { value: url });
    return r;
  };
  const header = `eyJhbGciOiJIUzI1NiJ9`;
  const userJwt = `${header}.${Buffer.from(JSON.stringify({ user: "u" })).toString("base64url")}.sig`;
  const chain = (idPage: string) => (input: string | URL | Request, init?: RequestInit) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (u.includes("/samlsp/redirectLogin"))
      return Promise.resolve(
        res(
          "https://discover.lib.tsinghua.edu.cn/samlsp/user.html",
          `<form action="https://idp.tsinghua.edu.cn/idp/profile/SAML2/POST/SSO" method="post"><input type="hidden" name="SAMLRequest" value="x"/></form>`,
        ),
      );
    if (u.endsWith("/SAML2/POST/SSO") && init?.method === "POST")
      return Promise.resolve(
        res("https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/f284/1", idPage),
      );
    if (u.endsWith("/checkSingle"))
      return Promise.resolve(
        res(
          u,
          `<a href="https://idp.tsinghua.edu.cn/idp/Authn/External/info?ticket=ST-1">直接跳转</a>`,
        ),
      );
    if (u.includes("/Authn/External/info"))
      return Promise.resolve(
        res(
          "https://idp.tsinghua.edu.cn/idp/profile/SAML2/POST/SSO?execution=e1s2",
          `<form action="https://discover.lib.tsinghua.edu.cn/samlsp/saml/SSO" method="post"><input type="hidden" name="SAMLResponse" value="y"/></form>`,
        ),
      );
    if (u.endsWith("/samlsp/saml/SSO"))
      return Promise.resolve(
        res(
          "https://discover.lib.tsinghua.edu.cn/transition?targetUrl=x&ticket=DT-9",
          "<div id=app>",
        ),
      );
    if (u.includes("/primo/samlTicket?ticket=DT-9"))
      return Promise.resolve(
        res(u, JSON.stringify({ code: 200, msg: "请求成功", data: { jwt: `"${userJwt}"` } })),
      );
    return Promise.reject(new Error(`unexpected ${u}`));
  };

  it("信任设备免密 → 拿到 samlTicket 里的用户级 JWT（去掉引号）", async () => {
    await expect(
      loginDiscover({
        fetch: chain('<form action="/do/off/ui/auth/login/checkSingle">'),
        fingerPrint: "fp",
      }),
    ).resolves.toBe(userJwt);
  });
  it("id 要求输密码（会话过期）→ AUTH_EXPIRED，不去猜", async () => {
    await expect(
      loginDiscover({ fetch: chain('<input id="i_user">'), fingerPrint: "fp" }),
    ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });
});
