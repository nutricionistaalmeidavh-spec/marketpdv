// Zip mínimo, para entregar os XML do mês à contabilidade sem depender de outra biblioteca.
import { crc32, deflateRawSync } from 'node:zlib';
export function zip(files: { name: string; body: string }[], at = new Date()): Buffer {
  const head: Buffer[] = [], dir: Buffer[] = []; let offset = 0;
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name), raw = Buffer.from(f.body), body = deflateRawSync(raw), common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8); common.writeUInt32LE(crc32(raw), 10); common.writeUInt32LE(body.length, 14); common.writeUInt32LE(raw.length, 18); common.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    head.push(Buffer.from([0x50, 0x4b, 3, 4]), common, name, body); dir.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, tail, name); offset += 30 + name.length + body.length;
  }
  const central = Buffer.concat(dir), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...head, central, end]);
}
