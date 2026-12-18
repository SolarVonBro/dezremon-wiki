// Packages foundry-module/dezremon-wiki-sync/ into public/foundry/dezremon-wiki-sync.zip
// and copies module.json into public/foundry/module.json for 1-click Foundry VTT installation.
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'

const root = process.cwd()
const srcDir = path.join(root, 'foundry-module', 'dezremon-wiki-sync')
const outDir = path.join(root, 'public', 'foundry')
fs.mkdirSync(outDir, { recursive: true })

const zip = new JSZip()

function walk(dir, relBase) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = `${relBase}/${entry.name}`
    if (entry.isDirectory()) walk(full, rel)
    else zip.file(rel, fs.readFileSync(full))
  }
}

walk(srcDir, 'dezremon-wiki-sync')

const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } })
fs.writeFileSync(path.join(outDir, 'dezremon-wiki-sync.zip'), zipBuf)
fs.copyFileSync(path.join(srcDir, 'module.json'), path.join(outDir, 'module.json'))
console.log(`Packed Foundry module -> public/foundry/dezremon-wiki-sync.zip (${zipBuf.length} bytes)`)
