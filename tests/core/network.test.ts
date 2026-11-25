import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

// setup.ts 默认 THU_NETWORK_MODE=campus；这里要测 auto 探测本身
delete process.env.THU_NETWORK_MODE;
import { ThuError } from "../../src/core/errors.js";
import {
  classifyNetworkError,
  isNetworkError,
  isOffCampusGatewayRedirect,
  probeCampus,
} from "../../src/core/network.js";
import { saveConfig } from "../../src/core/config.js";

const fetchFailed = () =>
  Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), { code: "ECONNREFUSED" }),
  });

describe("isNetworkError", () => {
  it("识别 undici 的 fetch failed（沿 cause 链）与超时", () => {
    expect(isNetworkError(fetchFailed())).toBe(true);
    expect(isNetworkError(new DOMException("timeout", "TimeoutError"))).toBe(true);
  });
  it("ThuError 与普通错误不算网络错误", () => {
    expect(isNetworkError(new ThuError({ code: "AUTH_REQUIRED", message: "x" }))).toBe(false);
    expect(isNetworkError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
});

describe("probeCampus / classifyNetworkError", () => {
  let server: http.Server;
  let okUrl = "";
  const dead = "http://127.0.0.1:9/"; // discard 端口，连接被拒
  beforeAll(async () => {
    server = http.createServer((q, r) => {
      if (q.url === "/gateway") {
        r.writeHead(307, {
          location:
            "https://oauth.tsinghua.edu.cn/lb-auth/lbredirect?scheme=https&host=zhjw.cic.tsinghua.edu.cn&port=443&uri=/",
        });
        r.end();
        return;
      }
      r.end("ok");
    });
    await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
    okUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  });
  afterAll(() => {
    server.close();
  });
  afterEach(() => {
    delete process.env.THU_CAMPUS_PROBE_URL;
    saveConfig({});
  });

  it("可达 → on_campus，结果缓存 5 分钟", async () => {
    process.env.THU_CAMPUS_PROBE_URL = okUrl;
    let t = 10_000_000;
    expect((await probeCampus({ force: true, now: () => t })).on_campus).toBe(true);
    process.env.THU_CAMPUS_PROBE_URL = dead;
    t += 4 * 60_000;
    expect(await probeCampus({ now: () => t })).toMatchObject({ on_campus: true, cached: true });
    t += 2 * 60_000;
    expect(await probeCampus({ now: () => t })).toMatchObject({ on_campus: false, cached: false });
  });

  it("被校外网关（lb-auth）挡回 → 不算在校内", async () => {
    process.env.THU_CAMPUS_PROBE_URL = `${okUrl}gateway`;
    expect((await probeCampus({ force: true })).on_campus).toBe(false);
  });

  it("isOffCampusGatewayRedirect 只认 lb-auth / WebVPN", () => {
    expect(isOffCampusGatewayRedirect("https://oauth.tsinghua.edu.cn/lb-auth/lbredirect?x")).toBe(
      true,
    );
    expect(isOffCampusGatewayRedirect("https://webvpn.tsinghua.edu.cn/https/77/")).toBe(true);
    expect(isOffCampusGatewayRedirect("/portal3rd.do")).toBe(false);
    expect(
      isOffCampusGatewayRedirect("https://id.tsinghua.edu.cn/do/off/ui/auth/login/form/x"),
    ).toBe(false);
    expect(isOffCampusGatewayRedirect(null)).toBe(false);
  });

  it("不可达的结果只缓存 30 秒（网络恢复后很快回到直连）", async () => {
    process.env.THU_CAMPUS_PROBE_URL = dead;
    let t = 20_000_000;
    await probeCampus({ force: true, now: () => t });
    process.env.THU_CAMPUS_PROBE_URL = okUrl;
    t += 20_000;
    expect(await probeCampus({ now: () => t })).toMatchObject({ on_campus: false, cached: true });
    t += 15_000;
    expect(await probeCampus({ now: () => t })).toMatchObject({ on_campus: true, cached: false });
  });

  it("连不上校内 → NETWORK_OFF_CAMPUS（exit 4）", async () => {
    process.env.THU_CAMPUS_PROBE_URL = dead;
    const e = await classifyNetworkError(fetchFailed());
    expect(e?.code).toBe("NETWORK_OFF_CAMPUS");
    expect(e?.exitCode).toBe(4);
  });

  it("校内可达但上游失败 → UPSTREAM_TIMEOUT（exit 6，可重试）", async () => {
    process.env.THU_CAMPUS_PROBE_URL = okUrl;
    const e = await classifyNetworkError(fetchFailed());
    expect(e).toMatchObject({ code: "UPSTREAM_TIMEOUT", retryable: true });
  });

  it("network_mode=campus 不探测，一律 exit 6；非网络错误返回 null", async () => {
    saveConfig({ network_mode: "campus" });
    process.env.THU_CAMPUS_PROBE_URL = dead;
    expect((await classifyNetworkError(fetchFailed()))?.code).toBe("UPSTREAM_TIMEOUT");
    expect(await classifyNetworkError(new Error("boom"))).toBeNull();
  });
});
