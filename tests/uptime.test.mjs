import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { uptimeParts } from '../src/uptime.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOD = pathToFileURL(path.join(ROOT, 'src', 'uptime.mjs')).href;

test('累计运行时间拆分为 年/月/日/时/分/秒', () => {
  assert.deepEqual(uptimeParts(0), { totalSec: 0, years: 0, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0 });
  const ms = (((1 * 360 + 2 * 30 + 3) * 24 + 4) * 3600 + 5 * 60 + 6) * 1000;
  assert.deepEqual(uptimeParts(ms), { totalSec: ms / 1000, years: 1, months: 2, days: 3, hours: 4, minutes: 5, seconds: 6 });
});

test('累计运行时间持久化，重启后继续累加不归零（独立数据目录）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-uptime-'));
  const run = (code) => spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, API_PLATFORM_DATA_DIR: tmp },
  });
  try {
    const first = run(`
      import { startUptimeTracker, getUptimeMs, flushUptime } from ${JSON.stringify(MOD)};
      import fs from 'node:fs';
      fs.writeFileSync(${JSON.stringify(path.join(tmp, 'uptime.json'))}, JSON.stringify({ totalMs: 90061000 }));
      const v = startUptimeTracker();
      const flushed = flushUptime();
      console.log(JSON.stringify({ v, flushed }));
    `);
    assert.equal(first.status, 0, first.stderr);
    const firstData = JSON.parse(first.stdout.trim().split('\n').pop());
    assert.ok(firstData.v >= 90061000);
    assert.ok(firstData.flushed >= 90061000);

    const second = run(`
      import { startUptimeTracker, getUptimeMs } from ${JSON.stringify(MOD)};
      console.log(startUptimeTracker());
    `);
    assert.equal(second.status, 0, second.stderr);
    const secondVal = Number(second.stdout.trim().split('\n').pop());
    assert.ok(secondVal >= firstData.flushed, '重启后累计时长应继续累加，不归零');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
