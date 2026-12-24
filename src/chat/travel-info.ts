/**
 * 出行参考信息查询：出行时间段解析 + 天气 + 法定节假日 + 高速免费规则。
 * 全部本地计算 + 免费公开天气接口，失败时静默降级，绝不影响路线生成主流程。
 */

export interface WeatherDay {
  date: string;
  desc: string;
  maxTemp: number;
  minTemp: number;
  rainProb: number;
}

export interface HolidayHit {
  name: string;
  start: string;
  end: string;
  tollFree: boolean;
}

export interface TravelInfoPayload {
  dateRange: string;
  destination: string;
  weather: {
    available: boolean;
    note?: string;
    days: WeatherDay[];
  };
  holidays: HolidayHit[];
  tollFree: {
    applies: boolean;
    summary: string;
  };
  /** 注入 AI 上下文的精简文本，不强制前端展示 */
  summaryLines: string[];
}

interface DateRange {
  start: string;
  end: string;
}

interface HolidayDef extends HolidayHit {}

/** 国务院办公厅公布的 2026、2027 年法定节假日放假调休安排 */
const HOLIDAYS: HolidayDef[] = [
  // 2026 年（国办发明电〔2025〕号）
  { name: '元旦', start: '2026-01-01', end: '2026-01-03', tollFree: false },
  { name: '春节', start: '2026-02-15', end: '2026-02-23', tollFree: true },
  { name: '清明节', start: '2026-04-04', end: '2026-04-06', tollFree: true },
  { name: '劳动节', start: '2026-05-01', end: '2026-05-05', tollFree: true },
  { name: '端午节', start: '2026-06-19', end: '2026-06-21', tollFree: false },
  { name: '中秋节', start: '2026-09-25', end: '2026-09-27', tollFree: false },
  { name: '国庆节', start: '2026-10-01', end: '2026-10-07', tollFree: true },
  // 2027 年（国办发明电〔2026〕10 号）
  { name: '元旦', start: '2027-01-01', end: '2027-01-03', tollFree: false },
  { name: '春节', start: '2027-02-05', end: '2027-02-13', tollFree: true },
  { name: '清明节', start: '2027-04-03', end: '2027-04-05', tollFree: true },
  { name: '劳动节', start: '2027-05-01', end: '2027-05-05', tollFree: true },
  { name: '端午节', start: '2027-06-09', end: '2027-06-09', tollFree: false },
  { name: '中秋节', start: '2027-09-15', end: '2027-09-15', tollFree: false },
  { name: '国庆节', start: '2027-10-01', end: '2027-10-07', tollFree: true },
];

