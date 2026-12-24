import { readFileSync, writeFileSync } from "fs";

// better-sqlite3 官方 Linux 预编译包在较新的 glibc 上编译，SQLite 数学函数（exp/log/log2/pow）
// 绑定了 GLIBC_2.29 符号版本，在 glibc 2.28 的系统（UOS 20、麒麟 V10 SP1、Debian 10 等）上会
// 报 `libm.so.6: version GLIBC_2.29 not found`。这几个函数在旧版 glibc 中早已存在，
// 这里把它们的版本需求改回 libm 里已有的旧版本符号，其余依赖本身只需要 glibc 2.28。

const TARGET_VERSION = "GLIBC_2.29";
const PATCHABLE_SYMBOLS = new Set(["exp", "log", "log2", "pow"]);

type SectionInfo = { offset: number; size: number; entrySize: number };

type AuxEntry = {
  absOffset: number;
  index: number;
  name: string;
  next: number;
};

function readSections(buf: Buffer): Map<string, SectionInfo> {
  const sectionOffset = Number(buf.readBigUInt64LE(0x28));
  const sectionEntrySize = buf.readUInt16LE(0x3a);
  const sectionCount = buf.readUInt16LE(0x3c);
  const shstrIndex = buf.readUInt16LE(0x3e);
  const raw: { nameOffset: number; offset: number; size: number; entrySize: number }[] = [];
  for (let i = 0; i < sectionCount; i++) {
    const offset = sectionOffset + i * sectionEntrySize;
    raw.push({
      nameOffset: buf.readUInt32LE(offset),
      offset: Number(buf.readBigUInt64LE(offset + 24)),
      size: Number(buf.readBigUInt64LE(offset + 32)),
      entrySize: Number(buf.readBigUInt64LE(offset + 56)),
    });
  }
  const shstr = raw[shstrIndex];
  if (!shstr) throw new Error("缺少 shstrtab");
  const sections = new Map<string, SectionInfo>();
  for (const section of raw) {
    const end = buf.indexOf(0, shstr.offset + section.nameOffset);
    if (end < 0) throw new Error("ELF 段名表损坏");
    const name = buf.subarray(shstr.offset + section.nameOffset, end).toString("utf8");
    sections.set(name, { offset: section.offset, size: section.size, entrySize: section.entrySize });
  }
  return sections;
}

function parseVersion(value: string): number[] | null {
  const match = /^GLIBC_(\d+(?:\.\d+)+)$/.exec(value);
  return match ? match[1].split(".").map(Number) : null;
}

function compareVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function patchBetterSqlite3LinuxGlibc(bindingPath: string): boolean {
  if (process.platform !== "linux") return false;
  const buf = readFileSync(bindingPath);
  if (buf.length < 0x40 || buf.readUInt32BE(0) !== 0x7f454c46 || buf[4] !== 2 || buf[5] !== 1) return false;

  const sections = readSections(buf);
  const dynstr = sections.get(".dynstr");
  const dynsym = sections.get(".dynsym");
  const versym = sections.get(".gnu.version");
  const verneed = sections.get(".gnu.version_r");
  if (!dynstr || !dynsym || !versym || !verneed) return false;

  const readString = (offset: number) => {
    const end = buf.indexOf(0, offset);
    if (end < 0) throw new Error("ELF 字符串表损坏");
    return buf.subarray(offset, end).toString("utf8");
  };

  let libmEntryOffset = -1;
  let libmAuxes: AuxEntry[] = [];
  let entryOffset = verneed.offset;
  const verneedEnd = verneed.offset + verneed.size;
  while (entryOffset + 16 <= verneedEnd) {
    const count = buf.readUInt16LE(entryOffset + 2);
    const fileOffset = buf.readUInt32LE(entryOffset + 4);
    const auxOffset = buf.readUInt32LE(entryOffset + 8);
    const nextOffset = buf.readUInt32LE(entryOffset + 12);
    if (readString(dynstr.offset + fileOffset) === "libm.so.6") {
      libmEntryOffset = entryOffset;
      let current = entryOffset + auxOffset;
      for (let i = 0; i < count; i++) {
        const auxNext = buf.readUInt32LE(current + 12);
        libmAuxes.push({
          absOffset: current,
          index: buf.readUInt16LE(current + 6) & 0x7fff,
          name: readString(dynstr.offset + buf.readUInt32LE(current + 8)),
          next: auxNext,
        });
        if (auxNext === 0) break;
        current += auxNext;
      }
      break;
    }
    if (nextOffset === 0) break;
    entryOffset += nextOffset;
  }
  if (libmEntryOffset < 0) return false;

  const target = libmAuxes.find(aux => aux.name === TARGET_VERSION);
  if (!target) return false;
  const targetVersion = parseVersion(TARGET_VERSION)!;
  const compatCandidates = libmAuxes
    .map(aux => ({ aux, version: parseVersion(aux.name) }))
    .filter((item): item is { aux: AuxEntry; version: number[] } =>
      !!item.version && item.version[0] === 2 && compareVersion(item.version, targetVersion) < 0);
  if (compatCandidates.length === 0) return false;
  compatCandidates.sort((a, b) => compareVersion(b.version, a.version));
  const compat = compatCandidates[0].aux;

  const entrySize = dynsym.entrySize || 24;
  const symbolCount = Math.floor(dynsym.size / entrySize);
  const symbolIndexes: number[] = [];
  const symbolNames: string[] = [];
  for (let i = 0; i < symbolCount; i++) {
    const symbolOffset = dynsym.offset + i * entrySize;
    const nameOffset = buf.readUInt32LE(symbolOffset);
    const sectionIndex = buf.readUInt16LE(symbolOffset + 6);
    const versionIndex = buf.readUInt16LE(versym.offset + i * 2) & 0x7fff;
    if (sectionIndex !== 0 || versionIndex !== target.index) continue;
    const name = readString(dynstr.offset + nameOffset);
    if (!PATCHABLE_SYMBOLS.has(name)) {
      console.warn(`[better-sqlite3] 跳过 glibc 兼容处理：${name} 依赖 ${TARGET_VERSION}`);
      return false;
    }
    symbolIndexes.push(i);
    symbolNames.push(name);
  }
  if (symbolIndexes.length === 0) return false;

  for (const i of symbolIndexes) {
    const raw = buf.readUInt16LE(versym.offset + i * 2);
    buf.writeUInt16LE((raw & 0x8000) | compat.index, versym.offset + i * 2);
  }
  const targetPosition = libmAuxes.indexOf(target);
  if (targetPosition === 0) {
    const nextAux = target.next === 0 ? 0 : target.absOffset + target.next - libmEntryOffset;
    buf.writeUInt32LE(nextAux, libmEntryOffset + 8);
  } else {
    const previous = libmAuxes[targetPosition - 1];
    buf.writeUInt32LE(target.absOffset + target.next - previous.absOffset, previous.absOffset + 12);
  }
  buf.writeUInt16LE(libmAuxes.length - 1, libmEntryOffset + 2);
  writeFileSync(bindingPath, buf);
  console.log(`[better-sqlite3] 已将 ${symbolNames.join("/")} 的 glibc 符号需求从 ${TARGET_VERSION} 降为 ${compat.name}`);
  return true;
}
