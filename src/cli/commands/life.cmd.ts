import type { Command } from "commander";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import {
  fetchJieliBuildings,
  fetchJieliDevices,
  fetchEleBalance,
  fetchLibrarySeats,
  fetchElePayRecords,
  fetchCardBalance,
  fetchCardTransactions,
} from "../../core/adapters/life.adapter.js";
import { fetchLibraryLoans, fetchSeatBookings } from "../../core/adapters/library.adapter.js";
import { ThuError } from "../../core/errors.js";
import { getConfigValue } from "../../core/config.js";
import { emitError, emitSuccess } from "../output.js";

interface GlobalOpts {
  json?: boolean;
  fields?: string;
  limit?: number;
}

async function withFetch(): Promise<
  ReturnType<typeof createLearnHelperFromSession> extends Promise<infer T> ? T : never
> {
  return await createLearnHelperFromSession();
}

const STATUS_CN: Record<string, string> = {
  idle: "空闲",
  working: "工作中",
  error: "故障",
  offline: "离线",
  standby: "待机",
  unknown: "未知",
};

export function registerLifeCommands(program: Command): void {
  const life = program.command("life").description("校园生活、消费与后勤");

  // ---- washer ----
  const washer = life.command("washer").description("宿舍洗衣机实时状态（捷利/海尔多 provider）");

  washer
    .command("buildings")
    .description("楼栋列表")
    .action(async (_o, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const buildings = await fetchJieliBuildings();
        emitSuccess(
          buildings,
          { command: "life.washer.buildings", json: g.json, fields: g.fields, limit: g.limit },
          (d) => `共 ${String(d.length)} 栋:\n` + d.map((b) => `  ${b.id}  ${b.name}`).join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  washer
    .command("status")
    .description("某栋楼的设备状态（--building <id> 或 --find <楼名关键词>）")
    .option("--building <id>", "楼栋 id（先 buildings 查）")
    .option("--find <keyword>", "按楼名关键词自动匹配（如 紫荆6）")
    .option("--available", "只看空闲设备")
    .action(async (opts: { building?: string; find?: string; available?: boolean }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        let buildingId = opts.building;
        // --find 未给时回退到 config washer_find
        const find = opts.find ?? (buildingId ? undefined : getConfigValue("washer_find"));
        if (!buildingId && find) {
          const buildings = await fetchJieliBuildings();
          const hit = buildings.find((b) => b.name.includes(find));
          if (!hit) {
            throw new ThuError({
              code: "INVALID_ARGS",
              message: `找不到楼名含「${find}」的楼栋。`,
              action: "FIX_ARGS",
              hint: "先运行 `thu life washer buildings` 查看列表。",
            });
          }
          buildingId = hit.id;
        }
        if (!buildingId) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: "需要 --building <id> 或 --find <楼名关键词>。",
            hint: "或设置默认楼：thu config set washer_find 紫荆6",
            action: "FIX_ARGS",
          });
        }
        let devices = await fetchJieliDevices(buildingId);
        if (opts.available) devices = devices.filter((d) => d.status === "idle");
        emitSuccess(
          devices,
          { command: "life.washer.status", json: g.json, fields: g.fields, limit: g.limit },
          (d) => {
            if (d.length === 0) return "没有设备。";
            const idle = d.filter((x) => x.status === "idle").length;
            return (
              `共 ${String(d.length)} 台（空闲 ${String(idle)}）:\n` +
              d
                .map(
                  (x) =>
                    `  [${STATUS_CN[x.status] ?? x.status}] ${x.floor} ${x.type} ${x.name}` +
                    (x.status === "working" && x.eta_minutes >= 0
                      ? `（剩 ${String(x.eta_minutes)} 分钟）`
                      : ""),
                )
                .join("\n")
            );
          },
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  // ---- elec ----
  const elec = life.command("elec").description("宿舍电费管理（家园系统）");

  elec
    .command("balance")
    .description("剩余电量、房间与更新时间")
    .action(async (_o, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const { helper } = await withFetch();
        const session = (await import("../../core/auth/session-store.js")).loadSession();
        const s = await session;
        if (!s)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        const raw = await fetchEleBalance({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: s.fingerPrint,
          fingerGenPrint: s.fingerGenPrint,
          fingerGenPrint3: s.fingerGenPrint3,
        });
        const threshold = Number(getConfigValue("elec_low_threshold") ?? "20");
        const balance = { ...raw, low: raw.remainder < threshold, low_threshold: threshold };
        emitSuccess(
          balance,
          { command: "life.elec.balance", json: g.json },
          (d) =>
            `${d.building} ${d.room}: 剩余 ${String(d.remainder)} 度` +
            (d.update_time ? `（更新于 ${d.update_time}）` : "") +
            (d.low ? `\n⚠️ 电量低于 ${String(d.low_threshold)} 度，请尽快充值。` : ""),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  elec
    .command("history")
    .description("电费充值明细（家园系统；最新在前）")
    .option("--max-pages <n>", "最多翻几页（1-20，默认 5）", "5")
    .action(async (opts: { maxPages?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const maxPages = Number.parseInt(opts.maxPages ?? "5", 10);
        if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 20) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: "--max-pages 必须是 1-20 的整数。",
            action: "FIX_ARGS",
          });
        }
        const { helper } = await withFetch();
        const s = await (await import("../../core/auth/session-store.js")).loadSession();
        if (!s)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        const items = await fetchElePayRecords({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: s.fingerPrint,
          fingerGenPrint: s.fingerGenPrint,
          fingerGenPrint3: s.fingerGenPrint3,
          maxPages,
        });
        const total = Number(items.reduce((a, b) => a + (b.amount_yuan ?? 0), 0).toFixed(2));
        emitSuccess(
          {
            count: items.length,
            total_yuan: total,
            items: items.slice(0, g.limit ?? items.length),
          },
          { command: "life.elec.history", json: g.json, fields: g.fields },
          (d) =>
            d.count === 0
              ? "没有电费充值记录。"
              : [
                  `共 ${String(d.count)} 笔，合计 ${String(d.total_yuan)} 元:`,
                  ...d.items.map(
                    (x) =>
                      `  ${x.time}  ${x.amount_yuan === null ? "?" : String(x.amount_yuan)} 元  ${x.status}  ${x.building}`,
                  ),
                ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  // ---- library ----
  const library = life.command("library").description("图书馆");

  library
    .command("seats")
    .description("各馆各楼层各区域的剩余座位（实时，不缓存）")
    .option("--find <keyword>", "按馆名关键词过滤（如 北馆 / 文图）")
    .option("--available", "只列有空位且开放的区域")
    .action(async (opts: { find?: string; available?: boolean }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const { helper } = await withFetch();
        const s = await (await import("../../core/auth/session-store.js")).loadSession();
        if (!s)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        let areas = await fetchLibrarySeats({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: s.fingerPrint,
          fingerGenPrint: s.fingerGenPrint,
          fingerGenPrint3: s.fingerGenPrint3,
          find: opts.find,
        });
        if (opts.available) areas = areas.filter((a) => a.open && a.available > 0);
        areas.sort((a, b) => b.available - a.available);
        emitSuccess(
          areas,
          { command: "life.library.seats", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有符合条件的区域。"
              : d
                  .map(
                    (a) =>
                      `  ${a.library} ${a.floor} ${a.area}: 空 ${String(a.available)} / ${String(a.total)}` +
                      (a.open ? "" : "（未开放）"),
                  )
                  .join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  const librarySession = async () => {
    const { helper } = await withFetch();
    const s = await (await import("../../core/auth/session-store.js")).loadSession();
    if (!s)
      throw new ThuError({ code: "AUTH_REQUIRED", message: "未登录", action: "ASK_USER_LOGIN" });
    return {
      fetch: (u: string | URL | Request, i?: RequestInit) => helper.fetchWithSession(u, i),
      fingerPrint: s.fingerPrint,
      fingerGenPrint: s.fingerGenPrint,
      fingerGenPrint3: s.fingerGenPrint3,
    };
  };

  library
    .command("loans")
    .description("在借书籍与到期提醒（按应还日期排序）；--history 看借阅历史")
    .option("--history", "借阅历史（已归还）")
    .option("--due-within <days>", "只列 N 天内到期（含已逾期）的", undefined)
    .action(async (opts: { history?: boolean; dueWithin?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        let dueWithin: number | undefined;
        if (opts.dueWithin !== undefined) {
          dueWithin = Number.parseInt(opts.dueWithin, 10);
          if (!Number.isInteger(dueWithin) || dueWithin < 0 || dueWithin > 365) {
            throw new ThuError({
              code: "INVALID_ARGS",
              message: "--due-within 必须是 0-365 的整数。",
              action: "FIX_ARGS",
            });
          }
        }
        const type = opts.history ? "history" : "active";
        let items = await fetchLibraryLoans({ ...(await librarySession()), type });
        if (dueWithin !== undefined) {
          const n = dueWithin;
          items = items.filter((x) => x.days_left !== null && x.days_left <= n);
        }
        const overdue = items.filter((x) => x.overdue).length;
        const dueSoon = items.filter(
          (x) => x.days_left !== null && x.days_left >= 0 && x.days_left <= 3,
        ).length;
        emitSuccess(
          {
            type,
            count: items.length,
            overdue,
            due_soon: dueSoon,
            items: items.slice(0, g.limit ?? items.length),
          },
          { command: "life.library.loans", json: g.json, fields: g.fields },
          (d) => {
            if (d.count === 0)
              return d.type === "history" ? "没有借阅历史。" : "当前没有在借书籍。";
            const head =
              d.type === "history"
                ? `借阅历史 ${String(d.count)} 条:`
                : `在借 ${String(d.count)} 本` +
                  (d.overdue ? `，⚠️ 逾期 ${String(d.overdue)} 本` : "") +
                  (d.due_soon ? `，3 天内到期 ${String(d.due_soon)} 本` : "") +
                  ":";
            return [
              head,
              ...d.items.map((x) =>
                d.type === "history"
                  ? `  ${x.title}  借 ${x.loan_date ?? "?"} 还 ${x.return_date ?? "?"}  ${x.library}`
                  : `  ${x.title}\n    应还 ${x.due_date ?? "?"}` +
                    (x.days_left === null
                      ? ""
                      : x.overdue
                        ? `（已逾期 ${String(-x.days_left)} 天）`
                        : `（还剩 ${String(x.days_left)} 天）`) +
                    `  ${x.library} ${x.call_number}` +
                    (x.renewable ? `  可续借至 ${x.max_renew_date ?? "?"}` : "  不可续借"),
              ),
            ].join("\n");
          },
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  library
    .command("bookings")
    .description("我的座位预约记录（最新在前）")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await fetchSeatBookings(await librarySession());
        emitSuccess(
          items,
          { command: "life.library.bookings", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有座位预约记录。"
              : d
                  .map((b) => `  ${b.start} ~ ${b.end.slice(11)}  ${b.space}  ${b.status}`)
                  .join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  // ---- card ----
  const card = life.command("card").description("校园卡管理");

  card
    .command("balance")
    .description("余额、限额与卡状态")
    .action(async (_o, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const { helper } = await withFetch();
        const session = (await import("../../core/auth/session-store.js")).loadSession();
        const s = await session;
        if (!s)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        const balance = await fetchCardBalance({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: s.fingerPrint,
          fingerGenPrint: s.fingerGenPrint,
          fingerGenPrint3: s.fingerGenPrint3,
        });
        emitSuccess(
          balance,
          { command: "life.card.balance", json: g.json },
          (d) =>
            `${d.name}（卡号 ${d.card_id}）: 余额 ${String(d.balance_yuan)} 元\n` +
            `  单笔限额 ${String(d.max_per_txn_yuan)} 元 / 日限额 ${String(d.max_daily_yuan)} 元\n` +
            `  状态: ${d.status}  有效期至 ${d.valid_until}`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  card
    .command("tx")
    .description("近期消费流水（附汇总统计）")
    .option("--days <n>", "查询最近 N 天（1-365）", "7")
    .addHelpText("after", "\n返回条数用全局 --limit 控制（默认 20）；summary 始终基于全部流水。")
    .action(async (opts: { days?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const { helper } = await withFetch();
        const session = (await import("../../core/auth/session-store.js")).loadSession();
        const s = await session;
        if (!s)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        const days = Number.parseInt(opts.days ?? "7", 10);
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: "--days 必须是 1-365 的整数。",
            action: "FIX_ARGS",
          });
        }
        const limit = g.limit ?? 20;
        const { items, summary } = await fetchCardTransactions({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: s.fingerPrint,
          fingerGenPrint: s.fingerGenPrint,
          fingerGenPrint3: s.fingerGenPrint3,
          days,
        });
        const shown = items.slice(0, limit);
        emitSuccess(
          { summary, total: items.length, items: shown },
          { command: "life.card.tx", json: g.json, fields: g.fields },
          (d) =>
            [
              `近 ${String(days)} 天: 消费 ${String(d.summary.total_spent_yuan)} 元 / 充值 ${String(d.summary.total_recharge_yuan)} 元（${String(d.summary.count)} 笔）`,
              ...d.items.map(
                (x) =>
                  `  ${x.time}  ${x.type === "expense" ? "-" : "+"}${String(x.amount_yuan)} 元  ${x.merchant}`,
              ),
            ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
