/**
 * 天气查询 /api/weather
 * 支持 dz / ip / adm / hours / from / return 参数，数据源 qweather（和风天气）与 wtr.in 可切换。
 * 密钥与默认源在 .env 配置；不硬编码密钥。
 */
import { clientIp } from '../../http.mjs';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const PROVINCE_CAPITALS = {
  北京: '北京', 上海: '上海', 天津: '天津', 重庆: '重庆', 河北: '石家庄', 山西: '太原',
  辽宁: '沈阳', 吉林: '长春', 黑龙江: '哈尔滨', 江苏: '南京', 浙江: '杭州', 安徽: '合肥',
  福建: '福州', 江西: '南昌', 山东: '济南', 河南: '郑州', 湖北: '武汉', 湖南: '长沙',
  广东: '广州', 海南: '海口', 四川: '成都', 贵州: '贵阳', 云南: '昆明', 陕西: '西安',
  甘肃: '兰州', 青海: '西宁', 台湾: '台北', 内蒙古: '呼和浩特', 广西: '南宁', 西藏: '拉萨',
  宁夏: '银川', 新疆: '乌鲁木齐', 香港: '香港', 澳门: '澳门',
};

function isPrivateIp(ip) {
  return /^(localhost|::1|0\.0\.0\.0)$/i.test(ip) || /^127\./.test(ip) || /^10\./.test(ip)
    || /^192\.168\./.test(ip) || /^169\.254\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
    || /^fe80:/i.test(ip) || /^fc00:/i.test(ip);
}

function cfg() {
  return {
    defaultFrom: (process.env.WEATHER_DEFAULT_FROM || 'qweather').trim().toLowerCase(),
    key: (process.env.WEATHER_QWEATHER_KEY || '').trim(),
    host: (process.env.WEATHER_QWEATHER_HOST || 'devapi.qweather.com').trim().replace(/^https?:\/\//, ''),
    wttr: (process.env.WEATHER_WTRIN_BASE || 'https://wttr.in').trim().replace(/\/+$/, ''),
    timeout: Math.min(30000, Math.max(1000, Number(process.env.WEATHER_TIMEOUT_MS) || 8000)),
  };
}

async function fetchJson(url, timeout, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'ParseFlow/1.0', ...headers }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

function weekdayOf(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr.length <= 10 ? `${dateStr}T00:00:00+08:00` : dateStr);
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()];
}

const CITY_EN = {
  广州: 'Guangzhou', 上海: 'Shanghai', 北京: 'Beijing', 深圳: 'Shenzhen', 杭州: 'Hangzhou',
  成都: 'Chengdu', 重庆: 'Chongqing', 武汉: 'Wuhan', 南京: 'Nanjing', 西安: "Xi'an",
  天津: 'Tianjin', 长沙: 'Changsha', 郑州: 'Zhengzhou', 青岛: 'Qingdao', 厦门: 'Xiamen',
  苏州: 'Suzhou', 合肥: 'Hefei', 福州: 'Fuzhou', 济南: 'Jinan', 昆明: 'Kunming',
  大连: 'Dalian', 沈阳: 'Shenyang', 哈尔滨: 'Harbin', 长春: 'Changchun', 石家庄: 'Shijiazhuang',
  太原: 'Taiyuan', 南昌: 'Nanchang', 贵阳: 'Guiyang', 兰州: 'Lanzhou', 海口: 'Haikou',
  南宁: 'Nanning', 呼和浩特: 'Hohhot', 乌鲁木齐: 'Urumqi', 拉萨: 'Lhasa', 银川: 'Yinchuan',
  西宁: 'Xining', 香港: 'Hong Kong', 澳门: 'Macao', 台北: 'Taipei', 东京: 'Tokyo',
  纽约: 'New York', 伦敦: 'London', 洛杉矶: 'Los Angeles', 首尔: 'Seoul', 新加坡: 'Singapore',
  曼谷: 'Bangkok', 巴黎: 'Paris', 悉尼: 'Sydney', 普陀: 'Putuo',
};

