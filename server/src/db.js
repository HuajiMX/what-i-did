import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SITE, normalizeDayStartHour, SITE_KEYS } from "./site.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const AUTO_DAY_MIGRATION_KEY = "migration.auto_day";

/** 统一的时间戳格式：UTC ISO 字符串。存的是"记录发生时刻"，日期归属另由 date/auto_day 决定。 */
export const nowIso = () => new Date().toISOString();

/**
 * 打开数据库并把 schema.sql 执行一遍，再补齐 CREATE TABLE IF NOT EXISTS 无法表达的列
 * （SQLite 没有 ADD COLUMN IF NOT EXISTS），最后跑一次 auto_day 回填。
 * WAL 模式：读不阻塞写，适合"公开读多、管理员偶尔写"的形态。
 * 传入 ':memory:' 时用于测试，不建目录。
 */
export function openDatabase(file = ":memory:") {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(readFileSync(path.join(here, "schema.sql"), "utf8"));
  ensureColumn(db, "notes", "auto_day", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "activities", "auto_day", "INTEGER NOT NULL DEFAULT 0");
  backfillAutoDay(db);
  return db;
}

function ensureColumn(db, table, column, definition) {
  const exists = db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((row) => row.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/**
 * 一次性回填 auto_day。
 *
 * 老数据只有 date，没有"自动 / 手动"标记。判断依据是"写入时应用会把它算成哪天"：
 *  - day.start_hour 保存过：保存时间之前按 0 点制（这个设置上线前一直按自然日），之后按当前值；
 *  - 没保存过：全部按 0 点制。
 * date 等于当时规则算出的日期 → 自动；否则说明是人手选的（补记），标成手动。
 *
 * 只处理一次：settings 里的 migration.auto_day 是标记。之后新增的行在写入时就带 auto_day。
 * 这个推断依赖"设置只切换过一次"；如果来回切过多次，以最后一次切换时间为界，
 * 较早的区间无法还原，需要人工核对。
 */
export function backfillAutoDay(db) {
  const done = db.prepare("SELECT value FROM settings WHERE key = ?").get(AUTO_DAY_MIGRATION_KEY);
  if (done) return false;

  const saved = db.prepare("SELECT value, updated_at FROM settings WHERE key = ?").get(SITE_KEYS.dayStartHour);
  const current = saved ? normalizeDayStartHour(saved.value) : DEFAULT_SITE.dayStartHour;
  const previous = saved ? (current === 4 ? 0 : 4) : 0;
  const switchedAt = saved?.updated_at ?? null;

  const classify = (table, stampColumn) => {
    if (!switchedAt) {
      db.prepare(`UPDATE ${table} SET auto_day = 1 WHERE date = date(${stampColumn}, ?, 'localtime')`).run(
        `-${previous} hours`,
      );
      return;
    }
    db.prepare(`
      UPDATE ${table} SET auto_day = 1
      WHERE (${stampColumn} < ? AND date = date(${stampColumn}, ?, 'localtime'))
         OR (${stampColumn} >= ? AND date = date(${stampColumn}, ?, 'localtime'))
    `).run(switchedAt, `-${previous} hours`, switchedAt, `-${current} hours`);
  };

  db.transaction(() => {
    classify("notes", "created_at");
    classify("activities", "logged_at");
    db.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, '1', ?)
      ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at
    `).run(AUTO_DAY_MIGRATION_KEY, nowIso());
  })();
  return true;
}

/** 返回 { db, close } —— 测试里用它拿到一个独立的内存库。 */
export function createDatabase(file = ":memory:") {
  const db = openDatabase(file);
  return {
    db,
    close() {
      db.close();
    },
  };
}
