import { describe, expect, it } from "vitest";
import { normalizeSeatAreas, parseSeatEnvelope } from "../../src/core/adapters/life.adapter.js";
import { roamWithCheckSingle } from "../../src/core/auth/zhjw-roam.js";

describe("parseSeatEnvelope", () => {
  it("status=1 时取 data.list（真实形态：{status:1,msg:'获取区域信息',data:{list}}）", () => {
    expect(
      parseSeatEnvelope({ status: 1, msg: "获取区域信息", data: { list: [{ id: 35 }] } }),
    ).toEqual([{ id: 35 }]);
  });
  it("status≠1 或结构不对 → UPSTREAM_CHANGED", () => {
    expect(() => parseSeatEnvelope({ status: 0, msg: "未登录" })).toThrow(/未登录/);
    expect(() => parseSeatEnvelope("<html>")).toThrow();
  });
});

describe("normalizeSeatAreas", () => {
  it("剩余 = TotalCount - UnavailableSpace，不为负；isValid 映射为 open", () => {
    const r = normalizeSeatAreas("北馆(李文正馆)", "二层", [
      { id: 1, name: "A区", isValid: 1, TotalCount: 120, UnavailableSpace: 30 },
      { id: 2, name: "B区", isValid: 0, TotalCount: 10, UnavailableSpace: 12 },
    ]);
    expect(r).toEqual([
      {
        library: "北馆(李文正馆)",
        floor: "二层",
        area: "A区",
        total: 120,
        available: 90,
        open: true,
      },
      {
        library: "北馆(李文正馆)",
        floor: "二层",
        area: "B区",
        total: 10,
        available: 0,
        open: false,
      },
    ]);
  });
});

describe("roamWithCheckSingle 识别任意校内系统的 ticket 跳转", () => {
  it("http://seat.lib.tsinghua.edu.cn/?ticket=… 能被识别并完成漫游", async () => {
    const res = (url: string, body: string) => {
      const r = new Response(body, { status: 200 });
      Object.defineProperty(r, "url", { value: url });
      return r;
    };
    const calls: string[] = [];
    const fetch = (input: string | URL | Request, init?: RequestInit) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(`${init?.method ?? "GET"} ${u}`);
      if (u.includes("/login/form/")) {
        return Promise.resolve(res(u, '<form action="/do/off/ui/auth/login/checkSingle"></form>'));
      }
      if (u.endsWith("/checkSingle")) {
        return Promise.resolve(
          res(
            u,
            '登录成功。正在重定向到 <a href="http://seat.lib.tsinghua.edu.cn/?ticket=ST-1">直接跳转</a>',
          ),
        );
      }
      return Promise.resolve(res("https://seat.lib.tsinghua.edu.cn/home/web/f_second", "ok"));
    };
    const r = await roamWithCheckSingle({
      fetch,
      fingerPrint: "fp",
      targetUrl: "https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/ef84/0",
      isSolved: (u) => u.includes("seat.lib.tsinghua.edu.cn"),
    });
    expect(r.url).toContain("seat.lib.tsinghua.edu.cn");
    expect(calls.some((c) => c.includes("seat.lib.tsinghua.edu.cn/?ticket=ST-1"))).toBe(true);
  });
});

describe("normalizeSeatAreas 清理空白", () => {
  it("连续空白压成一个、首尾去掉（真实数据：'一层 '、'自动化技术、  计算机…'）", () => {
    const [a] = normalizeSeatAreas(" 西馆 ", "一层 ", [
      {
        id: 1,
        name: "自动化技术、  计算机科学图书借阅区  (西227)",
        isValid: 1,
        TotalCount: 1,
        UnavailableSpace: 0,
      },
    ]);
    expect(a).toMatchObject({
      library: "西馆",
      floor: "一层",
      area: "自动化技术、 计算机科学图书借阅区 (西227)",
    });
  });
});
