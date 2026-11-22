import { describe, expect, it } from "vitest";
import { aspNetHiddenFields, parseElePayRecordHtml } from "../../src/core/adapters/life.adapter.js";

const row = (i: string, t: string, m: string, st: string, b: string) => `
<tr><td align="center"><span id="netweb_ele_pay_recordCtrl1_Repeater1_ctl${i}_lblDateTime">${t}</span></td>
<td><span id="netweb_ele_pay_recordCtrl1_Repeater1_ctl${i}_lblmoney">${m}</span></td>
<td><span id="netweb_ele_pay_recordCtrl1_Repeater1_ctl${i}_lbltongbu">${st}</span></td>
<td><span id="netweb_ele_pay_recordCtrl1_Repeater1_ctl${i}_lbllouhao">${b}</span></td></tr>`;
const pager = (next: boolean) =>
  next
    ? `<a disabled="true">首页</a><a href="javascript:__doPostBack('netweb_ele_pay_recordCtrl1$pager1','2')">下一页</a>`
    : `<a disabled="true">首页</a><a disabled="true">上一页</a><a disabled="true">下一页</a><a disabled="true">尾页</a>`;

describe("parseElePayRecordHtml（电费充值明细）", () => {
  it("没有记录时（真实页面：只有一行全空模板 + 分页全禁用）返回空", () => {
    const html = `${pager(false)}<table class="myTable"><tr><td>充值时间</td></tr>${row("01", "", "", "", "")}</table>`;
    expect(parseElePayRecordHtml(html)).toEqual({ items: [], hasNext: false });
  });

  it("解析多条记录与金额，识别可翻页", () => {
    const html =
      pager(true) +
      row("01", "2026-11-01 12:00:00", "50.00", "已同步", "紫荆学生公寓六号楼") +
      row("02", "2026-10-01 08:30:00", "30", "未同步", "紫荆学生公寓六号楼");
    const r = parseElePayRecordHtml(html);
    expect(r.hasNext).toBe(true);
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toEqual({
      time: "2026-11-01 12:00:00",
      amount_yuan: 50,
      status: "已同步",
      building: "紫荆学生公寓六号楼",
    });
    expect(r.items[1]?.amount_yuan).toBe(30);
  });

  it("金额无法解析时为 null 而不是 NaN", () => {
    const r = parseElePayRecordHtml(row("01", "2026-11-01", "—", "已同步", "x"));
    expect(r.items[0]?.amount_yuan).toBeNull();
  });
});

describe("aspNetHiddenFields", () => {
  it("取出回发所需隐藏字段并反转义", () => {
    const html = `<input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="ab&amp;c" />
      <input type="hidden" name="__EVENTVALIDATION" value="xyz" /><input type="text" name="q" value="no" />`;
    expect(aspNetHiddenFields(html)).toEqual({ __VIEWSTATE: "ab&c", __EVENTVALIDATION: "xyz" });
  });
});
