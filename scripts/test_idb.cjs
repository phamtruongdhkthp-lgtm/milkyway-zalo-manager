const fs = require('fs');
const path = require('path');

const profileDir = 'C:\\MilkywayZalo\\Profiles\\profile_0386680493';
const levelDbDir = path.join(profileDir, 'Default', 'Local Storage', 'leveldb');
const idbDir = path.join(profileDir, 'Default', 'IndexedDB');

console.log('LevelDB exists:', fs.existsSync(levelDbDir));
console.log('IndexedDB exists:', fs.existsSync(idbDir));

if (fs.existsSync(idbDir)) {
  const findFiles = (dir) => {
    let res = [];
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) res.push(...findFiles(full));
      else if (f.endsWith('.ldb') || f.endsWith('.log')) res.push(full);
    }
    return res;
  };
  const files = findFiles(idbDir);
  console.log('IndexedDB files count:', files.length);

  const targetGroupId = '1429537303475697648';
  const uidsFound = new Set();

  for (const f of files) {
    try {
      const content = fs.readFileSync(f, 'utf8');
      if (content.includes(targetGroupId)) {
        console.log('Found targetGroupId in file:', path.basename(f));
        // Match 18-20 digit UIDs
        const matches = content.match(/\d{18,20}/g) || [];
        matches.forEach(m => uidsFound.add(m));
      }
    } catch {}
  }
  console.log('Total UIDs found in IndexedDB:', uidsFound.size);
  console.log('Sample UIDs:', Array.from(uidsFound).slice(0, 15));
}
