import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PdfReader } from './extract.js'

export type MacosPdfReaderOptions = { textTimeoutMs?: number; ocrTimeoutMs?: number } // defaults 120_000 / 60_000 per page

const SCRIPT = fileURLToPath(new URL('./pdf-reader.jxa.js', import.meta.url))
const MAX_BUFFER = 256 * 1024 * 1024

type ScriptReply = { ok?: unknown; reason?: unknown; pages?: unknown; text?: unknown }

function runScript(args: string[], timeout: number): Promise<ScriptReply> {
  return new Promise((done, reject) => {
    execFile(
      'osascript',
      ['-l', 'JavaScript', SCRIPT, ...args],
      { timeout, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        if (error) {
          // stderr carries system log noise on success, so it is only used on failure.
          if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            return reject(new Error('PDF에서 나온 글이 너무 큽니다'))
          }
          if (error.killed) return reject(new Error(`PDF 처리 시간 초과 (${timeout}ms)`))
          const detail = stderr.trim() || (error.signal ? `신호 ${error.signal}` : `종료 코드 ${error.code}`)
          return reject(new Error(`PDF 처리 프로그램이 실패했습니다: ${detail}`))
        }
        let reply: ScriptReply | null
        try {
          reply = JSON.parse(stdout) as ScriptReply | null
        } catch {
          return reject(new Error('PDF 처리 프로그램의 출력을 해석할 수 없습니다'))
        }
        if (reply?.ok !== true) {
          const reason = typeof reply?.reason === 'string' ? reply.reason : 'PDF를 처리하지 못했습니다'
          return reject(new Error(reason))
        }
        done(reply)
      },
    )
  })
}

export function createMacosPdfReader(options: MacosPdfReaderOptions = {}): PdfReader {
  const { textTimeoutMs = 120_000, ocrTimeoutMs = 60_000 } = options
  return {
    async readTextLayer(pdfPath) {
      const { pages } = await runScript(['text', resolve(pdfPath)], textTimeoutMs)
      if (!Array.isArray(pages) || !pages.every((page) => page === null || typeof page === 'string')) {
        throw new Error('PDF 처리 프로그램의 출력을 해석할 수 없습니다')
      }
      return pages
    },
    async recognizePage(pdfPath, pageIndex) {
      const { text } = await runScript(['ocr', resolve(pdfPath), String(pageIndex)], ocrTimeoutMs)
      if (typeof text !== 'string') throw new Error('PDF 처리 프로그램의 출력을 해석할 수 없습니다')
      return text
    },
  }
}
