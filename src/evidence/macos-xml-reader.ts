import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { XmlReader } from './extract.js'
import { runOsascript } from './osascript.js'

export type MacosXmlReaderOptions = { timeoutMs?: number } // default 60_000

const SCRIPT = fileURLToPath(new URL('./xml-reader.jxa.js', import.meta.url))

export function createMacosXmlReader(options: MacosXmlReaderOptions = {}): XmlReader {
  const { timeoutMs = 60_000 } = options
  return {
    async readCanonical(xmlPath) {
      const { xml } = await runOsascript(SCRIPT, [resolve(xmlPath)], { timeoutMs, subject: 'XML' })
      if (typeof xml !== 'string') throw new Error('XML 처리 프로그램의 출력을 해석할 수 없습니다')
      return xml
    },
  }
}
