#!/usr/bin/env node
// Minimal zero-dependency ZIP writer & reader for Delve backups:
//   - Packs one world folder (backups/<worldId>) into a ZIP restorable in the browser app.
//   - Packs a full-service backup folder (backups/ + platform/) into one portable ZIP for restore.mjs.
//   - Extracts standard STORE/DEFLATE ZIP archives with CRC-32 verification and path-traversal protection.
//
// CLI:
//   node zip-backup.mjs <folder> [out.zip]
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync, writeSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, date }
}

const SKIP_BASENAMES = new Set(['.DS_Store', 'Thumbs.db'])

function walk(dir, base = dir, out = [], filter = null) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP_BASENAMES.has(e.name)) continue
    const abs = path.join(dir, e.name)
    const rel = path.relative(base, abs).split(path.sep).join('/')
    if (filter && !filter(rel, e)) continue
    if (e.isDirectory()) walk(abs, base, out, filter)
    else if (e.isFile()) out.push({ abs, rel })
  }
  return out
}

const STORE_EXT = /\.(webp|png|jpe?g|gif|avif|zip|gz)$/i

/** Writes `files` ([{ rel, abs }]) into a ZIP at `outFile`. Returns the number of entries. */
export function writeZip(outFile, files) {
  if (files.length >= 0xffff) throw new Error('Слишком много файлов для ZIP без ZIP64')
  mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true })
  const fd = openSync(outFile, 'w')
  let offset = 0
  const central = []
  const write = (buf) => { writeSync(fd, buf); offset += buf.length }
  try {
    for (const f of files) {
      const data = readFileSync(f.abs)
      const store = STORE_EXT.test(f.rel)
      const body = store ? data : zlib.deflateRawSync(data, { level: 6 })
      if (offset > 0xfffffff0 || body.length > 0xfffffff0) throw new Error('Архив больше 4 ГБ — ZIP64 не поддерживается')
      const name = Buffer.from(f.rel, 'utf8')
      const crc = crc32(data)
      const { time, date } = dosDateTime(statSync(f.abs).mtime)
      const local = Buffer.alloc(30)
      local.writeUInt32LE(0x04034b50, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(0x0800, 6) // UTF-8 names
      local.writeUInt16LE(store ? 0 : 8, 8)
      local.writeUInt16LE(time, 10)
      local.writeUInt16LE(date, 12)
      local.writeUInt32LE(crc, 14)
      local.writeUInt32LE(body.length, 18)
      local.writeUInt32LE(data.length, 22)
      local.writeUInt16LE(name.length, 26)
      local.writeUInt16LE(0, 28)
      const at = offset
      write(local)
      write(name)
      write(body)
      const c = Buffer.alloc(46)
      c.writeUInt32LE(0x02014b50, 0)
      c.writeUInt16LE(20, 4)
      c.writeUInt16LE(20, 6)
      c.writeUInt16LE(0x0800, 8)
      c.writeUInt16LE(store ? 0 : 8, 10)
      c.writeUInt16LE(time, 12)
      c.writeUInt16LE(date, 14)
      c.writeUInt32LE(crc, 16)
      c.writeUInt32LE(body.length, 20)
      c.writeUInt32LE(data.length, 24)
      c.writeUInt16LE(name.length, 28)
      c.writeUInt16LE(0, 30)
      c.writeUInt16LE(0, 32)
      c.writeUInt16LE(0, 34)
      c.writeUInt16LE(0, 36)
      c.writeUInt32LE(0, 38)
      c.writeUInt32LE(at, 42)
      central.push(Buffer.concat([c, name]))
    }
    const cdStart = offset
    for (const c of central) write(c)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(0, 4)
    end.writeUInt16LE(0, 6)
    end.writeUInt16LE(central.length, 8)
    end.writeUInt16LE(central.length, 10)
    end.writeUInt32LE(offset - cdStart, 12)
    end.writeUInt32LE(cdStart, 16)
    end.writeUInt16LE(0, 20)
    write(end)
  } finally {
    closeSync(fd)
  }
  return central.length
}

/**
 * Extracts a ZIP archive into `destDir`. Verifies CRC-32 and blocks path-traversal entries.
 * Returns the number of extracted files.
 */
