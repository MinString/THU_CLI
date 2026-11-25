import { afterEach, describe, expect, it } from "vitest";
import { saveConfig } from "../../src/core/config.js";
import { fetchGradesHtmlViaWebVpn, WEBVPN_REPORT_URL } from "../../src/core/auth/webvpn.js";
import { cardRejection, fetchCardBalance } from "../../src/core/adapters/life.adapter.js";

afterEach(() => {
  saveConfig({});
});

describe("校外可直连的服务不再被拦", () => {
  it("校外时校园卡查询照常发请求（不再直接报 NETWORK_OFF_CAMPUS）", async () => {
    saveConfig({ network_mode: "webvpn" });
    let calls = 0;
    const fetch = () => {
      calls++;
      return Promise.reject(new Error("boom"));
    };
    await expect(fetchCardBalance({ fetch, fingerPrint: "fp" })).rejects.toThrow();
    expect(calls).toBeGreaterThan(0);
  });
});

describe("cardRejection", () => {
  it("明文失败信封 → 可重试的 UPSTREAM_TIMEOUT，带上游代码", () => {
    const err = cardRejection('{"message":"CORE70235","resultData":null,"success":false}');
    expect(err).toMatchObject({ code: "UPSTREAM_TIMEOUT", retryable: true });
    expect(err?.message).toContain("CORE70235");
  });
  it("加密信封 / 非 JSON / 成功响应 → null", () => {
    expect(cardRejection('{"success":false,"data":"cipher"}')).toBeNull();
    expect(cardRejection("cipher-text")).toBeNull();
    expect(cardRejection('{"success":true,"resultData":{}}')).toBeNull();
  });
});

describe("fetchGradesHtmlViaWebVpn", () => {
  const gbk = (s: string) => new Response(Buffer.from(s, "latin1"));
  it("先经 info 漫游，再取 zhjw 反代成绩页", async () => {
    const urls: string[] = [];
    const fetch = (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      urls.push(u);
      if (u.includes("onlineAppRedirect"))
        return Promise.resolve(
          new Response(
            JSON.stringify({
              object: { roamingurl: "https://zhjw.cic.tsinghua.edu.cn/portal3rd.do?m=x" },
            }),
          ),
        );
      if (u === WEBVPN_REPORT_URL)
        return Promise.resolve(gbk('<table id="table1" cellspacing="1"></table>'));
      return Promise.resolve(new Response("ok"));
    };
    const html = await fetchGradesHtmlViaWebVpn({ fetch });
    expect(html).toContain("cellspacing");
    expect(urls[0]).toContain("onlineAppRedirect");
    expect(urls).toContain(WEBVPN_REPORT_URL);
  });
  it("一直超时 → AUTH_REQUIRED，提示 webvpn login", async () => {
    const fetch = (input: string | URL | Request) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (u.includes("onlineAppRedirect"))
        return Promise.resolve(
          new Response(
            JSON.stringify({ object: { roamingurl: "https://zhjw.cic.tsinghua.edu.cn/a" } }),
          ),
        );
      return Promise.resolve(gbk("timeout"));
    };
    await expect(fetchGradesHtmlViaWebVpn({ fetch })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      hint: expect.stringContaining("webvpn login") as unknown,
    });
  });
});
