/**
 * "归属日"的 SQL 表达。
 *
 * date 列不一定是最终归属日：
 *  - auto_day = 1：写入时按当时规则自动归属。读取时用记录的真实时刻和"当前"规则现算，
 *    所以切换一天的起止会把这类记录一起重排；
 *  - auto_day = 0：人手选的归属日（补记）。任何规则下都停在 date。
 *
 * 表达式里留了一个 ? 给 SQLite 的日期修饰符（如 '-4 hours'），调用方必须绑定它。
 * 先减小时再转 localtime，与 dates.js 的 today(clock, dayStartHour) 完全同口径，
 * 也不会在夏令时切换时和 JS 算出差一小时的日期。
 */
export function effectiveDaySql(dateColumn = "date", stampColumn = "created_at", autoColumn = "auto_day") {
  return `CASE WHEN ${autoColumn} = 1 THEN date(${stampColumn}, ?, 'localtime') ELSE ${dateColumn} END`;
}

/** 与 effectiveDaySql 配套的日期修饰符。 */
export function dayModifier(dayStartHour) {
  return `-${dayStartHour} hours`;
}
