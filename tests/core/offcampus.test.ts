import { afterEach, describe, expect, it } from "vitest";
import { saveConfig } from "../../src/core/config.js";
import { requireCampus } from "../../src/core/network.js";
import { fetchGradesHtmlViaWebVpn, WEBVPN_REPORT_URL } from "../../src/core/auth/webvpn.js";
import { fetchCardBalance } from "../../src/core/adapters/life.adapter.js";

afterEach(() => {
  saveConfig({});
});

describe("requireCampus（校外只能在校园网用的功能）", () => {
  it("校内放行；校外报 NETWORK_OFF_CAMPUS（exit 4）并点名功能", async () => {
    saveConfig({ network_mode: "campus" });
    await expect(requireCampus("校园卡")).resolves.toBeUndefined();
    saveConfig({ network_mode: "webvpn" });
    await expect(requireCampus("校园卡")).rejects.toMatchObject({
      code: "NETWORK_OFF_CAMPUS",
      exitCode: 4,
      message: expect.stringContaining(
        "校园卡需要在校园网环境".replace("校园卡", "「校园卡」"),
      ) as unknown,
    });
  });
  it("校外时校园卡查询不发任何请求就失败", async () => {
    saveConfig({ network_mode: "webvpn" });
    let calls = 0;
    const fetch = () => {
      calls++;
      return Promise.reject(new Error("should not fetch"));
    };
    await expect(fetchCardBalance({ fetch, fingerPrint: "fp" })).rejects.toMatchObject({
      code: "NETWORK_OFF_CAMPUS",
    });
    expect(calls).toBe(0);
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
