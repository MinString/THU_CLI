import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchAllTradePages, localYmd } from "../../src/core/adapters/life.adapter.js";
import {
  CLASSROOM_PERIODS,
  freePeriodsOn,
  freeRoomsAt,
  parseClassroomHtml,
} from "../../src/core/auth/zhjw-roam.js";
import {
  filterSchedule,
  type NormalizedScheduleItem,
} from "../../src/core/adapters/info.adapter.js";
import { teachingWeekOf } from "../../src/core/adapters/schedule-parse.js";
import { parseDateArg } from "../../src/cli/commands/info.cmd.js";

// ---------- 校园卡流水翻页 ----------
function makeServer(total: number, pageSize: number, base: 0 | 1) {
  const all = Array.from({ length: total }, (_, i) => ({
    id: `tx${String(i)}`,
    txdate: `2026-11-${String(21 - Math.floor(i / 10)).padStart(2, "0")} 12:${String(59 - (i % 10)).padStart(2, "0")}:00`,
  }));
  const calls: number[] = [];
  const getPage = (page: number) => {
    calls.push(page);
    const idx = page - base;
    const rows = idx < 0 ? [] : all.slice(idx * pageSize, (idx + 1) * pageSize);
    return Promise.resolve({ rows, total });
  };
  return { getPage, calls, all };
}

describe("fetchAllTradePages（流水翻页）", () => {
  it("页码从 0 起（实测行为）：拿全 168 条，最新一条在最前", async () => {
    const srv = makeServer(168, 100, 0);
    const rows = await fetchAllTradePages(srv.getPage);
    expect(rows).toHaveLength(168);
    expect(rows[0]?.id).toBe("tx0");
    expect(srv.calls).toEqual([0, 1]);
  });

  it("页码从 1 起：第 0 页为空时继续，仍拿全", async () => {
    const srv = makeServer(168, 100, 1);
    const rows = await fetchAllTradePages(srv.getPage);
    expect(rows).toHaveLength(168);
  });

  it("旧实现的 bug 复现：只取 pageNumber=1 在 0 起服务端上只得 68 条", async () => {
    const srv = makeServer(168, 100, 0);
    const { rows } = await srv.getPage(1);
    expect(rows).toHaveLength(68); // 这就是 11-21 实测的「68 笔」
  });

  it("重复行按 id 去重；空结果不死循环", async () => {
    const dup = () => Promise.resolve({ rows: [{ id: "a", txdate: "x" }], total: 1 });
    expect(await fetchAllTradePages(dup)).toHaveLength(1);
    const empty = () => Promise.resolve({ rows: [], total: 0 });
    expect(await fetchAllTradePages(empty)).toHaveLength(0);
  });
});

describe("localYmd（本地日期，不用 UTC）", () => {
  it("北京时间凌晨不回退到前一天", () => {
    const d = new Date(2026, 10, 22, 0, 30); // 本地 11-22 00:30
    expect(localYmd(d)).toBe("2026-11-22");
  });
});

// ---------- 空教室 ----------
function roomRow(room: string, cap: number, busy: [number, number][]): string {
  const WD = "一二三四五六日";
  const cells: string[] = [];
  for (let d = 1; d <= 7; d++) {
    for (let p = 1; p <= CLASSROOM_PERIODS; p++) {
      const isBusy = busy.some(([bd, bp]) => bd === d && bp === p);
      cells.push(
        isBusy
          ? `<td class="onteaching" title="六教${room} 周${WD[d - 1] ?? ""}第${String(p)}节,有课">&nbsp;</td>`
          : `<td title="空闲">&nbsp;</td>`,
      );
    }
  }
  return `<tr><td><a href="x"><img src="m.png"></a>${room} : ${String(cap)}(人) </td>${cells.join("")}</tr>`;
}

describe("parseClassroomHtml（空教室网格）", () => {
  const html = `<table>${roomRow("6A001", 40, [
    [1, 2],
    [1, 4],
    [2, 3],
  ])}${roomRow("6A999", 120, [])}</table>`;

  it("全空教室也会出现（旧实现会漏掉）", () => {
    const rooms = parseClassroomHtml(html);
    expect(rooms.map((r) => r.classroom)).toEqual(["六教6A001", "6A999"]);
    expect(rooms[1]?.slots.flat().every(Boolean)).toBe(true);
  });

  it("容量与占用格正确", () => {
    const [a] = parseClassroomHtml(html);
    expect(a?.capacity).toBe(40);
    expect(a?.slots.flat().filter((x) => !x)).toHaveLength(3);
    expect(freePeriodsOn(a!, 1)).toEqual([1, 3, 5, 6]);
  });

  it("按日期节次筛选", () => {
    const rooms = parseClassroomHtml(html);
    expect(freeRoomsAt(rooms, 1, 2).map((r) => r.classroom)).toEqual(["6A999"]);
    expect(freeRoomsAt(rooms, 1, 1)).toHaveLength(2);
  });

  it("列序与 title 不符时报 UPSTREAM_CHANGED（不静默算错）", () => {
    const bad = html.replace("周一第2节", "周三第5节");
    expect(() => parseClassroomHtml(bad)).toThrow(/列序/);
  });
});