/** 常见旅游城市经纬度（用于 Open-Meteo 天气查询） */
const CITY_COORDS: Record<string, [number, number]> = {
  北京: [39.9042, 116.4074], 上海: [31.2304, 121.4737], 广州: [23.1291, 113.2644],
  深圳: [22.5431, 114.0579], 成都: [30.6598, 104.0657], 杭州: [30.2741, 120.1551],
  重庆: [29.563, 106.5516], 西安: [34.3416, 108.9398], 南京: [32.0603, 118.7969],
  苏州: [31.2989, 120.5853], 武汉: [30.5928, 114.3055], 长沙: [28.2282, 112.9388],
  青岛: [36.0671, 120.3826], 厦门: [24.4798, 118.0894], 昆明: [25.0389, 102.7183],
  大理: [25.6065, 100.2676], 丽江: [26.8721, 100.2299], 三亚: [18.2528, 109.5119],
  海口: [20.044, 110.1999], 桂林: [25.2736, 110.2904], 阳朔: [24.7784, 110.4966],
  张家界: [29.1171, 110.4791], 黄山: [29.7147, 118.3376], 九寨沟: [33.26, 103.92],
  拉萨: [29.6525, 91.1721], 哈尔滨: [45.8038, 126.5349], 长春: [43.8171, 125.3235],
  沈阳: [41.8057, 123.4315], 大连: [38.914, 121.6147], 天津: [39.3434, 117.3616],
  济南: [36.6512, 117.1201], 郑州: [34.7466, 113.6254], 合肥: [31.8206, 117.2272],
  福州: [26.0745, 119.2965], 南昌: [28.6829, 115.8582], 贵阳: [26.647, 106.6302],
  南宁: [22.817, 108.3665], 兰州: [36.0611, 103.8343], 西宁: [36.6171, 101.7782],
  银川: [38.4872, 106.2309], 乌鲁木齐: [43.8256, 87.6168], 呼和浩特: [40.8426, 111.7492],
  太原: [37.8706, 112.5489], 石家庄: [38.0428, 114.5149], 无锡: [31.4912, 120.3119],
  宁波: [29.8683, 121.544], 温州: [27.9944, 120.6994], 洛阳: [34.6197, 112.454],
  开封: [34.7971, 114.3079], 扬州: [32.3936, 119.4129], 镇江: [32.1879, 119.4251],
  常州: [31.8113, 119.974], 常熟: [31.6545, 120.7458], 南通: [31.9802, 120.8943], 泉州: [24.8741, 118.6757],
  珠海: [22.271, 113.5767], 佛山: [23.0218, 113.1219], 东莞: [23.0207, 113.7518],
  潮州: [23.6569, 116.6226], 汕头: [23.3541, 116.6818], 景德镇: [29.2688, 117.1784],
  婺源: [29.2499, 117.8615], 乌镇: [30.7446, 120.4887], 西塘: [30.9457, 120.8883],
  凤凰: [27.9481, 109.5993], 敦煌: [40.1421, 94.6619], 阿勒泰: [47.8484, 88.1397],
  呼伦贝尔: [49.2119, 119.7657], 延吉: [42.9043, 129.5086], 北海: [21.4813, 109.119],
  西双版纳: [22.0077, 100.7978], 香格里拉: [27.8268, 99.7064], 稻城: [29.0378, 100.2986],
  泰安: [36.2013, 117.0865], 乐山: [29.5522, 103.7656], 峨眉山: [29.5435, 103.3332],
  华阴: [34.5736, 110.0925], 十堰: [32.6287, 110.7918], 池州: [30.6636, 117.491],
  舟山: [29.9857, 122.2072], 湖州: [30.8942, 120.0863], 阿坝: [31.8994, 102.2246],
  渭南: [34.4994, 109.5104], 绵阳: [31.467, 104.6795], 德阳: [31.1269, 104.3959],
};

/** 英文城市名别名，便于用户直接输入英文目的地时也能查天气 */
const ENGLISH_CITY: Record<string, string> = {
  chengdu: '成都', hangzhou: '杭州', beijing: '北京', shanghai: '上海',
  guangzhou: '广州', shenzhen: '深圳', chongqing: '重庆', xian: '西安',
  xianyang: '咸阳', nanjing: '南京', suzhou: '苏州', wuhan: '武汉',
  changsha: '长沙', qingdao: '青岛', xiamen: '厦门', kunming: '昆明',
  dali: '大理', lijiang: '丽江', sanya: '三亚', guilin: '桂林',
  yangshuo: '阳朔', zhangjiajie: '张家界', huangshan: '黄山', lhasa: '拉萨',
  harbin: '哈尔滨', changchun: '长春', shenyang: '沈阳', dalian: '大连',
  tianjin: '天津', jinan: '济南', zhengzhou: '郑州', hefei: '合肥',
  fuzhou: '福州', nanchang: '南昌', guiyang: '贵阳', nanning: '南宁',
  haikou: '海口', dunhuang: '敦煌', luoyang: '洛阳', kaifeng: '开封',
  yangzhou: '扬州', wuxi: '无锡', ningbo: '宁波', zhuhai: '珠海',
};

const WEATHER_DESC: Record<number, string> = {
  0: '晴', 1: '晴间多云', 2: '多云', 3: '阴',
  45: '雾', 48: '雾凇',
  51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻雨', 57: '强冻雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '强冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '阵雨', 81: '强阵雨', 82: '暴雨', 85: '阵雪', 86: '强阵雪',
  95: '雷阵雨', 96: '雷暴伴冰雹', 99: '强雷暴伴冰雹',
};

