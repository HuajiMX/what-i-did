import { test } from "node:test";
import assert from "node:assert/strict";
import { backfillAutoDay, createDatabase } from "../src/db.js";

test("auto_day 回填：按写入时的规则区分自动归属与手动补记", () => {
  const { db, close } = createDatabase(":memory:");
  // openDatabase 已在空库上跑过一次回填，这里删掉标记重新来
  db.prepare("DELETE FROM settings WHERE key = 'migration.auto_day'").run();

  const switchedAt = new Date(2026, 4, 12, 12, 0).toISOString();
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('day.start_hour', '4', ?)").run(switchedAt);
  db.prepare("INSERT INTO tags (id, name, icon, color, sort_order, created_at) VALUES (1, 't', 'run', '#30a46c', 0, ?)").run(switchedAt);

  const before = new Date(2026, 4, 12, 3, 0).toISOString(); // 切换前：0 点制，自然日 5-12
  const after = new Date(2026, 4, 13, 3, 0).toISOString(); // 切换后：4 点制，归属 5-12
  const insertNote = db.prepare(
    "INSERT INTO notes (date, auto_day, content, created_at, updated_at) VALUES (?, 0, 'x', ?, ?)",
  );
  insertNote.run("2026-05-12", before, before); // 切换前，日期等于自然日 → 自动
  insertNote.run("2026-05-11", before, before); // 切换前，人手选的前一天 → 手动
  insertNote.run("2026-05-12", after, after); // 切换后，日期等于 4 点制归属日 → 自动
  insertNote.run("2026-05-13", after, after); // 切换后，人手选的次日 → 手动
  db.prepare("INSERT INTO activities (date, auto_day, tag_id, logged_at) VALUES (?, 0, 1, ?)").run(
    "2026-05-12",
    after,
  );

  assert.equal(backfillAutoDay(db), true);
  assert.deepEqual(
    db.prepare("SELECT auto_day FROM notes ORDER BY id").all().map((row) => row.auto_day),
    [1, 0, 1, 0],
  );
  assert.equal(db.prepare("SELECT auto_day FROM activities").get().auto_day, 1);
  // 标记写入后不会重复回填
  assert.equal(backfillAutoDay(db), false);

  close();
});

test("没有保存过设置时，历史行按 0 点制判断", () => {
  const { db, close } = createDatabase(":memory:");
  db.prepare("DELETE FROM settings WHERE key = 'migration.auto_day'").run();
  const at3 = new Date(2026, 4, 12, 3, 0).toISOString(); // 0 点制自然日 5-12
  const insert = db.prepare(
    "INSERT INTO notes (date, auto_day, content, created_at, updated_at) VALUES (?, 0, 'x', ?, ?)",
  );
  insert.run("2026-05-12", at3, at3); // 等于自然日 → 自动
  insert.run("2026-05-11", at3, at3); // 人手选的前一天 → 手动

  assert.equal(backfillAutoDay(db), true);
  assert.deepEqual(
    db.prepare("SELECT auto_day FROM notes ORDER BY id").all().map((row) => row.auto_day),
    [1, 0],
  );
  close();
});
