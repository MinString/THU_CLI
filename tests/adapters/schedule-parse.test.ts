import { describe, expect, it } from "vitest";
import {
  coursesOnWeekday,
  parseSlot,
  teachingWeekOf,
  termPhaseOf,
  weeksInclude,
} from "../../src/core/adapters/schedule-parse.js";

describe("parseSlot（timeAndLocation 解析）", () => {
  it("标准格式", () => {
    expect(parseSlot("星期二第6节(前八周)，三教3307")).toMatchObject({
      weekday: 2,
      period: 6,
      weeks: "前八周",
      location: "三教3307",
    });
  });

  it("全角/半角逗号都接受", () => {
    expect(parseSlot("星期一第3节(全周),二教401")?.location).toBe("二教401");
  });

  it("单周与区间周次", () => {
    expect(parseSlot("星期四第6节(8周)，六教6C300")?.weeks).toBe("8周");
    expect(parseSlot("星期四第6节(1-7周)，雨课堂")?.weeks).toBe("1-7周");
  });

  it("星期天/星期日都映射到 7", () => {
    expect(parseSlot("星期日第1节(全周)，x")?.weekday).toBe(7);
    expect(parseSlot("星期天第1节(全周)，x")?.weekday).toBe(7);
  });

  it("格式不符 → null（不抛错）", () => {
    expect(parseSlot("随便一段文字")).toBeNull();
    expect(parseSlot("")).toBeNull();
    expect(parseSlot("星期八第1节(全周)，x")).toBeNull();
  });
});

describe("weeksInclude（周次判定）", () => {
  it.each([
    ["全周", 1, true],
    ["全周", 16, true],
    ["全周", 17, false],
    ["前八周", 8, true],
    ["前八周", 9, false],
    ["后八周", 9, true],
    ["后八周", 8, false],
    ["8周", 8, true],
    ["8周", 7, false],
    ["1-7周", 5, true],
    ["1-7周", 8, false],
  ])("%s 在第 %i 周 → %s", (desc, week, expected) => {
    expect(weeksInclude(desc, week)).toBe(expected);
  });

  it("未知周次描述 → 保守包含（宁可多显示不漏课）", () => {
    expect(weeksInclude("某个新格式", 5)).toBe(true);
  });

  it("不知道当前周 → 全部包含", () => {
    expect(weeksInclude("8周", null)).toBe(true);
  });
});

describe("coursesOnWeekday（今天有什么课）", () => {
  const courses = [
    { name: "数学分析(1)", time: "星期一第3节(全周)，二教401 / 星期四第1节(全周)，二教401" },
    { name: "体育(1)", time: "星期五第3节(全周)，东区体育活动中心" },
    { name: "形势与政策", time: "星期四第6节(8周)，六教6C300 / 星期四第6节(1-7周)，雨课堂" },
    { name: "无时间课", time: null },
  ];

  it("周一：只出数学分析，且带教室", () => {
    const r = coursesOnWeekday(courses, 1, 11);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ course_name: "数学分析(1)", period: 3, location: "二教401" });
  });

  it("周四第 11 周：数学分析 + 形势与政策（1-7周那条不匹配 8 周那条）", () => {
    const r = coursesOnWeekday(courses, 4, 11);
    expect(r.map((x) => x.course_name)).toEqual(["数学分析(1)"]); // 8周 与 1-7周 都不含 11 周
  });

  it("周四第 8 周：两条形势与政策里只有 8 周那条", () => {
    const r = coursesOnWeekday(courses, 4, 8);
    const sz = r.filter((x) => x.course_name === "形势与政策");
    expect(sz).toHaveLength(1);
    expect(sz[0]?.weeks).toBe("8周");
  });

  it("按节次升序", () => {
    const r = coursesOnWeekday(
      [
        { name: "晚课", time: "星期三第6节(全周)，x" },
        { name: "早课", time: "星期三第1节(全周)，y" },
      ],
      3,
      5,
    );
    expect(r.map((x) => x.period)).toEqual([1, 6]);
  });

  it("没课的日子返回空数组", () => {
    expect(coursesOnWeekday(courses, 6, 11)).toEqual([]);
  });
});

describe("teachingWeekOf（教学周推算）", () => {
  // 以下日期全部来自 bks_jxrl_all 真实排课（2026-2027-1，起始日 09-12 周六）
  it("第 1 周周一是 09-14（起始日周六顺延）", () => {
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-09-14T08:00:00"))).toBe(1);
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-09-20T23:00:00"))).toBe(1);
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-09-21T08:00:00"))).toBe(2);
  });

  it("真实排课回归：形势与政策「8周」= 11-05，行健书院「5-12周」首节 = 10-12", () => {
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-11-05T19:20:00"))).toBe(8);
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-10-12T19:20:00"))).toBe(5);
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-10-29T19:20:00"))).toBe(7);
  });

  it("起始日到第 1 周周一之间（09-12/13 周末）尚未开课 → null", () => {
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-09-13T10:00:00"))).toBeNull();
  });

  it("起始日为工作日 → 回退到本周一", () => {
    // 2027-02-24 是周三
    expect(teachingWeekOf("2027-02-24", "2027-06-30", new Date("2027-02-22T10:00:00"))).toBe(1);
  });

  it("学期开始前/结束后 → null", () => {
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2026-08-01T10:00:00"))).toBeNull();
    expect(teachingWeekOf("2026-09-12", "2027-02-14", new Date("2027-03-01T10:00:00"))).toBeNull();
  });

  it("非法日期 → null", () => {
    expect(teachingWeekOf("bad", "worse", new Date())).toBeNull();
  });
});

describe("termPhaseOf（学期阶段）", () => {
  const start = "2026-09-12";
  const end = "2027-02-14";

  it("前 16 周 → teaching", () => {
    expect(termPhaseOf(start, end, new Date("2026-11-21"))).toBe("teaching");
    expect(termPhaseOf(start, end, new Date("2026-12-27"))).toBe("teaching"); // 第15周（09-14 起算）
  });

  it("第 17 周起 → exam（考试周，不排课）", () => {
    expect(termPhaseOf(start, end, new Date("2027-01-10"))).toBe("exam");
    expect(termPhaseOf(start, end, new Date("2027-01-20"))).toBe("exam");
  });

  it("开学前 → before，学期后 → after", () => {
    expect(termPhaseOf(start, end, new Date("2026-08-01"))).toBe("before");
    expect(termPhaseOf(start, end, new Date("2027-03-01"))).toBe("after");
  });

  it("自定义教学周长度", () => {
    expect(termPhaseOf(start, end, new Date("2026-12-27"), 14)).toBe("exam"); // 第15周 > 14
    expect(termPhaseOf(start, end, new Date("2027-01-03"), 16)).toBe("teaching"); // 第16周最后一天;
  });
});
