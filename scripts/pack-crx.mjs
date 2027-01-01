import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import crx3 from 'crx3';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const zipPath = resolve(root, `output/deepseek-sidebar-assistant-${pkg.version}-chrome.zip`);
const crxPath = resolve(root, `output/deepseek-sidebar-assistant-${pkg.version}-chrome.crx`);
const keyPath = process.env.CRX_KEY_PATH
  ? resolve(root, process.env.CRX_KEY_PATH)
  : resolve(root, 'keys/extension.pem');

if (!existsSync(zipPath)) {
  console.error(`未找到 ZIP：${zipPath}，请先运行 npm run zip`);
  process.exit(1);
}

mkdirSync(dirname(keyPath), { recursive: true });
mkdirSync(dirname(crxPath), { recursive: true });

const info = await crx3(createReadStream(zipPath), { keyPath, crxPath });
const sizeKb = (statSync(crxPath).size / 1024).toFixed(2);

console.log(`CRX 已生成：${crxPath}（${sizeKb} KB）`);
console.log(`扩展 ID：${info.appId}`);
if (info.newKey) {
  try {
    chmodSync(info.newKey, 0o600);
  } catch {
    // Windows 等平台可能不支持 Unix 权限位，忽略即可。
  }
  console.log(`已生成签名私钥：${info.newKey}`);
  console.log('请妥善备份该私钥（不要提交到 Git）；丢失后无法生成相同扩展 ID 的更新包。');
} else {
  console.log(`使用已有签名私钥：${keyPath}`);
}