// ---------- 课表过滤 ----------
describe("filterSchedule（--date / --week）", () => {
  const sem = { start: "2026-09-12", end: "2027-02-14" };
  const portal: NormalizedScheduleItem[] = [
    {
      date: "",
      start: "19:20",
      end: "21:45",
      title: "形势与政策",
      location: "六教6C300",
      category: "上课",
      weekday: 4,
      period: 6,
      weeks: "8周",
    },
    {
      date: "",
      start: "19:20",
      end: "21:45",
      title: "形势与政策",
      location: "雨课堂",
      category: "上课",
      weekday: 4,
      period: 6,
      weeks: "1-7周",
    },
    {
      date: "",
      start: "08:00",
      end: "09:35",
      title: "数学分析",
      location: "二教401",
      category: "上课",
      weekday: 4,
      period: 1,
      weeks: "全周",
    },
  ];

  it("周模板按 --date 展开：11-05（第8周周四）只出 6C300 与数学分析", () => {
    const out = filterSchedule(portal, { date: new Date(2026, 10, 5, 12) }, sem, teachingWeekOf);
    expect(out.map((x) => x.location).sort()).toEqual(["二教401", "六教6C300"]);
    expect(out.every((x) => x.date === "2026-11-05")).toBe(true);
  });

  it("--week 7 只出雨课堂那条与全周课", () => {
    const out = filterSchedule(portal, { week: 7 }, sem, teachingWeekOf);
    expect(out.map((x) => x.location).sort()).toEqual(["二教401", "雨课堂"]);
  });

  it("带具体日期的条目按日期过滤", () => {
    const dated: NormalizedScheduleItem[] = [
      {
        date: "2026-11-05",
        start: "19:20",
        end: "20:55",
        title: "A",
        location: "x",
        category: "上课",
      },
      {
        date: "2026-11-06",
        start: "08:00",
        end: "09:35",
        title: "B",
        location: "y",
        category: "上课",
      },
    ];
    expect(
      filterSchedule(dated, { date: new Date(2026, 10, 6, 12) }, sem, teachingWeekOf).map(
        (x) => x.title,
      ),
    ).toEqual(["B"]);
    expect(filterSchedule(dated, { week: 8 }, sem, teachingWeekOf)).toHaveLength(2);
  });
});

describe("parseDateArg", () => {
  const now = new Date(2026, 10, 22, 0, 30);
  it("today / tomorrow / YYYY-MM-DD", () => {
    expect(parseDateArg("today", now).getDate()).toBe(22);
    expect(parseDateArg("tomorrow", now).getDate()).toBe(23);
    expect(parseDateArg("2026-11-05", now).getMonth()).toBe(10);
  });
  it("非法日期报错", () => {
    expect(() => parseDateArg("2026-02-30", now)).toThrow();
    expect(() => parseDateArg("yesterday-ish", now)).toThrow();
  });
});

// ---------- config ----------
describe("config（XDG + 旧位置迁移）", () => {
  let tmp: string;
  const saved = { c: process.env.XDG_CONFIG_HOME, s: process.env.XDG_STATE_HOME };
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "thu-cfg-"));
    process.env.XDG_CONFIG_HOME = path.join(tmp, "config");
    process.env.XDG_STATE_HOME = path.join(tmp, "state");
  });
  afterEach(() => {
    process.env.XDG_CONFIG_HOME = saved.c;
    process.env.XDG_STATE_HOME = saved.s;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("旧 state/config.json 自动迁移到 ~/.config/thu-cli，且丢弃未知/非字符串键", async () => {
    const { loadConfig, getConfigPath } = await import("../../src/core/config.js");
    const legacy = path.join(tmp, "state", "thu-cli", "config.json");
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, JSON.stringify({ washer_find: "紫荆6", evil: "x", net_username: 1 }));
    expect(loadConfig()).toEqual({ washer_find: "紫荆6" });
    expect(fs.existsSync(getConfigPath())).toBe(true);
    expect(fs.existsSync(legacy)).toBe(false);
  });
});

// ---------- net login 护栏 ----------
describe("net login 护栏", () => {
  it("没有 --confirm 时在发出任何网络请求之前就拒绝（exit 5）", async () => {
    const { execFileSync } = await import("node:child_process");
    let code = 0;
    try {
      execFileSync(
        process.execPath,
        ["node_modules/tsx/dist/cli.mjs", "src/cli/index.ts", "net", "login", "--json"],
        {
          stdio: "pipe",
          env: { ...process.env, HTTPS_PROXY: "http://127.0.0.1:9" }, // 如果真发了请求，就会因代理不可达而失败成别的错误码
        },
      );
    } catch (e) {
      code = (e as { status?: number }).status ?? -1;
      const out = String((e as { stdout?: Buffer }).stdout ?? "");
      expect(out).toContain("CONFIRMATION_REQUIRED");
    }
    expect(code).toBe(5);
  }, 30_000);
});
