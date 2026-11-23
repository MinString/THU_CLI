import { fetchLibraryLoans, fetchSeatBookings } from "../../core/adapters/library.adapter.js";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { loadSession } from "../../core/auth/session-store.js";
import {
  fetchCardBalance,
  fetchCardTransactions,
  fetchEleBalance,
  fetchLibrarySeats,
  fetchElePayRecords,
  fetchJieliBuildings,
  fetchJieliDevices,
} from "../../core/adapters/life.adapter.js";
import { getConfigValue } from "../../core/config.js";
import { ThuError } from "../../core/errors.js";
import type { Fetch } from "thu-learn-lib";

async function sessionFetch() {
  const { helper } = await createLearnHelperFromSession();
  const s = await loadSession();
  if (!s)
    throw new ThuError({ code: "AUTH_REQUIRED", message: "未登录", action: "ASK_USER_LOGIN" });
  return {
    fetch: ((u, i) => helper.fetchWithSession(u, i)) as Fetch,
    fingerPrint: s.fingerPrint,
    fingerGenPrint: s.fingerGenPrint,
    fingerGenPrint3: s.fingerGenPrint3,
  };
}

export class LifeTools {
  async cardBalance() {
    return fetchCardBalance(await sessionFetch());
  }

  async cardTx(opts: { days?: number | undefined; limit?: number | undefined }) {
    const { items, summary } = await fetchCardTransactions({
      ...(await sessionFetch()),
      days: opts.days ?? 7,
    });
    return { summary, total: items.length, items: items.slice(0, opts.limit ?? 20) };
  }

  async elecBalance() {
    const raw = await fetchEleBalance(await sessionFetch());
    const threshold = Number(getConfigValue("elec_low_threshold") ?? "20");
    return { ...raw, low: raw.remainder < threshold, low_threshold: threshold };
  }

  async elecHistory() {
    const items = await fetchElePayRecords(await sessionFetch());
    return {
      count: items.length,
      total_yuan: Number(items.reduce((a, b) => a + (b.amount_yuan ?? 0), 0).toFixed(2)),
      items,
    };
  }

  async librarySeats(opts: { find?: string | undefined; available?: boolean | undefined }) {
    let areas = await fetchLibrarySeats({ ...(await sessionFetch()), find: opts.find });
    if (opts.available) areas = areas.filter((a) => a.open && a.available > 0);
    return areas.sort((a, b) => b.available - a.available);
  }

  async libraryLoans(opts: { history?: boolean | undefined; due_within?: number | undefined }) {
    let items = await fetchLibraryLoans({
      ...(await sessionFetch()),
      type: opts.history ? "history" : "active",
    });
    const n = opts.due_within;
    if (n !== undefined) items = items.filter((x) => x.days_left !== null && x.days_left <= n);
    return {
      count: items.length,
      overdue: items.filter((x) => x.overdue).length,
      due_soon: items.filter((x) => x.days_left !== null && x.days_left >= 0 && x.days_left <= 3)
        .length,
      items,
    };
  }

  async seatBookings() {
    return fetchSeatBookings(await sessionFetch());
  }

  async washer(opts: { find?: string | undefined; available?: boolean | undefined }) {
    const find = opts.find ?? getConfigValue("washer_find");
    if (!find) {
      throw new ThuError({
        code: "CONFIG_MISSING",
        message: "需要楼名关键词 find（如 紫荆6）。",
        action: "ASK_USER_INPUT",
      });
    }
    const hit = (await fetchJieliBuildings()).find((b) => b.name.includes(find));
    if (!hit) {
      throw new ThuError({
        code: "INVALID_ARGS",
        message: `找不到楼名含「${find}」的楼栋。`,
        action: "FIX_ARGS",
      });
    }
    let devices = await fetchJieliDevices(hit.id);
    if (opts.available) devices = devices.filter((d) => d.status === "idle");
    return { building: hit.name, idle: devices.filter((d) => d.status === "idle").length, devices };
  }
}