/** 取中国时区今天日期 YYYY-MM-DD */
function todayInChina(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseIsoDate(text: string): string | null {
  const m = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return toIsoDate(y, mo, d);
}

function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + delta));
  return date.toISOString().slice(0, 10);
}

function daysBetween(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  return Math.round((e - s) / 86_400_000);
}

/**
 * 解析用户给出的出行时间段。支持：
 *  2026-12-24 / 2026/12/24 ~ 2026/12/26 / 12月24日-26日 /
 *  今天、明天、后天、本周末、下周末、下周、元旦、春节、清明、五一、端午、中秋、国庆
 */
export function resolveDateRange(input?: string, days?: number): DateRange | null {
  if (!input) return null;
  const text = input
    .replace(/[“”"，,。]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;

  const today = todayInChina();
  const year = Number(today.slice(0, 4));

  // 1) 显式区间 YYYY-MM-DD ~ YYYY-MM-DD
  const isoRange = text.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*(?:至|到|~|～|-|—)\s*(\d{4})?[-/.年]?(\d{1,2})[-/.月](\d{1,2})日?/);
  if (isoRange) {
    const start = toIsoDate(Number(isoRange[1]), Number(isoRange[2]), Number(isoRange[3]));
    const endYear = isoRange[4] ? Number(isoRange[4]) : Number(isoRange[1]);
    const end = toIsoDate(endYear, Number(isoRange[5]), Number(isoRange[6]));
    return end >= start ? { start, end } : { start: end, end: start };
  }

  // 2) 单个完整日期 YYYY-MM-DD / YYYY年M月D日
  const singleIso = text.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
  if (singleIso) {
    const start = toIsoDate(Number(singleIso[1]), Number(singleIso[2]), Number(singleIso[3]));
    return { start, end: addDays(start, Math.max(1, days || 1) - 1) };
  }

  // 3) 节假日名称（优先按官方放假表匹配）
  const holidayAliases: Array<[RegExp, string]> = [
    [/元旦|新年/, '元旦'],
    [/春节|过年|除夕/, '春节'],
    [/清明/, '清明节'],
    [/劳动节|五一/, '劳动节'],
    [/端午/, '端午节'],
    [/中秋/, '中秋节'],
    [/国庆|十一/, '国庆节'],
  ];
  for (const [re, name] of holidayAliases) {
    if (re.test(text)) {
      const hit = [...HOLIDAYS].reverse().find((h) => h.name === name && h.end >= today);
      if (hit) return { start: hit.start, end: hit.end };
    }
  }

  // 4) M月D日 / M月D日-M月D日（无年份，自动取今年或明年）
  const monthDayRange = text.match(/(\d{1,2})月(\d{1,2})日?\s*(?:至|到|~|～|-|—)\s*(\d{1,2})月(\d{1,2})日?/);
  if (monthDayRange) {
    let start = toIsoDate(year, Number(monthDayRange[1]), Number(monthDayRange[2]));
    let end = toIsoDate(year, Number(monthDayRange[3]), Number(monthDayRange[4]));
    if (start < today) { start = toIsoDate(year + 1, Number(monthDayRange[1]), Number(monthDayRange[2])); end = toIsoDate(year + 1, Number(monthDayRange[3]), Number(monthDayRange[4])); }
    return end >= start ? { start, end } : { start: end, end: start };
  }
  const monthDay = text.match(/(\d{1,2})月(\d{1,2})日?/);
  if (monthDay) {
    let start = toIsoDate(year, Number(monthDay[1]), Number(monthDay[2]));
    if (start < today) start = toIsoDate(year + 1, Number(monthDay[1]), Number(monthDay[2]));
    return { start, end: addDays(start, Math.max(1, days || 1) - 1) };
  }

  // 5) 相对时间
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0=周日
  const thisSaturday = addDays(today, (6 - weekday + 7) % 7);
  const relativeMap: Array<[RegExp, () => DateRange]> = [
    [/今天|今日/, () => ({ start: today, end: today })],
    [/明天|明日/, () => ({ start: addDays(today, 1), end: addDays(today, 1) })],
    [/后天/, () => ({ start: addDays(today, 2), end: addDays(today, 2) })],
    [/下周末|下个周末/, () => ({ start: addDays(thisSaturday, 7), end: addDays(thisSaturday, 8) })],
    [/本周末|这周末|这个周末|周末/, () => ({ start: thisSaturday, end: addDays(thisSaturday, 1) })],
    [/下周|下个星期/, () => ({ start: addDays(thisSaturday, 7), end: addDays(thisSaturday, 13) })],
  ];
  for (const [re, fn] of relativeMap) {
    if (re.test(text)) {
      const range = fn();
      return { start: range.start, end: addDays(range.start, Math.max(1, days || 1) - 1) };
    }
  }

  return null;
}

function findHolidays(range: DateRange): HolidayHit[] {
  return HOLIDAYS.filter((h) => h.start <= range.end && h.end >= range.start).map((h) => ({ ...h }));
}

/** 山名/景区到中心城市的映射，便于按目的地查询天气 */
const PLACE_ALIAS: Record<string, string> = {
  虞山: '常熟', 西湖: '杭州', 灵隐寺: '杭州', 千岛湖: '杭州',
  泰山: '泰安', 报国寺: '峨眉山', 峨眉山: '峨眉山', 伏虎寺: '峨眉山',
  黄山: '黄山', 华山: '华阴', 莫干山: '湖州', 九华山: '池州',
  武当山: '十堰', 普陀山: '舟山', 雁荡山: '温州', 九寨沟: '九寨沟',
  兵马俑: '西安', 外滩: '上海', 故宫: '北京', 鼓浪屿: '厦门',
  洱海: '大理', 玉龙雪山: '丽江', 布达拉宫: '拉萨', 黄龙: '阿坝',
};

/** 查找目的地坐标：先别名与精确匹配，再包含匹配 */
function findCityCoords(destination?: string): { name: string; coords: [number, number] } | null {
  if (!destination) return null;
  const raw = destination.trim();
  const aliasHit = Object.keys(PLACE_ALIAS)
    .sort((a, b) => b.length - a.length)
    .find((place) => raw === place || raw.includes(place));
  const text = aliasHit ? PLACE_ALIAS[aliasHit] : raw;
  if (CITY_COORDS[text]) return { name: text, coords: CITY_COORDS[text] };

  const exact = Object.keys(CITY_COORDS).find((city) => text === city || text === `${city}市`);
  if (exact) return { name: exact, coords: CITY_COORDS[exact] };

  const included = Object.keys(CITY_COORDS)
    .sort((a, b) => b.length - a.length)
    .find((city) => text.includes(city));
  if (included) return { name: included, coords: CITY_COORDS[included] };

  const lower = text.toLowerCase();
  const english = Object.keys(ENGLISH_CITY)
    .sort((a, b) => b.length - a.length)
    .find((name) => new RegExp(`(^|[^a-z])${name}([^a-z]|$)`).test(lower));
  if (english) {
    const chinese = ENGLISH_CITY[english];
    return CITY_COORDS[chinese] ? { name: chinese, coords: CITY_COORDS[chinese] } : null;
  }

  return null;
}

async function fetchWeather(
  coords: [number, number],
  start: string,
  end: string,
): Promise<WeatherDay[] | null> {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(coords[0]));
  url.searchParams.set('longitude', String(coords[1]));
  url.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max');
  url.searchParams.set('timezone', 'Asia/Shanghai');
  url.searchParams.set('start_date', start);
  url.searchParams.set('end_date', end);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url.toString(), { signal: controller.signal });
    if (!res.ok) return null;
    const json: any = await res.json();
    const daily = json?.daily;
    if (!daily || !Array.isArray(daily.time) || !daily.time.length) return null;

    return daily.time.map((date: string, i: number) => ({
      date,
      desc: WEATHER_DESC[Number(daily.weather_code?.[i])] ?? '天气未知',
      maxTemp: Math.round(Number(daily.temperature_2m_max?.[i] ?? 0)),
      minTemp: Math.round(Number(daily.temperature_2m_min?.[i] ?? 0)),
      rainProb: Math.round(Number(daily.precipitation_probability_max?.[i] ?? 0)),
    }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 构建出行参考信息。
 * @param dateText 用户给出的出行时间段
 * @param destination 目的地
 * @param days 游玩天数（用于把单个开始日期扩展成区间）
 */
export async function buildTravelInfo(
  dateText?: string,
  destination?: string,
  days?: number,
): Promise<TravelInfoPayload | null> {
  const rawRange = resolveDateRange(dateText, days);
  if (!rawRange) return null;

  // Open-Meteo 最多预报未来 16 天，超出时截断并注明
  const today = todayInChina();
  const maxEnd = addDays(today, 15);
  const range: DateRange = {
    start: rawRange.start,
    end: rawRange.end > maxEnd ? maxEnd : rawRange.end,
  };
  const truncated = rawRange.end > maxEnd;

  // 节假日与高速免费按用户完整行程区间判断，不受天气 16 天预报窗口限制
  const holidays = findHolidays(rawRange);
  const tollFreeHits = holidays.filter((h) => h.tollFree);
  const destName = destination?.trim() || '';
  const city = findCityCoords(destName);

  let weather: TravelInfoPayload['weather'];
  if (!city) {
    weather = { available: false, note: '暂未匹配到目的地城市坐标，无法查询天气', days: [] };
  } else if (rawRange.end < today || rawRange.start > maxEnd) {
    weather = { available: false, note: '超出 16 天天气预报范围，请临近出发再查询', days: [] };
  } else {
    const queryStart = range.start < today ? today : range.start;
    const daysWeather = await fetchWeather(city.coords, queryStart, range.end);
    weather = daysWeather?.length
      ? { available: true, days: daysWeather }
      : { available: false, note: '天气服务暂时不可用', days: [] };
  }

  let tollFreeSummary: string;
  if (tollFreeHits.length) {
    const detail = tollFreeHits
      .map((h) => `${h.name}（${h.start} 00:00 至 ${h.end} 24:00）`)
      .join('、');
    tollFreeSummary = `高速免费：${detail}，7 座及以下小客车免收通行费（以驶离收费站出口时间为准）；假期首尾日易拥堵，建议错峰出行。`;
  } else if (holidays.length) {
    const names = holidays.map((h) => h.name).join('、');
    tollFreeSummary = `不涉及高速免费：${names}虽为法定假期，但不在春节/清明/劳动节/国庆四项免费范围内，高速正常收费。`;
  } else {
    tollFreeSummary = '不涉及高速免费：该时间段不在春节、清明、劳动节、国庆四个高速免费假期内，高速正常收费。';
  }

  const spanDays = Math.max(1, daysBetween(range.start, range.end) + 1);
  const summaryLines: string[] = [
    `出行时间段：${range.start} ~ ${range.end}（共 ${spanDays} 天）`,
    holidays.length
      ? `涉及法定节假日：${holidays.map((h) => `${h.start}~${h.end} ${h.name}${h.tollFree ? '（高速免费）' : '（高速不免费）'}`).join('；')}`
      : '不涉及法定节假日（普通工作日/周末）',
    tollFreeSummary,
  ];

  if (weather.available) {
    summaryLines.push(
      `目的地（${city!.name}）天气预报：${weather.days.map((d) => `${d.date} ${d.desc} ${d.minTemp}~${d.maxTemp}℃ 降水概率${d.rainProb}%`).join('；')}`,
    );
    summaryLines.push('请在 tips 中结合天气给出穿衣/雨具/户外活动建议，节假日给出人流与错峰建议，高速免费给出出行成本与拥堵提醒。');
  } else {
    summaryLines.push(`天气查询：${weather.note}；不要编造天气，可提醒用户出发前自行查看天气预报。`);
  }
  if (truncated) {
    summaryLines.push('注：用户所选日期超出 16 天预报窗口，仅提供前 16 天参考信息。');
  }

  return {
    dateRange: `${rawRange.start} ~ ${rawRange.end}`,
    destination: city?.name || destName,
    weather,
    holidays,
    tollFree: { applies: tollFreeHits.length > 0, summary: tollFreeSummary },
    summaryLines,
  };
}
