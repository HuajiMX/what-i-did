-- what-i-did 数据库结构
-- 所有语句都是幂等的：启动时执行一次即可，不需要迁移引擎（新增列由 db.js 的 ensureColumn 补）。
-- 归属日一律存 'YYYY-MM-DD' 本地日期字符串；真实时刻存 UTC ISO 字符串。
-- 两者分工见 auto_day：自动归属的行按真实时刻 + 当前"一天起止"现算，手动补记的行以 date 为准。

CREATE TABLE IF NOT EXISTS tags (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL UNIQUE,
  icon       TEXT    NOT NULL,
  color      TEXT    NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL
);

-- 一行 = 一次活动。同一天同一 tag 记两次 = 两行。
-- 不存 count 字段：次数由 COUNT(*) 天然得出，不必维护。
-- auto_day = 1：date 是写入时按当时规则自动算的，读取时用 logged_at 与当前规则现算；
-- auto_day = 0：date 是人手选的归属日（点日历补记），任何规则下都不动。
CREATE TABLE IF NOT EXISTS activities (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  date      TEXT    NOT NULL,
  auto_day  INTEGER NOT NULL DEFAULT 0,
  tag_id    INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  logged_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activities_date ON activities(date);
CREATE INDEX IF NOT EXISTS idx_activities_tag_date ON activities(tag_id, date);

-- auto_day 的含义同 activities。
CREATE TABLE IF NOT EXISTS notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT    NOT NULL,
  auto_day   INTEGER NOT NULL DEFAULT 0,
  content    TEXT    NOT NULL,
  created_at TEXT    NOT NULL,
  updated_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_date ON notes(date);

-- 唯一的会话状态。token 主键存 sha256(token)，库文件泄露不等于会话可被冒用。
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip         TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 运行期可改的站点配置（key-value）：站点 title / subtitle / description，
-- 以及一天的起始小时 day.start_hour（0 或 4）。未写入时由 server/src/site.js
-- 提供默认值，因此不需要 seed 数据。
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
