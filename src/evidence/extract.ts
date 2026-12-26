import { readFile } from 'node:fs/promises'
import { findCustomEntity, jatsToText } from './jats.js'
import type { PageText } from './source.js'

export interface PdfReader {
  /** One entry per page; null when the page has no text layer. Throws when the file cannot be read. */
  readTextLayer(pdfPath: string): Promise<(string | null)[]>
  /** pageIndex starts at 0. Returns '' when no characters are recognized. Throws on failure or timeout. */
  recognizePage(pdfPath: string, pageIndex: number): Promise<string>
}
export interface XmlReader {
  /** Canonical XML without DOCTYPE, CDATA and comments. Throws when the file is not well-formed. */
  readCanonical(xmlPath: string): Promise<string>
}
export type ExtractedText = { pages: PageText[]; readByOcr: boolean }

export async function extractPdf(pdfPath: string, reader: PdfReader): Promise<ExtractedText> {
  const layer = await reader.readTextLayer(pdfPath)
  const pages: PageText[] = []
  // Sequential on purpose: each OCR call is its own process.
  for (const [index, text] of layer.entries()) {
    if (text !== null && text.trim()) {
      pages.push({ page: index + 1, text, ocr: false })
      continue
    }
    const recognized = await reader.recognizePage(pdfPath, index)
    const found = recognized.trim() !== ''
    pages.push({ page: index + 1, text: found ? recognized : '', ocr: found })
  }
  if (pages.every((page) => !page.text)) throw new Error('글자를 전혀 읽지 못했습니다')
  return { pages, readByOcr: pages.some((page) => page.ocr) }
}

export async function extractXml(xmlPath: string, reader: XmlReader): Promise<ExtractedText> {
  // Checked before parsing: the parser silently drops unknown entities and can hang on nested ones.
  const entity = findCustomEntity(await readFile(xmlPath))
  if (entity) throw new Error(`지원하지 않는 문자 표기가 있습니다: ${entity}`)
  const text = jatsToText(await reader.readCanonical(xmlPath))
  return { pages: [{ page: 1, text, ocr: false }], readByOcr: false }
}

export function extractPlainText(bytes: Uint8Array): ExtractedText {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('UTF-8로 읽을 수 없는 파일입니다. UTF-8로 저장한 뒤 다시 등록하세요')
  }
  if (!text.trim()) throw new Error('파일에 내용이 없습니다')
  return { pages: [{ page: 1, text, ocr: false }], readByOcr: false }
}
