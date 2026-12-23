// Disk contention: writes a chunk and fsyncs in a loop, like the databases
// in the Docker VM do during a large run.
// Usage: node disk-pressure.mjs <dir> <seconds> [chunkKB]
import fs from 'node:fs';
import path from 'node:path';

const [dir, secArg = '30', kbArg = '256'] = process.argv.slice(2);
const file = path.join(dir, `pressure-${process.pid}.bin`);
const buf = Buffer.alloc(Number(kbArg) * 1024, 1);
const fd = fs.openSync(file, 'w');
const end = Date.now() + Number(secArg) * 1000;
let n = 0;
while (Date.now() < end) {
  fs.writeSync(fd, buf, 0, buf.length, (n % 400) * buf.length); // 100 MB ring
  fs.fsyncSync(fd);
  n++;
}
fs.closeSync(fd);
fs.unlinkSync(file);
