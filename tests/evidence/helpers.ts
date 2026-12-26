// tsconfig.json has no "types" entry, so tsc does not load the Node.js types without this line.
/// <reference types="node" />
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { PdfReader } from '../../src/evidence/extract.js'
import type { SourceInput, SourceRecord } from '../../src/evidence/source.js'

// Every document, person and hospital below is made up.

/** Creates a temporary folder that is removed when the current test ends. */
export async function makeTempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'evidence-test-')))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** Builds a small PDF. An empty string makes a page without a text layer. ASCII only. */
export function pdfBytes(pages: string[]): Buffer {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  pages.forEach((text, i) => {
    const stream = text ? `BT /F1 18 Tf 72 700 Td (${text}) Tj ET` : ''
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    )
  })
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

export async function writeInput(dir: string, name: string, content: string | Uint8Array): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, content)
  return path
}

export type FakePdfReader = PdfReader & { textCalls: string[]; ocrCalls: number[] }

/** `ocr` maps a 0-based page index to the recognized text, or to an error to throw. */
export function fakePdfReader(
  textLayer: (string | null)[] | Error,
  ocr: Record<number, string | Error> = {},
): FakePdfReader {
  const textCalls: string[] = []
  const ocrCalls: number[] = []
  return {
    textCalls,
    ocrCalls,
    async readTextLayer(pdfPath) {
      textCalls.push(pdfPath)
      if (textLayer instanceof Error) throw textLayer
      return textLayer
    },
    async recognizePage(_pdfPath, pageIndex) {
      ocrCalls.push(pageIndex)
      const result = ocr[pageIndex]
      if (result === undefined) throw new Error(`unexpected OCR call for page index ${pageIndex}`)
      if (result instanceof Error) throw result
      return result
    },
  }
}

export const STUDY: SourceInput = {
  kind: '연구',
  title: '가상 요통 운동 연구',
  author: '홍가상',
  year: '2021',
  doi: '10.1234/fake.2021.01',
  url: 'https://example.com/Fake-Study',
  isbn: '978-0-00-000000-2',
}

/** Names inside a folder, sorted. A missing folder counts as empty. */
export async function entries(...path: string[]): Promise<string[]> {
  try {
    return (await readdir(join(...path))).sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** Relative path -> base64 content of every file under `dir`. */
export async function snapshot(dir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    result[path.slice(dir.length + 1)] = (await readFile(path)).toString('base64')
  }
  return result
}

/** Writes a source folder directly, without going through the store. */
export async function writeSourceFolder(dataDir: string, record: SourceRecord, text: string): Promise<string> {
  const dir = join(dataDir, 'sources', record.id)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'meta.json'), JSON.stringify(record))
  await writeFile(join(dir, 'text.json'), JSON.stringify({ pages: [{ page: 1, text, ocr: false }] }))
  await writeFile(join(dir, record.originalFile), text)
  return dir
}

export function experienceRecord(id: string, person: string, registeredAt = '2026-01-01T00:00:00.000Z'): SourceRecord {
  return { id, citation: { kind: '임상 경험', person }, originalFile: 'original.txt', readByOcr: false, registeredAt }
}

/** Process id of a child that has already exited. */
export async function exitedPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  await once(child, 'exit')
  return child.pid!
}

/** Starts a child that stays alive until the current test ends. */
export async function liveProcess(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  onTestFinished(async () => {
    const exited = once(child, 'exit')
    child.kill('SIGKILL')
    await exited
  })
  await once(child, 'spawn')
  return child
}