const WMO_WEATHER = {
  0: '晴', 1: '晴间多云', 2: '多云', 3: '阴', 45: '雾', 48: '冻雾',
  51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻毛毛雨', 57: '强冻毛毛雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '强冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '小阵雨', 81: '阵雨', 82: '强阵雨', 85: '小阵雪', 86: '强阵雪',
  95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '强雷暴伴冰雹',
};

const WTR_WEATHER_ZH = [
  [/thunder.*snow|snow.*thunder/i, '雷阵雪'],
  [/thunder|tstorm/i, '雷阵雨'],
  [/blizzard/i, '暴风雪'],
  [/sleet|ice pellet/i, '雨夹雪'],
  [/heavy snow|thick snow/i, '大雪'],
  [/patchy snow|light snow|snow/i, '小雪'],
  [/heavy rain|torrential/i, '大雨'],
  [/moderate rain|rain nearby/i, '中雨'],
  [/patchy rain|light rain|drizzle/i, '小雨'],
  [/rain/i, '雨'],
  [/smoky haze|smoke|haze/i, '雾霾'],
  [/mist|fog/i, '雾'],
  [/overcast/i, '阴'],
  [/partly cloudy|mostly cloudy/i, '多云'],
  [/cloudy/i, '阴'],
  [/sunny|clear/i, '晴'],
  [/windy/i, '大风'],
];

function zhWeather(desc) {
  const s = String(desc || '').trim();
  for (const [re, zh] of WTR_WEATHER_ZH) if (re.test(s)) return zh;
  return s || '—';
}

function formatText(data) {
  const lines = [`城市：${data.city || '未知'}`];
  for (const day of data.days || []) {
    lines.push(`🌩 日期：${day.weekday || weekdayOf(day.date)}（${day.date}）`);
    lines.push(`🌩 天气：${day.weather || '—'}`);
    lines.push(`🌩 温度：${day.tempMin ?? '—'}℃ /${day.tempMax ?? '—'}℃`);
  }
  for (const h of data.hourly || []) {
    lines.push(`🌩 时段：${h.time} ${h.weather || '—'} ${h.temp ?? '—'}℃`);
  }
  return lines.join('\n');
}

async function qweather(params, hours, c) {
  const geo = `https://geoapi.qweather.com/v2/city/lookup?location=${encodeURIComponent(params.dz)}&adm=${encodeURIComponent(params.adm || '')}&key=${encodeURIComponent(c.key)}&number=1`;
  const geoRes = await fetchJson(geo, c.timeout);
  const loc = Array.isArray(geoRes?.location) ? geoRes.location[0] : null;
  if (!loc?.id) return { status: 404, code: 40401, message: `未找到城市：${params.dz}` };
  const q = `location=${encodeURIComponent(loc.id)}&key=${encodeURIComponent(c.key)}`;
  const endpoints = [
    `https://${c.host}/v7/weather/now?${q}`,
    `https://${c.host}/v7/weather/3d?${q}`,
    ...(hours > 0 ? [`https://${c.host}/v7/weather/${hours > 24 ? '168h' : '24h'}?${q}`] : []),
  ];
  const [now, forecast, hourlyRaw] = await Promise.all(endpoints.map((u) => fetchJson(u, c.timeout)));
  const days = (Array.isArray(forecast?.daily) ? forecast.daily : []).map((d) => ({
    date: d.fxDate, weekday: weekdayOf(d.fxDate), weather: d.textDay,
    tempMin: Number(d.tempMin), tempMax: Number(d.tempMax),
    wind: d.windDirDay, humidity: d.humidity,
  }));
  const hourly = (Array.isArray(hourlyRaw?.hourly) ? hourlyRaw.hourly : []).slice(0, hours).map((h) => ({
    time: h.fxTime, weather: h.text, temp: Number(h.temp), precip: h.precip,
  }));
  const data = {
    city: loc.name, adm: loc.adm1 || '', country: loc.country || '', source: 'qweather',
    observedAt: now?.now?.obsTime || '', current: now?.now ? {
      weather: now.now.text, temp: Number(now.now.temp), feelsLike: Number(now.now.feelsLike),
      humidity: Number(now.now.humidity), wind: now.now.windDir, windScale: now.now.windScale,
    } : null,
    days, hourly,
  };
  data.text = formatText(data);
  return { status: 200, code: 0, message: 'ok', data };
}

