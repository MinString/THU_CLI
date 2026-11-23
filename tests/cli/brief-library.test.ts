import { describe, expect, it } from "vitest";
import { formatBrief, type BriefData } from "../../src/cli/commands/brief.cmd.js";

const base: BriefData = {
  generated_at: "2026-11-23T05:00:00Z",
  date: "2026-11-23",
  weekday: "星期一",
  semester: null,
  teaching_week: null,
  term_phase: "teaching",
  today_courses: [],
  homework: null,
  unread_notices: null,
  network: null,
  library: null,
  errors: [],
};

describe("brief 图书馆到期提醒", () => {
  it("7 天内到期与逾期都列出，标可续借", () => {
    const text = formatBrief({
      ...base,
      library: {
        loans: 3,
        overdue: 1,
        urgent: [
          { title: "甲书", due_date: "2026-11-20", days_left: -3, renewable: false },
          { title: "乙书", due_date: "2026-11-25", days_left: 2, renewable: true },
        ],
      },
    });
    expect(text).toContain("图书馆: 在借 3 本，⚠ 逾期 1 本");
    expect(text).toContain("甲书（已逾期 3 天）");
    expect(text).toContain("乙书（2 天后到期，可续借）");
  });
  it("没取到图书馆数据时不输出该段", () => {
    expect(formatBrief(base)).not.toContain("图书馆");
  });
});
