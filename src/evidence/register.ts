import { open, readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { extractPdf, extractPlainText, extractXml } from './extract.js'
import type { ExtractedText, PdfReader, XmlReader } from './extract.js'
import { findPatientInfo } from './patient-info.js'
import type { PatientInfoFinding } from './patient-info.js'
import { isSameCitation, validateInput } from './source.js'
import type { Citation, PageText, SourceFormat, SourceInput, SourceRecord } from './source.js'
import type { EvidenceStore, StagedFile } from './store.js'

export type RegisterResult =
  | { status: 'registered'; record: SourceRecord; pages: PageCounts }
  | { status: 'invalid'; missing: string[]; problems: string[] }
  | { status: 'duplicate'; by: 'content' | 'citation'; existing: SourceRecord }
  | { status: 'patient-info'; findings: PatientInfoFinding[] }
  | { status: 'failed'; reason: string }
export type PageCounts = { total: number; textLayer: number; ocr: number; blank: number }
export type RegisterDeps = { store: EvidenceStore; pdfReader: PdfReader; xmlReader: XmlReader; now: () => Date }

const FORMATS = new Map<string, SourceFormat>([['.pdf', 'PDF'], ['.xml', 'XML'], ['.txt', '텍스트'], ['.md', '텍스트']])
const PUBLISHED_REQUIRED = '가이드라인·연구·교과서는 PDF(.pdf), JATS XML(.xml), 텍스트(.txt·.md) 파일만 받습니다'
const TEXT_REQUIRED = '임상 경험은 .txt 또는 .md 파일만 받습니다'

async function hasPdfHeader(path: string): Promise<boolean> {
  const file = await open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(1024), 0, 1024, 0)
    return buffer.subarray(0, bytesRead).includes('%PDF-')
  } finally {
    await file.close()
  }
}

async function findDuplicate(store: EvidenceStore, id: string, citation: Citation): Promise<RegisterResult | undefined> {
  const records = await store.list()
  const sameContent = records.find((record) => record.id === id)
  if (sameContent) return { status: 'duplicate', by: 'content', existing: sameContent }
  const sameCitation = records.find((record) => isSameCitation(record.citation, citation))
  if (sameCitation) return { status: 'duplicate', by: 'citation', existing: sameCitation }
  return undefined
}

function countPages(pages: PageText[]): PageCounts {
  const ocr = pages.filter((page) => page.ocr).length
  const blank = pages.filter((page) => !page.ocr && !page.text).length
  return { total: pages.length, textLayer: pages.length - ocr - blank, ocr, blank }
}

async function extract(
  path: string,
  format: SourceFormat,
  deps: RegisterDeps,
): Promise<ExtractedText> {
  if (format === 'PDF') return extractPdf(path, deps.pdfReader)
  if (format === 'XML') return extractXml(path, deps.xmlReader)
  return extractPlainText(await readFile(path))
}

async function registerStaged(
  staged: StagedFile,
  originalFile: string,
  format: SourceFormat,
  citation: Citation,
  deps: RegisterDeps,
): Promise<RegisterResult> {
  const isExperience = citation.kind === '임상 경험'
  if (format === 'PDF' && !(await hasPdfHeader(staged.path))) {
    return { status: 'invalid', missing: [], problems: ['파일 내용이 PDF가 아닙니다'] }
  }

  // Checked before extraction so that slow OCR never runs for a known source.
  const duplicate = await findDuplicate(deps.store, staged.id, citation)
  if (duplicate) return duplicate

  const extracted = await extract(staged.path, format, deps)

  if (isExperience) {
    const findings = findPatientInfo(extracted.pages.map((page) => page.text).join('\n'))
    if (findings.length > 0) return { status: 'patient-info', findings }
  }

  // Another terminal may have registered the same source while OCR was running.
  const registeredMeanwhile = await findDuplicate(deps.store, staged.id, citation)
  if (registeredMeanwhile) return registeredMeanwhile

  const record: SourceRecord = {
    id: staged.id,
    citation,
    originalFile,
    format,
    readByOcr: extracted.readByOcr,
    registeredAt: deps.now().toISOString(),
  }
  if ((await deps.store.commit(staged, record, extracted.pages)) === 'saved') {
    return { status: 'registered', record, pages: countPages(extracted.pages) }
  }
  const existing = (await deps.store.list()).find((other) => other.id === staged.id)
  if (!existing) return { status: 'failed', reason: '저장하지 못했습니다. 다시 시도하세요' }
  return { status: 'duplicate', by: 'content', existing }
}

export async function registerSource(filePath: string, input: SourceInput, deps: RegisterDeps): Promise<RegisterResult> {
  const validation = validateInput(input)
  if (!validation.ok) return { status: 'invalid', missing: validation.missing, problems: validation.problems }
  const { citation } = validation

  const extension = extname(filePath).toLowerCase()
  const isExperience = citation.kind === '임상 경험'
  const format = FORMATS.get(extension)
  if (!format || (isExperience && format !== '텍스트')) {
    return { status: 'invalid', missing: [], problems: [isExperience ? TEXT_REQUIRED : PUBLISHED_REQUIRED] }
  }
  const originalFile = `original${extension}`

  let staged: StagedFile | undefined
  let saved = false
  try {
    staged = await deps.store.stage(filePath, originalFile)
    const result = await registerStaged(staged, originalFile, format, citation, deps)
    saved = result.status === 'registered'
    return result
  } catch (error) {
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  } finally {
    // A leftover folder is removed by a later cleanup, so a failure here must not replace the result.
    if (staged && !saved) await deps.store.discard(staged).catch(() => {})
  }
}
