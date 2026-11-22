import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { loadSession } from "../../core/auth/session-store.js";
import { InfoAdapter, filterSchedule } from "../../core/adapters/info.adapter.js";
import { teachingWeekOf } from "../../core/adapters/schedule-parse.js";
import {
  fetchClassroomState,
  freePeriodsOn,
  freeRoomsAt,
  summarizeGrades,
} from "../../core/auth/zhjw-roam.js";
import { ThuError } from "../../core/errors.js";
import { parseDateArg } from "../../cli/commands/info.cmd.js";

export class InfoTools {
  private async withAdapter<T>(fn: (a: InfoAdapter) => Promise<T>): Promise<T> {
    const { helper } = await createLearnHelperFromSession();
    return fn(new InfoAdapter(helper));
  }

  async semester() {
    return this.withAdapter((a) => a.currentSemester());
  }

  async schedule(opts: { date?: string | undefined; week?: number | undefined } = {}) {
    return this.withAdapter(async (a) => {
      const all = await a.schedule();
      if (!opts.date && opts.week === undefined) return all;
      const sem = await a.currentSemester();
      const date = opts.date ? parseDateArg(opts.date) : undefined;
      return filterSchedule(all, { date, week: opts.week }, sem, teachingWeekOf);
    });
  }

  async grades(opts: { semester?: string | undefined; summary?: boolean | undefined } = {}) {
    return this.withAdapter(async (a) => {
      let items = await a.grades();
      if (opts.semester) items = items.filter((g) => g.semester === opts.semester);
      return opts.summary ? summarizeGrades(items) : items;
    });
  }

  async classroom(opts: {
    building: string;
    date?: string | undefined;
    period?: number | undefined;
  }) {
    const { helper } = await createLearnHelperFromSession();
    const session = await loadSession();
    if (!session)
      throw new ThuError({ code: "AUTH_REQUIRED", message: "未登录", action: "ASK_USER_LOGIN" });
    const date = parseDateArg(opts.date ?? "today");
    const sem = await new InfoAdapter(helper).currentSemester();
    const week = teachingWeekOf(sem.start, sem.end, date);
    if (week === null) {
      throw new ThuError({
        code: "INVALID_ARGS",
        message: "该日期不在本学期教学周内。",
        action: "FIX_ARGS",
      });
    }
    const rooms = await fetchClassroomState({
      fetch: (u, i) => helper.fetchWithSession(u, i),
      fingerPrint: session.fingerPrint,
      fingerGenPrint: session.fingerGenPrint,
      fingerGenPrint3: session.fingerGenPrint3,
      building: opts.building,
      week,
    });
    const weekday = ((date.getDay() + 6) % 7) + 1;
    const pool = opts.period !== undefined ? freeRoomsAt(rooms, weekday, opts.period) : rooms;
    return {
      building: opts.building,
      week,
      weekday,
      period: opts.period ?? null,
      rooms: pool
        .map((r) => ({
          classroom: /^\d/.test(r.classroom) ? `${opts.building}${r.classroom}` : r.classroom,
          capacity: r.capacity,
          free_periods: freePeriodsOn(r, weekday),
        }))
        .filter((r) => r.free_periods.length > 0),
    };
  }
}
