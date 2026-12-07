/**
 * 站点信息（title / subtitle / description）与一天的起止（dayStartHour）。
 *
 * 存在 settings 表的 key-value 里，而不是环境变量：
 *  ① 后台表单改完立即生效，不必重启进程；
 *  ② 这些值属于数据，和 Tag、随手记一样应该进数据库备份。
 *  ③ dayStartHour 决定"今天"落在哪个日期上，前后端必须读同一份配置。
 *
 * 默认值同时是"表里还没有记录"时的读取结果，所以 schema.sql 不需要 seed。
 * 前端 web/src/state/site.tsx 里有一份仅供加载失败时兜底的同样默认值，改动时两边同步。
 */

export const DEFAULT_SITE = Object.freeze({
  title: "我做了什么",
  subtitle: "生活记录与统计",
  description: "个人生活记录与统计：日历活动、随手记与时段统计",
  /** 一天从几点开始。默认 4：凌晨 4 点前记的内容算前一天，符合熬夜作息。 */
  dayStartHour: 4,
});

/** 可选的一天起始小时。默认 4 点在前：后台下拉框直接按这个顺序渲染。 */
export const DAY_START_HOURS = Object.freeze([4, 0]);

export const SITE_LIMITS = Object.freeze({
  title: 40,
  subtitle: 60,
  description: 200,
});

export const SITE_KEYS = Object.freeze({
  title: "site.title",
  subtitle: "site.subtitle",
  description: "site.description",
  dayStartHour: "day.start_hour",
});

/** 读取站点信息；缺失的键逐项回落到默认值（部分写入也不会让接口返回 undefined）。 */
export function readSiteSettings(db) {
  const rows = db
    .prepare("SELECT key, value FROM settings WHERE key IN (?, ?, ?, ?)")
    .all(SITE_KEYS.title, SITE_KEYS.subtitle, SITE_KEYS.description, SITE_KEYS.dayStartHour);
  const values = new Map(rows.map((row) => [row.key, row.value]));

  return {
    title: values.get(SITE_KEYS.title) ?? DEFAULT_SITE.title,
    subtitle: values.get(SITE_KEYS.subtitle) ?? DEFAULT_SITE.subtitle,
    description: values.get(SITE_KEYS.description) ?? DEFAULT_SITE.description,
    dayStartHour: normalizeDayStartHour(values.get(SITE_KEYS.dayStartHour)),
  };
}

/**
 * 把数据库里的字符串规范化为 0 / 4。
 * 库被手工改过、或将来写进了别的值，都回落到默认值，而不是让 NaN 流进日期计算。
 */
export function normalizeDayStartHour(value) {
  const hour = Number.parseInt(String(value ?? ""), 10);
  return DAY_START_HOURS.includes(hour) ? hour : DEFAULT_SITE.dayStartHour;
}

/** 只读这一项：统计接口每次都要用它判定"今天"，不必把标题与描述也查出来。 */
export function readDayStartHour(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(SITE_KEYS.dayStartHour);
  return normalizeDayStartHour(row?.value);
}

/**
 * 页面名映射。与 web/src/App.tsx 的 pageLabel 保持一致：
 * 服务端注入首屏标题，前端接管后续 SPA 导航，两边算出的标题必须相同，否则刷新会闪一下。
 */
export function pageLabel(pathname) {
  if (pathname.startsWith("/stats")) return "统计";
  if (pathname.startsWith("/notes")) return "随手记";
  if (pathname.startsWith("/tags")) return "管理";
  if (pathname.startsWith("/login")) return "登录";
  return "日历";
}

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** 站点文案来自后台输入，注入 HTML 前必须转义。 */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** 替换或插入一条 meta。name 是程序常量，不参与转义；content 必须转义。 */
function setMetaTag(html, name, value) {
  const pattern = new RegExp(`<meta\\s+name=["']${name}["'][^>]*>`, "i");
  const tag = `<meta name="${name}" content="${escapeHtml(value)}" />`;
  return pattern.test(html) ? html.replace(pattern, () => tag) : html.replace(/<\/head>/i, () => `  ${tag}\n</head>`);
}

/**
 * 把数据库里的站点信息写进 index.html 的 <title> 与 meta description。
 *
 * 这一步在服务端完成，而不是只靠前端 useEffect：搜索引擎和其他不执行 JS 的抓取器
 * 看到的是首屏 HTML，必须在这里就已经是配置后的标题与描述。
 */
export function renderIndexHtml(html, site, pathname = "/") {
  const page = pageLabel(pathname);
  const documentTitle = site.title ? (page ? `${page} · ${site.title}` : site.title) : page;
  const titleTag = `<title>${escapeHtml(documentTitle)}</title>`;
  const description = escapeHtml(site.description ?? "");

  let output = html;
  if (/<title>[\s\S]*?<\/title>/i.test(output)) {
    output = output.replace(/<title>[\s\S]*?<\/title>/i, () => titleTag);
  } else {
    output = output.replace(/<\/head>/i, () => `  ${titleTag}\n</head>`);
  }

  const descriptionPattern = /<meta\s+name=["']description["'][^>]*>/i;
  if (description) {
    const descriptionTag = `<meta name="description" content="${description}" />`;
    if (descriptionPattern.test(output)) {
      output = output.replace(descriptionPattern, () => descriptionTag);
    } else {
      output = output.replace(/<\/head>/i, () => `  ${descriptionTag}\n</head>`);
    }
  } else {
    output = output.replace(descriptionPattern, "");
  }

  // 给前端首屏水合用的原始值。不能用 <title> 反推：它带「页面名 ·」前缀。
  // 这三条始终输出（即使值为空），SiteProvider 才能区分"服务端已注入"和"没有这份数据"，
  // 否则它会在接口返回前先闪一下打包时的默认文案。
  output = setMetaTag(output, "site-title", site.title ?? "");
  output = setMetaTag(output, "site-subtitle", site.subtitle ?? "");
  output = setMetaTag(output, "site-description", site.description ?? "");
  // 一天的起止决定"今天"落在哪个日期上。首屏就必须拿到：否则凌晨打开页面会先按
  // 默认的 4 点渲染，再被接口纠正，选中日期会跳一下。
  output = setMetaTag(output, "site-day-start-hour", String(site.dayStartHour ?? DEFAULT_SITE.dayStartHour));

  return output;
}
