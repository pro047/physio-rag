#!/usr/bin/env node
import { registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

// Sources import each other as './x.js' (required by tsc), but only './x.ts' exists on disk.
const SRC = new URL('../src/', import.meta.url).href
registerHooks({
  resolve(specifier, context, nextResolve) {
    const isSourceImport = context.parentURL?.startsWith(SRC) && /^\.{1,2}\/.*\.js$/.test(specifier)
    return nextResolve(isSourceImport ? `${specifier.slice(0, -3)}.ts` : specifier, context)
  },
})

const { runCli } = await import('../src/evidence/cli.ts')
const { createMacosPdfReader } = await import('../src/evidence/macos-pdf-reader.ts')
const { createMacosXmlReader } = await import('../src/evidence/macos-xml-reader.ts')
const { createEvidenceStore } = await import('../src/evidence/store.ts')

const dataDir = process.env.EVIDENCE_DATA_DIR
  ? resolve(process.env.EVIDENCE_DATA_DIR)
  : fileURLToPath(new URL('../data/evidence', import.meta.url))

// Only an explicit yes counts; closed input (pipe, Ctrl+D) is a refusal.
function confirm(question) {
  return new Promise((done) => {
    const lines = createInterface({ input: process.stdin, output: process.stdout })
    lines.once('line', (answer) => {
      done(['y', 'yes', '예'].includes(answer.trim()))
      lines.close()
    })
    lines.once('close', () => done(false))
    lines.setPrompt(question)
    lines.prompt()
  })
}

process.exitCode = await runCli(process.argv.slice(2), {
  store: createEvidenceStore(dataDir),
  pdfReader: createMacosPdfReader(),
  xmlReader: createMacosXmlReader(),
  now: () => new Date(),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  confirm,
})
