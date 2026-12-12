import { Hono } from "hono";
import { normalizeRange, today } from "../dates.js";
import { dayModifier, effectiveDaySql } from "../daySql.js";
import { readDayStartHour } from "../site.js";
import { readJsonBody, requireDate, requireInt, requireString, ValidationError, MAX_NOTE_LENGTH } from "../validate.js";

/**
 * 随手记：一天可写多条，纯文本。
 *
 * date / auto_day 的分工见 schema.sql：
 *  - 自动归属（auto_day=1）按 created_at + 当前规则现算，切换规则会跟着重排；
 *  - 手动补记（auto_day=0）永远停在 date。
 */
export function noteRoutes({ db, clock = () => new Date() }) {
  const routes = new Hono();
  const day = effectiveDaySql("date", "created_at");

  const selectRange = db.prepare(`
    SELECT day AS date, id FROM (SELECT ${day} AS day, id FROM notes)
    WHERE day >= ? AND day <= ?
    ORDER BY day ASC, id ASC
  `);
  const selectDay = db.prepare(`
    SELECT id, day AS date, content, created_at, updated_at
    FROM (SELECT id, ${day} AS day, content, created_at, updated_at FROM notes)
    WHERE day = ?
    ORDER BY created_at ASC, id ASC
  `);
  const selectRecent = db.prepare(`
    SELECT id, day AS date, content, created_at, updated_at
    FROM (SELECT id, ${day} AS day, content, created_at, updated_at FROM notes)
    ORDER BY day DESC, created_at DESC
    LIMIT ?
  `);
  const selectOne = db.prepare(`
    SELECT id, day AS date, content, created_at, updated_at
    FROM (SELECT id, ${day} AS day, content, created_at, updated_at FROM notes)
    WHERE id = ?
  `);
  /** 编辑时要知道库里的原始 date 与自动/手动标记，不能用现算出来的日 */
  const selectRaw = db.prepare("SELECT id, date, auto_day, content, created_at, updated_at FROM notes WHERE id = ?");
  const insert = db.prepare("INSERT INTO notes (date, auto_day, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)");
  const remove = db.prepare("DELETE FROM notes WHERE id = ?");
  const countRange = db.prepare(
    `SELECT COUNT(*) AS c FROM (SELECT ${day} AS day FROM notes) WHERE day >= ? AND day <= ?`,
  );
  /** 有记录的年份：年份筛选只列出这些，避免出现一堆永远空着的年份 */
  const selectYears = db.prepare(
    `SELECT DISTINCT substr(day, 1, 4) AS year FROM (SELECT ${day} AS day FROM notes) ORDER BY year DESC`,
  );

  /** 贡献图数据：区间内按天计数 + 总数。前端按周对齐补空格子。 */
  routes.get("/", (c) => {
    const from = c.req.query("from");
    const to = c.req.query("to");
    if (!from || !to) throw new ValidationError("必须提供 from 与 to 参数");
    const range = normalizeRange({ from, to });
    const modifier = dayModifier(readDayStartHour(db));
    const counts = {};
    for (const row of selectRange.all(modifier, range.from, range.to)) {
      counts[row.date] = (counts[row.date] ?? 0) + 1;
    }
    return c.json({
      from: range.from,
      to: range.to,
      counts,
      total: countRange.get(modifier, range.from, range.to).c,
    });
  });

  routes.get("/day", (c) => {
    const date = requireDate(c.req.query("date"), "date");
    return c.json({ date, notes: selectDay.all(dayModifier(readDayStartHour(db)), date) });
  });

  /** 有记录的年份（降序）。年份筛选只列这些，避免出现一排点进去空空的年份 */
  routes.get("/years", (c) =>
    c.json({
      years: selectYears
        .all(dayModifier(readDayStartHour(db)))
        .map((row) => Number.parseInt(row.year, 10)),
    }),
  );

  routes.get("/recent", (c) => {
    const limit = Math.min(Math.max(Number.parseInt(c.req.query("limit") ?? "20", 10) || 20, 1), 100);
    return c.json({ notes: selectRecent.all(dayModifier(readDayStartHour(db)), limit) });
  });

  routes.post("/", async (c) => {
    const body = await readJsonBody(c);
    const date = requireDate(body.date, "date");
    const content = requireString(body.content, "content", { max: MAX_NOTE_LENGTH });
    const hour = readDayStartHour(db);
    const now = clock();
    const stamp = now.toISOString();
    // 选的就是"当前规则下的今天" → 自动归属，以后切换规则会重排；否则是补记，固定不变
    const autoDay = date === today(now, hour) ? 1 : 0;
    const info = insert.run(date, autoDay, content, stamp, stamp);
    return c.json({ note: selectOne.get(dayModifier(hour), info.lastInsertRowid) }, 201);
  });

  routes.patch("/:id", async (c) => {
    const id = requireInt(Number(c.req.param("id")), "id", { min: 1 });
    const current = selectRaw.get(id);
    if (!current) return c.json({ error: "随手记不存在" }, 404);
    const body = await readJsonBody(c);
    const content = body.content === undefined ? current.content : requireString(body.content, "content", { max: MAX_NOTE_LENGTH });
    const date = body.date === undefined ? current.date : requireDate(body.date, "date");
    // 只改内容时保留自动/手动标记；显式改日期等于人工指定归属日，转为手动
    const autoDay = body.date === undefined ? current.auto_day : 0;
    db.prepare("UPDATE notes SET content = ?, date = ?, auto_day = ?, updated_at = ? WHERE id = ?").run(
      content,
      date,
      autoDay,
      clock().toISOString(),
      id,
    );
    return c.json({ note: selectOne.get(dayModifier(readDayStartHour(db)), id) });
  });

  routes.delete("/:id", (c) => {
    const id = requireInt(Number(c.req.param("id")), "id", { min: 1 });
    if (!selectRaw.get(id)) return c.json({ error: "随手记不存在" }, 404);
    remove.run(id);
    return c.json({ removed: { id } });
  });

  return routes;
}