export function extractZip(zipFile, destDir) {
  const buf = readFileSync(path.resolve(zipFile))
  if (buf.length < 22) throw new Error('Файл слишком мал для ZIP-архива')
  // Locate End of Central Directory record (EOCD) scanning backwards (max comment 65535 bytes)
  const minPos = Math.max(0, buf.length - 65557)
  let eocd = -1
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buf.length) { eocd = i; break }
    }
  }
  if (eocd < 0) throw new Error('Не найден заголовок ZIP-архива (повреждённый файл или не ZIP)')
  const totalEntries = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (totalEntries === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('Архив использует ZIP64 — распакуйте его вручную (например, 7-Zip/unzip) и передайте папку в --from')
  }
  if (cdOffset + cdSize > buf.length) throw new Error('Повреждённый ZIP: некорректное смещение центрального каталога')

  const root = path.resolve(destDir)
  mkdirSync(root, { recursive: true })

  let pos = cdOffset
  let extracted = 0
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Повреждённый ZIP: ошибка в центральном каталоге')
    }
    const method = buf.readUInt16LE(pos + 10)
    const expectedCrc = buf.readUInt32LE(pos + 16)
    const compSize = buf.readUInt32LE(pos + 20)
    const uncompSize = buf.readUInt32LE(pos + 24)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const localOffset = buf.readUInt32LE(pos + 42)
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
    pos += 46 + nameLen + extraLen + commentLen

    const cleanName = rawName.replace(/\\/g, '/')
    if (!cleanName || cleanName.startsWith('/') || /^[A-Za-z]:/.test(cleanName)) {
      throw new Error(`Небезопасный путь внутри ZIP: ${rawName}`)
    }
    const target = path.resolve(root, cleanName)
    const relCheck = path.relative(root, target)
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error(`Небезопасный путь внутри ZIP (выход за пределы папки): ${rawName}`)
    }
    if (cleanName.endsWith('/')) {
      mkdirSync(target, { recursive: true })
      continue
    }

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Повреждённый локальный заголовок ZIP для ${rawName}`)
    }
    const lhNameLen = buf.readUInt16LE(localOffset + 26)
    const lhExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen
    const dataEnd = dataStart + compSize
    if (dataEnd > buf.length) throw new Error(`Обрезанный файл внутри ZIP: ${rawName}`)
    const compressed = buf.subarray(dataStart, dataEnd)

    let plain
    if (method === 0) plain = compressed
    else if (method === 8) plain = zlib.inflateRawSync(compressed)
    else throw new Error(`Неподдерживаемый метод сжатия ZIP (${method}) для ${rawName}`)

    if (plain.length !== uncompSize) throw new Error(`Несовпадение размера для ${rawName}`)
    if (crc32(plain) !== expectedCrc) throw new Error(`Несовпадение контрольной суммы CRC-32 для ${rawName}`)

    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, plain)
    extracted++
  }
  return extracted
}

/** Zips a world backup folder (must contain manifest.json). */
export function zipWorldFolder(folder, outFile) {
  const dir = path.resolve(folder)
  const manifestPath = path.join(dir, 'manifest.json')
  let manifest
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) } catch {
    throw new Error(`В папке ${dir} нет manifest.json — укажите папку мира, например backups/<worldId>`)
  }
  if (manifest.format !== 'dezremon-wiki-backup') throw new Error('manifest.json не похож на резервную копию Delve')
  const date = String(manifest.exportedAt ?? new Date().toISOString()).slice(0, 10)
  const out = path.resolve(outFile ?? `${path.basename(dir)}-${date}.zip`)
  const files = walk(dir).filter((f) => f.abs !== out)
  const n = writeZip(out, files)
  return { out, entries: n, kind: 'world', world: manifest.world?.name ?? path.basename(dir) }
}

/**
 * Zips a full-service backup root (containing `backups/` and/or `platform/`) into one portable archive
 * that `restore.mjs --from <archive.zip>` can restore directly.
 */
export function zipBackupRoot(rootDir, outFile) {
  const dir = path.resolve(rootDir)
  const hasBackups = existsSync(path.join(dir, 'backups'))
  const hasPlatform = existsSync(path.join(dir, 'platform'))
  if (!hasBackups && !hasPlatform) {
    throw new Error(`В папке ${dir} нет папок backups/ или platform/ — укажите корень полного бэкапа.`)
  }
  const date = new Date().toISOString().slice(0, 10)
  const out = path.resolve(outFile ?? `delve-full-backup-${date}.zip`)
  const files = walk(dir, dir, [], (rel, entry) => {
    // Include only backups/, platform/, and top-level backup manifests; skip git/node/checkpoints
    const top = rel.split('/')[0]
    if (top === 'backups' || top === 'platform') return !entry.name.startsWith('.restore-state')
    return false
  }).filter((f) => f.abs !== out)
  if (!files.length) throw new Error(`В папке ${dir} не найдено файлов резервной копии.`)
  const n = writeZip(out, files)
  return { out, entries: n, kind: 'full', hasBackups, hasPlatform }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [folder, out] = process.argv.slice(2)
  if (!folder) {
    console.error('Использование: node zip-backup.mjs <папка мира или корень полного бэкапа> [файл.zip]')
    process.exit(1)
  }
  try {
    const abs = path.resolve(folder)
    if (existsSync(path.join(abs, 'manifest.json'))) {
      const r = zipWorldFolder(abs, out)
      console.log(`Готово: ${r.out} (${r.entries} файлов, мир «${r.world}»). Восстановите его в приложении: Резервные копии → Восстановление.`)
    } else {
      const r = zipBackupRoot(abs, out)
      console.log(`Готово: ${r.out} (${r.entries} файлов, полный бэкап сервиса). Восстановите через: node restore.mjs --from "${r.out}" --confirm-project <NEW_PROJECT_ID>`)
    }
  } catch (e) {
    console.error(e?.message ?? e)
    process.exit(1)
  }
}
