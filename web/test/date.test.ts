import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DAY_START_HOUR, logicalDate, setDayStartHour, today } from "../src/lib/date.ts";

test("logicalDate 把凌晨算进前一天（4 点制）", () => {
  const at = (h: number, m = 0) => new Date(2026, 4, 12, h, m);
  assert.equal(logicalDate(at(3, 59), 4), "2026-05-11");
  assert.equal(logicalDate(at(4, 0), 4), "2026-05-12");
});

test("logicalDate 按 0 点制时凌晨仍属于当天", () => {
  assert.equal(logicalDate(new Date(2026, 4, 12, 0, 0), 0), "2026-05-12");
  assert.equal(logicalDate(new Date(2026, 4, 12, 3, 59), 0), "2026-05-12");
});

test("today 跟随站点设置，非法值回落到默认", () => {
  const clock = new Date(2026, 4, 12, 3, 0);
  setDayStartHour(4);
  assert.equal(today(clock), "2026-05-11");
  setDayStartHour(0);
  assert.equal(today(clock), "2026-05-12");
  setDayStartHour(3);
  assert.equal(today(clock), "2026-05-11", "只支持 0 / 4，其余值回落到默认 4 点");
  setDayStartHour(DEFAULT_DAY_START_HOUR);
});
