// Cắt file exe thành các phần < 25 MB (giới hạn mỗi file tĩnh của Cloudflare) để trang /download ghép lại khi tải.
// Dùng: node scripts/publish-exe.mjs "../release/Milkyway Zalo Manager 1.0.38.exe" "Ghi chú bản mới"
// Sau đó: npx wrangler deploy
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const src = process.argv[2];
if (!src || !fs.existsSync(src)) { console.error('Không thấy file exe:', src); process.exit(1); }

const PART = 24 * 1024 * 1024;
const name = path.basename(src);
const version = (name.match(/(\d+\.\d+\.\d+)/) || [])[1] || 'latest';
const outRoot = path.join(import.meta.dirname, '..', 'public', 'dl');

// Chỉ giữ bản mới nhất để lần deploy không bị nặng
fs.rmSync(outRoot, { recursive: true, force: true });
const outDir = path.join(outRoot, version);
fs.mkdirSync(outDir, { recursive: true });

const buf = fs.readFileSync(src);
const parts = [];
for (let i = 0, n = 0; i < buf.length; i += PART, n++) {
  const file = `p${n}.bin`;
  fs.writeFileSync(path.join(outDir, file), buf.subarray(i, i + PART));
  parts.push(`/dl/${version}/${file}`);
}
const manifest = {
  name,
  version,
  size: buf.length,
  sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  parts,
  notes: process.argv[3] || '',
  published_at: Date.now(),
};
fs.writeFileSync(path.join(outRoot, 'latest.json'), JSON.stringify(manifest, null, 2));
console.log(`Đã cắt ${name} thành ${parts.length} phần (${buf.length} byte).`);
