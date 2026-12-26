import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PdfReader } from './extract.js'
import { runOsascript } from './osascript.js'
import { orderPageText } from './page-order.js'
import type { LineBox, PageBox, PageLines } from './page-order.js'

export type MacosPdfReaderOptions = { textTimeoutMs?: number; ocrTimeoutMs?: number } // defaults 120_000 / 60_000 per page

const SCRIPT = fileURLToPath(new URL('./pdf-reader.jxa.js', import.meta.url))
const UNREADABLE = 'PDF 처리 프로그램의 출력을 해석할 수 없습니다'

function isRectangle(value: unknown): value is PageBox {
  const rect = value as Partial<PageBox> | null
  return [rect?.x, rect?.y, rect?.width, rect?.height].every((n) => typeof n === 'number')
}

function isPageLines(value: unknown): value is PageLines {
  const page = value as Partial<PageLines> | null
  return (
    typeof page?.text === 'string' &&
    isRectangle(page.box) &&
    Array.isArray(page.lines) &&
    page.lines.every((line) => isRectangle(line) && typeof (line as Partial<LineBox>).text === 'string')
  )
}

export function createMacosPdfReader(options: MacosPdfReaderOptions = {}): PdfReader {
  const { textTimeoutMs = 120_000, ocrTimeoutMs = 60_000 } = options
  return {
    async readTextLayer(pdfPath) {
      const { pages } = await runOsascript(SCRIPT, ['text', resolve(pdfPath)], { timeoutMs: textTimeoutMs, subject: 'PDF' })
      if (!Array.isArray(pages) || !pages.every((page) => page === null || isPageLines(page))) {
        throw new Error(UNREADABLE)
      }
      return pages.map((page: PageLines | null) => page && orderPageText(page))
    },
    async recognizePage(pdfPath, pageIndex) {
      const args = ['ocr', resolve(pdfPath), String(pageIndex)]
      const { text } = await runOsascript(SCRIPT, args, { timeoutMs: ocrTimeoutMs, subject: 'PDF' })
      if (typeof text !== 'string') throw new Error(UNREADABLE)
      return text
    },
  }
}
