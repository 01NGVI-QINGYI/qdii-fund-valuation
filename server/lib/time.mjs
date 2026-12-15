/**
 * 时间与交易时段。
 *
 * 全部以北京时间（Asia/Shanghai）为准。服务器可能跑在任意时区，
 * 所以这里不依赖本机 TZ，统一用 Intl 把瞬时转成北京时间的各个字段。
 */

const CN_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  weekday: 'short',
});

/** 把瞬时拆成北京时间各字段。 */
export function cnParts(date = new Date()) {
  const parts = Object.fromEntries(
    CN_FMT.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour) % 24;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: weekdayMap[parts.weekday] ?? 0,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + Number(parts.minute),
  };
}

export function cnNow(date = new Date()) {
  const p = cnParts(date);
  const pad = (n) => String(n).padStart(2, '0');
  return `${p.date} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** 美国夏令时：3 月第二个周日 02:00 → 11 月第一个周日 02:00（当地）。 */
export function isUsDst(date = new Date()) {
  const y = date.getUTCFullYear();
  const nthSunday = (month, n) => {
    // month 0-based；返回该月第 n 个周日的 UTC 日号
    const first = new Date(Date.UTC(y, month, 1));
    const offset = (7 - first.getUTCDay()) % 7;
    return 1 + offset + (n - 1) * 7;
  };
  const start = Date.UTC(y, 2, nthSunday(2, 2), 7); // 02:00 EST = 07:00 UTC
  const end = Date.UTC(y, 10, nthSunday(10, 1), 6); // 02:00 EDT = 06:00 UTC
  return date.getTime() >= start && date.getTime() < end;
}

/** 美股 23/5 时段（北京时间，分钟数）。 */
function usSchedule(date = new Date()) {
  const dst = isUsDst(date);
  const offset = (dst ? 12 : 13) * 60;
  const shift = (h, m = 0) => (h * 60 + m + offset) % 1440;
  return {
    dst,
    nightStart: shift(21),
    nightEnd: shift(3, 55),
    transitionEnd: shift(4),
    preStart: shift(4),
    openStart: shift(9, 30),
    afterStart: shift(16),
    afterEnd: shift(20),
  };
}

/**
 * 交易时段（北京时间，分钟数）。
 * 美股按 Nasdaq 23/5 时段：新增美东 21:00–次日 03:55 夜盘，
 * 03:55–04:00 为交接，20:00–21:00 为每日维护暂停。
 */
export function sessions(date = new Date()) {
  const us = usSchedule(date);
  return {
    CN: [
      [9 * 60 + 30, 11 * 60 + 30],
      [13 * 60, 15 * 60],
    ],
    HK: [
      [9 * 60 + 30, 12 * 60],
      [13 * 60, 16 * 60],
    ],
    // 东京 09:00–11:30 / 12:30–15:30 JST，日本比北京早 1 小时
    JP: [
      [8 * 60, 10 * 60 + 30],
      [11 * 60 + 30, 14 * 60 + 30],
    ],
    US: [
      [us.nightStart, us.nightEnd],
      [us.preStart, us.openStart],
      [us.openStart, us.afterStart],
      [us.afterStart, us.afterEnd],
    ],
    usDst: us.dst,
  };
}

const MARKET_LABEL = {
  CN: 'A 股',
  HK: '港股',
  JP: '日股',
  US: '美股',
};

export const MARKET_NAME = MARKET_LABEL;

/**
 * 交易进度：当前处在当日交易时段的哪个位置。
 *
 * 按「已交易的分钟数 ÷ 当日应交易的分钟数」算，所以午休期间进度会停住不动
 * ——这比按自然时间线性推进更符合直觉（午休本来就不产生行情）。
 *
 * 美股 23/5 时段由 usPhase 单独处理，其他市场按日内时段计算。
 *
 * @returns {{phase:string, progress:number,
 *            elapsedMin:number, totalMin:number, remainMin:number}}
 */
export function sessionProgress(market, date = new Date()) {
  if (market === 'US') return usPhase(date);
  const ranges = sessions(date)[market] || [];
  const mins = cnParts(date).minutes;
  if (!ranges.length) {
    return { phase: 'closed', progress: 0, elapsedMin: 0, totalMin: 0, remainMin: 0 };
  }

  const totalMin = ranges.reduce((s, [a, b]) => s + (b > a ? b - a : b + 1440 - a), 0);

  /* 单段且跨零点（美股） */
  if (ranges.length === 1 && ranges[0][1] < ranges[0][0]) {
    const [a, b] = ranges[0];
    const end = b + 1440;
    if (mins >= a) {
      const elapsed = mins - a;
      return {
        phase: 'open', progress: Math.min(1, elapsed / totalMin),
        elapsedMin: elapsed, totalMin, remainMin: Math.max(0, end - mins),
      };
    }
    if (mins < b) {
      const elapsed = mins + 1440 - a;
      return {
        phase: 'open', progress: Math.min(1, elapsed / totalMin),
        elapsedMin: elapsed, totalMin, remainMin: Math.max(0, end - (mins + 1440)),
      };
    }
    // 开盘前 / 收盘后：判断离哪一端更近
    const beforeOpen = a - mins;
    if (beforeOpen <= 12 * 60) {
      return { phase: 'pre', progress: 0, elapsedMin: 0, totalMin, remainMin: totalMin };
    }
    return { phase: 'closed', progress: 1, elapsedMin: totalMin, totalMin, remainMin: 0 };
  }

  /* 两段（A 股 / 港股 / 日股），含午休 */
  let elapsed = 0;
  for (let i = 0; i < ranges.length; i++) {
    const [a, b] = ranges[i];
    if (mins < a) {
      return {
        phase: i === 0 ? 'pre' : 'break',
        progress: elapsed / totalMin,
        elapsedMin: elapsed, totalMin, remainMin: totalMin - elapsed,
      };
    }
    if (mins < b) {
      const done = elapsed + (mins - a);
      return {
        phase: 'open', progress: done / totalMin,
        elapsedMin: done, totalMin, remainMin: totalMin - done,
      };
    }
    elapsed += b - a;
  }
  return { phase: 'closed', progress: 1, elapsedMin: totalMin, totalMin, remainMin: 0 };
}

/** 分钟数 -> "1 小时 25 分" */
export function humanMinutes(m) {
  const v = Math.max(0, Math.round(m));
  const h = Math.floor(v / 60);
  const mm = v % 60;
  if (h && mm) return `${h} 小时 ${mm} 分`;
  if (h) return `${h} 小时`;
  return `${mm} 分`;
}

/** 下一个工作日的北京时间夜盘开市还需多少分钟。 */
function minutesUntilNextUsOpen(parts, nightStart) {
  const businessDay = parts.weekday >= 1 && parts.weekday <= 5;
  if (businessDay && parts.minutes < nightStart) return nightStart - parts.minutes;
  const daysAhead = parts.weekday === 6 ? 2 : parts.weekday === 0 ? 1 : 1;
  return daysAhead * 1440 + nightStart - parts.minutes;
}

/**
 * 美股 23/5 阶段（北京时间）。每个交易日从当天夜盘开始，交易到次日
 * 盘后结束；交易日凌晨的常规盘和盘后归属前一个北京时间交易日。
 *
 * 周末按 Nasdaq 的 Sunday evening–Friday evening 周期处理；美国交易所
 * 节假日未单独建表。
 */
export function usPhase(date = new Date()) {
  const p = cnParts(date);
  const schedule = usSchedule(date);
  const {
    dst, nightStart, nightEnd, transitionEnd, preStart,
    openStart, afterStart, afterEnd,
  } = schedule;
  const m = p.minutes;
  const previous = cnParts(new Date(date.getTime() - 86400000));
  const isSessionDay = (wd) => wd >= 1 && wd <= 5;
  const isBusinessDay = (weekday) => isSessionDay(weekday);
  const nightMinutes = nightEnd - nightStart;
  const preMinutes = openStart - preStart;
  const regularMinutes = afterStart + 1440 - openStart;
  const totalMin = nightMinutes + preMinutes + regularMinutes + (afterEnd - afterStart);

  let phase = 'gap';
  let elapsedMin = 0;
  let tradingDayCn = null;
  let candidateWeekday = null;
  if (m >= nightStart && m < nightEnd) {
    phase = 'overnight'; candidateWeekday = p.weekday; tradingDayCn = p.date;
    elapsedMin = m - nightStart;
  } else if (m >= nightEnd && m < transitionEnd) {
    phase = 'transition'; candidateWeekday = p.weekday; tradingDayCn = p.date;
    elapsedMin = nightMinutes;
  } else if (m >= preStart && m < openStart) {
    phase = 'pre'; candidateWeekday = p.weekday; tradingDayCn = p.date;
    elapsedMin = nightMinutes + m - preStart;
  } else if (m >= openStart) {
    phase = 'open'; candidateWeekday = p.weekday; tradingDayCn = p.date;
    elapsedMin = nightMinutes + preMinutes + m - openStart;
  } else if (m < afterStart) {
    phase = 'open'; candidateWeekday = previous.weekday; tradingDayCn = previous.date;
    elapsedMin = nightMinutes + preMinutes + m + 1440 - openStart;
  } else if (m < afterEnd) {
    phase = 'after'; candidateWeekday = previous.weekday; tradingDayCn = previous.date;
    elapsedMin = nightMinutes + preMinutes + regularMinutes + m - afterStart;
  } else if (m < nightStart) {
    phase = 'maintenance'; candidateWeekday = previous.weekday;
    elapsedMin = totalMin;
  }

  const maintenanceDay = phase === 'maintenance' && isBusinessDay(candidateWeekday);
  if (phase !== 'gap' && phase !== 'maintenance' && !isBusinessDay(candidateWeekday)) {
    phase = 'gap';
    tradingDayCn = null;
    elapsedMin = 0;
  } else if (phase === 'maintenance' && !maintenanceDay) {
    phase = 'gap';
    elapsedMin = 0;
  }

  const LABEL = {
    overnight: '隔夜盘', pre: '盘前', open: '常规盘', after: '盘后',
    transition: '时段交接', maintenance: '维护暂停', gap: '休市',
  };
  const win = (a, b) => `${fmtMin(a)} – ${fmtMin(b)}`;
  const WINDOW = {
    overnight: win(nightStart, nightEnd),
    transition: win(nightEnd, transitionEnd),
    pre: win(preStart, openStart),
    open: `${fmtMin(openStart)} – 次日 ${fmtMin(afterStart)}`,
    after: win(afterStart, afterEnd),
    maintenance: win(afterEnd, nightStart),
    gap: `夜盘 ${fmtMin(nightStart)} 开始`,
  };
  const window = WINDOW[phase];
  const open = ['overnight', 'pre', 'open', 'after'].includes(phase);
  const nextOpenMin = phase === 'gap'
    ? minutesUntilNextUsOpen(p, nightStart)
    : phase === 'maintenance'
      ? minutesUntilNextUsOpen(p, nightStart)
      : Math.max(0, totalMin - elapsedMin);
  const progress = Math.min(1, elapsedMin / totalMin);
  const session = [
    `夜盘 ${win(nightStart, nightEnd)}`,
    `盘前 ${win(preStart, openStart)}`,
    `常规 ${fmtMin(openStart)} – 次日 ${fmtMin(afterStart)}`,
    `盘后 ${win(afterStart, afterEnd)}`,
    `维护 ${win(afterEnd, nightStart)}`,
  ].join(' / ');

  return {
    phase,
    label: LABEL[phase],
    window,
    bounds: { nightStart, nightEnd, transitionEnd, preStart, openStart, afterStart, afterEnd },
    dst,
    open,
    tradingDayCn,
    progress,
    elapsedMin,
    totalMin,
    remainMin: phase === 'gap' || phase === 'maintenance'
      ? nextOpenMin
      : Math.max(0, totalMin - elapsedMin),
    session,
    sessionShort: '23/5',
  };
}

function fmtMin(mins) {
  const m = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * 判断某个市场此刻的状态。
 * 注意美股跨零点，需要看"昨天开的盘"。
 */
export function marketStatus(market, date = new Date()) {
  const p = cnParts(date);
  const s = sessions(date);
  const ranges = s[market] || [];
  const weekend = p.weekday === 0 || p.weekday === 6;

  const inRange = (m, [a, b]) => (a <= b ? m >= a && m < b : m >= a || m < b);

  if (market === 'US') {
    const phase = usPhase(date);
    const weekend = p.weekday === 0 || p.weekday === 6;
    return {
      market,
      label: MARKET_LABEL[market],
      ...phase,
      note: phase.open ? (phase.dst ? '夏令时' : '冬令时') : weekend ? '周末休市' : '',
    };
  }

  const openNow = !weekend && ranges.some((r) => inRange(p.minutes, r));
  const SESSION_TEXT = {
    CN: '09:30 – 11:30 / 13:00 – 15:00',
    HK: '09:30 – 12:00 / 13:00 – 16:00',
    JP: '08:00 – 10:30 / 11:30 – 14:30',
  };
  // 只有两段时给一个"首开 – 末收"的紧凑描述，方便放进窄条
  const SHORT = { CN: '09:30–15:00', HK: '09:30–16:00', JP: '08:00–14:30' };
  const prog = sessionProgress(market, date);
  return {
    market,
    label: MARKET_LABEL[market],
    open: openNow,
    session: SESSION_TEXT[market] || '',
    sessionShort: SHORT[market] || SESSION_TEXT[market] || '',
    tradingDayCn: p.date,
    note: weekend ? '周末休市' : '',
    ...prog,
    // 周末没有当日交易时段，进度条不该显示成"已走完"
    ...(weekend ? { phase: 'closed', progress: 0, elapsedMin: 0, remainMin: prog.totalMin } : {}),
  };
}

export function allMarketStatus(date = new Date()) {
  return {
    CN: marketStatus('CN', date),
    HK: marketStatus('HK', date),
    JP: marketStatus('JP', date),
    US: marketStatus('US', date),
    now: cnNow(date),
    nowDate: cnParts(date).date,
    nowMinutes: cnParts(date).minutes,
    weekday: cnParts(date).weekday,
  };
}

/** 'YYYY-MM-DD' + n 天。 */
export function shiftDate(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Nasdaq 的交易日从美东前一日 21:00 开始。
 * 交易所本地时间 21:00–23:59 的报价，归属下一自然日交易日。
 */
export function usTradeDate(localDate, localTime) {
  if (!localDate) return null;
  const match = /^(\d{2}):(\d{2})/.exec(String(localTime || ''));
  if (!match) return localDate;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute >= 21 * 60 ? shiftDate(localDate, 1) : localDate;
}

/** 北京时间今天（YYYY-MM-DD）。 */
export function todayCn(date = new Date()) {
  return cnParts(date).date;
}

/**
 * 两个日期字符串相差的自然日数（a - b）。
 */
export function daysBetween(a, b) {
  const pa = a.split('-').map(Number);
  const pb = b.split('-').map(Number);
  const ta = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const tb = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((ta - tb) / 86400000);
}
