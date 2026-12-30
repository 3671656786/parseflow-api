/**
 * 数据兼容检查与迁移 CLI
 * 用法：node scripts/compat-check.mjs [--dir <DATA_DIR>] [--migrate] [--json]
 * - 默认检查：只读输出版本、残留旧文件、JSON 完整性与校验结果
 * - --migrate：执行幂等兼容适配并再次校验（失败保留源文件）
 * - --json：输出可机读 JSON；退出码 0=通过，1=存在问题
 */
import { DATA_DIR } from '../src/config.mjs';
import { compatReport, detectSchemaVersion, runCompatMigration, verifyCompatibility, DATA_SCHEMA_VERSION } from '../src/data-compat.mjs';

const argv = process.argv.slice(2);
const dirArg = argv.indexOf('--dir');
const dir = dirArg >= 0 && argv[dirArg + 1] ? argv[dirArg + 1] : DATA_DIR;
const migrate = argv.includes('--migrate');
const json = argv.includes('--json');

let result;
if (migrate) {
  result = await runCompatMigration({ dir });
} else {
  const report = compatReport(dir);
  const verification = detectSchemaVersion(dir) === -1
    ? { ok: true, checks: [], errors: [] }
    : verifyCompatibility(dir);
  result = { ok: report.ok && verification.ok, report, verification };
}

if (json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`数据目录：${dir}`);
  console.log(`当前格式：v${detectSchemaVersion(dir)} → 目标格式：v${DATA_SCHEMA_VERSION}${migrate ? '（已执行适配）' : '（只读检查）'}`);
  const r = result.report || result;
  console.log(`残留旧格式：${r.legacyCount ?? 0} 项${r.legacyItems?.length ? '（' + r.legacyItems.join('、') + '）' : ''}`);
  console.log(`临时文件：${r.tmpFiles?.length || 0} 项 · 损坏 JSON：${r.invalidJson?.length || 0} 项`);
  console.log(`用户 ${r.stats?.users ?? 0} · 密钥 ${r.stats?.keys ?? 0} · 用户专属目录 ${r.stats?.userHomes ?? 0} · 备份 ${r.stats?.backups ?? 0}`);
  const v = result.verification;
  if (v?.checks?.length) {
    console.log('校验结果：');
    for (const c of v.checks) console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  }
  console.log(result.ok ? '数据兼容校验通过 ✅' : '数据兼容校验未通过 ❌');
}
process.exit(result.ok ? 0 : 1);
