import test from 'node:test';
import assert from 'node:assert/strict';
import { api as weather } from '../src/registry/apis/weather.mjs';

const WTR_SAMPLE = {
  current_condition: [{ weatherDesc: [{ value: 'Patchy rain nearby' }], temp_C: '17', FeelsLikeC: '16', humidity: '82', winddir16Point: 'SE', observation_time: '04:18 PM' }],
  nearest_area: [{ areaName: [{ value: 'Guangzhou' }], region: [{ value: 'Guangdong' }] }],
  weather: [
    { date: '2026-12-27', mintempC: '17', maxtempC: '23', hourly: [
      { time: '0', weatherDesc: [{ value: 'Clear' }], tempC: '18' },
      { time: '300', weatherDesc: [{ value: 'Patchy rain nearby' }], tempC: '17' },
      { time: '600', weatherDesc: [{ value: 'Moderate rain' }], tempC: '18' },
    ] },
    { date: '2026-12-28', mintempC: '17', maxtempC: '26', hourly: [
      { time: '0', weatherDesc: [{ value: 'Heavy rain' }], tempC: '19' },
      { time: '300', weatherDesc: [{ value: 'Thundery outbreaks possible' }], tempC: '20' },
    ] },
  ],
};

const OM_GEO = { results: [{ name: '广州', latitude: 23.13, longitude: 113.26, timezone: 'Asia/Shanghai' }] };
const OM_FORECAST = {
  current: { time: '2026-12-27T01:30', weather_code: 61, temperature_2m: 17, apparent_temperature: 16, relative_humidity_2m: 82, wind_speed_10m: 12 },
  daily: { time: ['2026-12-27', '2026-12-28'], weather_code: [61, 95], temperature_2m_max: [23, 26], temperature_2m_min: [17, 18] },
  hourly: { time: ['2026-12-27T00:00', '2026-12-27T01:00', '2026-12-27T02:00', '2026-12-27T03:00'], weather_code: [61, 61, 63, 95], temperature_2m: [17, 17, 18, 19] },
};

function mockFetch(handler) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const body = handler(String(url), opts);
    return { ok: true, status: 200, json: async () => body };
  };
  return () => { globalThis.fetch = orig; };
}

test('天气接口契约：路径 /api/weather 与全部请求参数', () => {
  assert.equal(weather.path, '/api/weather');
  assert.ok(weather.methods.includes('GET'));
  assert.deepEqual(weather.params.map((p) => p.name), ['dz', 'ip', 'adm', 'hours', 'from', 'return']);
});

test('天气参数校验：hours 范围、私网 IP、非法数据源', async () => {
  const r1 = await weather.handler({ params: { hours: '200' } });
  assert.equal(r1.status, 400);
  const r2 = await weather.handler({ params: { ip: '127.0.0.1' } });
  assert.equal(r2.status, 400);
  const r3 = await weather.handler({ params: { from: 'bad' } });
  assert.equal(r3.status, 400);
});

test('wtr.in 源：JSON 含中文天气与逐小时预报，文本格式与示例一致', async () => {
  const restore = mockFetch(() => WTR_SAMPLE);
  try {
    const j = await weather.handler({ params: { dz: '广州市', hours: '6', from: 'wtr.in', return: 'json' } });
    assert.equal(j.status, 200);
    assert.equal(j.data.city, '广州市');
    assert.equal(j.data.source, 'wtr.in');
    assert.equal(j.data.days[0].weather, '晴');
    assert.ok(j.data.hourly.length >= 1 && j.data.hourly.length <= 6);
    assert.equal(typeof j.data.text, 'string');
    const t = await weather.handler({ params: { dz: '广州市', from: 'wtr.in' } });
    assert.equal(t.status, 200);
    assert.match(t.data, /^城市：广州市/);
    assert.match(t.data, /🌩 日期：/);
    assert.match(t.data, /🌩 天气：/);
    assert.match(t.data, /🌩 温度：/);
  } finally { restore(); }
});

test('省份转省会与 open-meteo 内置兜底源（1 小时粒度）', async () => {
  const urls = [];
  const restore = mockFetch((u) => {
    urls.push(u);
    if (u.includes('geocoding-api')) return OM_GEO;
    if (u.includes('api.open-meteo.com')) return OM_FORECAST;
    return WTR_SAMPLE;
  });
  try {
    const r = await weather.handler({ params: { dz: '湖南', hours: '3', from: 'open-meteo', return: 'json' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.source, 'open-meteo');
    assert.equal(r.data.days[0].weather, '小雨');
    assert.equal(r.data.hourly.length, 3);
    assert.equal(r.data.hourly[0].time, '2026-12-27 01:00');
    assert.ok(urls.some((u) => u.includes('Changsha') || u.includes('%E9%95%BF%E6%B2%99')));
  } finally { restore(); }
});