/** 内置免费兜底源（Open-Meteo，无需密钥，1 小时粒度，中国香港及海外网络均可直连） */
async function openMeteo(params, hours, c) {
  const name = String(params.dz || '').trim();
  let lat, lon, city = name;
  if (name) {
    const short = name.replace(/(市|省|区|县|特别行政区)$/, '');
    const candidates = [...new Set([name, short, CITY_EN[short] || CITY_EN[name]].filter(Boolean))];
    let g = null;
    for (const q of candidates) {
      const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=zh&format=json`, c.timeout);
      g = Array.isArray(geo?.results) ? geo.results[0] : null;
      if (g) break;
    }
    if (!g) return { status: 404, code: 40401, message: `未找到城市：${name}` };
    lat = g.latitude; lon = g.longitude; city = g.name;
  } else {
    const geo = await fetchJson('https://ipwho.is/', c.timeout);
    if (!geo?.success) return { status: 422, code: 42201, message: '无法自动定位城市，请传入 dz 或 ip' };
    lat = geo.latitude; lon = geo.longitude; city = geo.city || '自动定位';
  }
  const q = `latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m`
    + `&daily=weather_code,temperature_2m_max,temperature_2m_min&hourly=temperature_2m,weather_code`
    + `&forecast_days=3&timezone=auto`;
  const raw = await fetchJson(`https://api.open-meteo.com/v1/forecast?${q}`, c.timeout);
  const w = (code) => WMO_WEATHER[Number(code)] || '未知';
  const days = (raw?.daily?.time || []).map((date, i) => ({
    date, weekday: weekdayOf(date), weather: w(raw.daily.weather_code?.[i]),
    tempMin: Number(raw.daily.temperature_2m_min?.[i]), tempMax: Number(raw.daily.temperature_2m_max?.[i]),
  }));
  const hourly = [];
  if (hours > 0) {
    const curHour = String(raw?.current?.time || '').slice(0, 13);
    for (let i = 0; i < (raw?.hourly?.time || []).length && hourly.length < hours; i++) {
      const t = raw.hourly.time[i];
      if (curHour && t.slice(0, 13) < curHour) continue;
      hourly.push({ time: t.replace('T', ' '), weather: w(raw.hourly.weather_code?.[i]), temp: Number(raw.hourly.temperature_2m?.[i]) });
    }
  }
  const data = {
    city, source: 'open-meteo', observedAt: raw?.current?.time || '',
    current: raw?.current ? {
      weather: w(raw.current.weather_code), temp: Number(raw.current.temperature_2m),
      feelsLike: Number(raw.current.apparent_temperature), humidity: Number(raw.current.relative_humidity_2m),
      wind: `${raw.current.wind_speed_10m} km/h`,
    } : null,
    days, hourly,
  };
  data.text = formatText(data);
  return { status: 200, code: 0, message: 'ok', data };
}

async function resolveCityByIp(ip, c) {
  try {
    const info = await fetchJson(`https://ipwho.is/${encodeURIComponent(ip)}`, c.timeout);
    return info?.success ? String(info.city || info.region || '').trim() : '';
  } catch { return ''; }
}

async function wtrIn(params, hours, c) {
  const target = params.dz || params.ip || '';
  const url = `${c.wttr}/${target ? encodeURIComponent(target) : ''}?format=j1`;
  const raw = await fetchJson(url, c.timeout);
  const area = raw?.nearest_area?.[0];
  const city = params.dz || [area?.areaName?.[0]?.value, area?.region?.[0]?.value].filter(Boolean).join('、') || '自动定位';
  const days = (Array.isArray(raw?.weather) ? raw.weather : []).map((d) => ({
    date: d.date, weekday: weekdayOf(d.date),
    weather: zhWeather(d.hourly?.[4]?.weatherDesc?.[0]?.value || d.hourly?.[0]?.weatherDesc?.[0]?.value),
    tempMin: Number(d.mintempC), tempMax: Number(d.maxtempC),
  }));
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  const today = `${get('year')}-${get('month')}-${get('day')}`;
  const curHour = Number(get('hour')) * 100;
  const hourly = [];
  if (hours > 0) {
    for (const d of raw?.weather || []) {
      for (const h of d.hourly || []) {
        if (d.date === today && Number(h.time || 0) < curHour) continue;
        const hh = String(Math.floor(Number(h.time || 0) / 100)).padStart(2, '0');
        const mm = String(Number(h.time || 0) % 100).padStart(2, '0');
        hourly.push({ time: `${d.date} ${hh}:${mm}`, weather: zhWeather(h.weatherDesc?.[0]?.value), temp: Number(h.tempC) });
        if (hourly.length >= hours) break;
      }
      if (hourly.length >= hours) break;
    }
  }
  const cur = raw?.current_condition?.[0];
  const data = {
    city, source: 'wtr.in', observedAt: cur?.observation_time || '',
    current: cur ? {
      weather: zhWeather(cur.weatherDesc?.[0]?.value), temp: Number(cur.temp_C),
      feelsLike: Number(cur.FeelsLikeC), humidity: Number(cur.humidity), wind: cur.winddir16Point,
    } : null,
    days, hourly,
  };
  data.text = formatText(data);
  return { status: 200, code: 0, message: 'ok', data };
}

export const api = {
  id: 'weather.query',
  path: '/api/weather',
  methods: ['GET'],
  version: '1.0',
  category: '工具',
  title: '天气查询',
  description: '按城市、省份或公网 IP 查询天气与逐小时预报；支持和风天气 / wtr.in 数据源及文本 / JSON 输出。',
  params: [
    { name: 'dz', type: 'string', required: '否', description: '城市名或省份名，例如广州市、湖南（省份返回省会天气）、东京/纽约等海外城市；优先匹配中国，与 ip 二选一；都不传时按调用者 IP 自动定位城市。同名区县配合 adm 消歧。', example: '广州市' },
    { name: 'ip', type: 'string', required: '否', description: '公网 IP 地址，查询该 IP 所在地天气；仅支持公网地址。传入 dz 时忽略。', example: '1.2.4.8' },
    { name: 'adm', type: 'string', required: '否', description: '上级区域，用于同名区县消歧：dz=普陀&adm=上海 定到上海普陀，adm=浙江 定到舟山普陀。仅和风源生效。', example: '上海' },
    { name: 'hours', type: 'int', required: '否', description: '附带逐小时预报（1 小时一条），传未来小时数 1-168；wtr.in 源为 3 小时间隔。JSON 增加 hourly 数组，文本追加逐小时时段。', example: '24' },
    { name: 'from', type: 'string', required: '否', description: '数据源：qweather（默认，和风天气）、wtr.in 或 open-meteo；首选源不可用时自动降级到内置免费源。', example: 'qweather' },
    { name: 'return', type: 'string', required: '否', description: 'json 返回 JSON 对象；为空时 data 返回格式化文本字符串。', example: 'json' },
  ],
  requestExample: { dz: '广州市', hours: 24, return: 'json' },
  responseExample: {
    code: 0, message: 'ok', requestId: 'uuid',
    data: {
      city: '广州市', source: 'qweather',
      days: [{ date: '2026-04-29', weekday: '周三', weather: '中雨', tempMin: 17, tempMax: 23 }],
      hourly: [{ time: '2026-04-29 12:00', weather: '中雨', temp: 19 }],
      text: '城市：广州市\n🌩 日期：周三（2026-04-29）\n🌩 天气：中雨\n🌩 温度：17℃ /23℃',
    },
  },
  statusCodes: [200, 400, 404, 429, 502, 503],
  async handler({ params = {}, req }) {
    const c = cfg();
    const dz = String(params.dz || '').trim();
    const ip = String(params.ip || '').trim();
    const adm = String(params.adm || '').trim();
    const from = String(params.from || c.defaultFrom || 'qweather').trim().toLowerCase();
    const wantJson = String(params['return'] || '').trim().toLowerCase() === 'json';
    let hours = 0;
    if (params.hours !== undefined && params.hours !== '') {
      hours = Number(params.hours);
      if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
        return { status: 400, code: 40001, message: 'hours 必须为 1-168 的整数' };
      }
    }
    if (ip && !dz && isPrivateIp(ip)) {
      return { status: 400, code: 40001, message: '仅支持公网 IP 地址' };
    }
    if (!['qweather', 'wtr.in', 'open-meteo'].includes(from)) {
      return { status: 400, code: 40001, message: 'from 仅支持 qweather、wtr.in 或 open-meteo' };
    }
    // 传入 dz 时忽略 ip；ip 定位时先解析城市名再查询
    let query = { dz, adm, ip: '' };
    if (!dz && ip) {
      const city = await resolveCityByIp(ip, c);
      if (!city) return { status: 422, code: 42201, message: '无法解析该 IP 对应城市' };
      query = { dz: city, adm: '', ip: '' };
    } else if (!dz && !ip) {
      const callerIp = String(clientIp(req) || '').trim();
      if (callerIp && !isPrivateIp(callerIp)) {
        const city = await resolveCityByIp(callerIp, c);
        if (city) query.dz = city;
      }
    }
    // 省份名转省会，提升匹配率
    if (query.dz && PROVINCE_CAPITALS[query.dz]) query.dz = PROVINCE_CAPITALS[query.dz];

    const sources = from === 'open-meteo' ? ['open-meteo']
      : from === 'wtr.in' ? ['wtr.in', 'open-meteo']
      : [...(c.key ? ['qweather'] : []), 'wtr.in', 'open-meteo'];
    let result = null;
    let lastErr = null;
    for (const src of sources) {
      try {
        if (src === 'qweather') result = await qweather(query, hours, c);
        else if (src === 'wtr.in') result = await wtrIn(query, hours, c);
        else result = await openMeteo(query, hours, c);
        if (result.status === 200 || result.status === 404) break;
      } catch (e) { lastErr = e; result = null; }
    }
    if (!result || result.status >= 500) {
      const timeout = lastErr?.name === 'AbortError';
      return { status: timeout ? 504 : 502, code: timeout ? 50401 : 50201, message: '天气数据源暂不可用' };
    }
    if (result.status !== 200) return result;
    if (!wantJson) {
      return { status: 200, code: 0, message: 'ok', data: result.data.text };
    }
    return result;
  },
  examples(baseUrl, apiKey = 'YOUR_API_KEY') {
    const hdr = `headers: { Authorization: 'Bearer ${apiKey}' }`;
    return {
      nodejs: `// 文本格式查询\nconst t = await fetch('${baseUrl}/api/weather?dz=广州市', { ${hdr} });\nconsole.log(await t.text());\n// JSON + 逐小时预报\nconst j = await fetch('${baseUrl}/api/weather?dz=上海市&hours=24&return=json', { ${hdr} });\nconsole.log(await j.json());`,
      typescript: `const res = await fetch('${baseUrl}/api/weather?dz=广州市&hours=24&return=json', { ${hdr} });\nconst data = await res.json();\nconsole.log(data.data.days, data.data.hourly);`,
      php: `<?php\n$ch = curl_init('${baseUrl}/api/weather?dz=' . urlencode('广州市') . '&return=json');\ncurl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Authorization: Bearer ${apiKey}']]);\necho curl_exec($ch);`,
    };
  },
};
