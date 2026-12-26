import { parseArgs } from 'node:util'
import { registerSource } from './register.js'
import type { RegisterDeps, RegisterResult } from './register.js'
import type { SourceInput, SourceRecord } from './source.js'

export type CliDeps = RegisterDeps & {
  out: (line: string) => void
  err: (line: string) => void
  confirm: (question: string) => Promise<boolean>
}

const USAGE = [
  '사용법:',
  '  add <파일> --kind <가이드라인|연구|교과서> --title <제목> --author <저자/기관> --year <연도> [--doi <DOI>] [--url <URL>] [--isbn <ISBN>]',
  '  add <파일> --kind "임상 경험" --person <누구의 경험인지>',
  '    파일: 가이드라인·연구·교과서는 .pdf·.xml·.txt·.md, 임상 경험은 .txt·.md',
  '  list',
  '  remove <ID>',
]

const ADD_OPTIONS = {
  kind: { type: 'string' },
  title: { type: 'string' },
  author: { type: 'string' },
  year: { type: 'string' },
  doi: { type: 'string' },
  url: { type: 'string' },
  isbn: { type: 'string' },
  person: { type: 'string' },
} as const

const MIN_ID_LENGTH = 6

function describeSource(record: SourceRecord, path: string): string[] {
  const { citation } = record
  const fields: [string, string | undefined][] =
    citation.kind === '임상 경험'
      ? [['누구의 경험인지', citation.person]]
      : [
          ['제목', citation.title],
          ['저자/기관', citation.author],
          ['연도', citation.year],
          ['DOI', citation.doi],
          ['URL', citation.url],
          ['ISBN', citation.isbn],
        ]
  return [
    `ID: ${record.id.slice(0, 12)}`,
    `  근거 종류: ${citation.kind}`,
    `  파일 형식: ${record.format}`,
    ...fields.filter(([, value]) => value).map(([name, value]) => `  ${name}: ${value}`),
    `  사본: ${path}`,
    ...(record.readByOcr ? ['  OCR로 읽음'] : []),
  ]
}

function printUsage(deps: CliDeps): number {
  for (const line of USAGE) deps.err(line)
  return 1
}

function report(result: RegisterResult, deps: CliDeps): number {
  switch (result.status) {
    case 'registered': {
      deps.out(`등록했습니다 (ID: ${result.record.id.slice(0, 12)})`)
      if (result.record.citation.kind === '임상 경험') {
        deps.out('환자 정보 검사에서 걸린 것이 없습니다. 호칭 없이 적힌 이름처럼 찾지 못하는 것이 있으니 직접 한 번 더 확인하세요')
      } else if (result.record.format === 'PDF') {
        const { total, textLayer, ocr, blank } = result.pages
        deps.out(`전체 ${total}쪽: 글자층 ${textLayer}쪽, OCR ${ocr}쪽, 글자 없음 ${blank}쪽`)
      }
      return 0
    }
    case 'invalid':
      if (result.missing.length > 0) deps.err(`빠진 항목: ${result.missing.join(', ')}`)
      for (const problem of result.problems) deps.err(problem)
      return 1
    case 'duplicate':
      deps.err('이미 등록된 자료입니다')
      for (const line of describeSource(result.existing, deps.store.originalPath(result.existing))) deps.err(line)
      return 1
    case 'patient-info':
      deps.err('환자 정보로 보이는 내용이 있어 등록하지 않았습니다')
      for (const { line, kind, match } of result.findings) deps.err(`  ${line}번째 줄 · ${kind} · ${match}`)
      deps.err('해당 내용을 지우거나 넓은 표현(예: 40대)으로 바꾼 뒤 다시 등록하세요')
      return 1
    case 'failed':
      deps.err(`등록하지 못했습니다: ${result.reason}`)
      return 1
  }
}

async function list(deps: CliDeps): Promise<number> {
  const records = await deps.store.list()
  if (records.length === 0) deps.out('등록한 자료가 없습니다')
  for (const record of records) {
    for (const line of describeSource(record, deps.store.originalPath(record))) deps.out(line)
  }
  return 0
}

async function remove(id: string, deps: CliDeps): Promise<number> {
  if (id.length < MIN_ID_LENGTH) {
    deps.err(`ID는 앞 ${MIN_ID_LENGTH}자 이상 입력하세요`)
    return 1
  }
  const matches = (await deps.store.list()).filter((record) => record.id.startsWith(id))
  const [target] = matches
  if (!target) {
    deps.err(`ID가 ${id}(으)로 시작하는 자료가 없습니다`)
    return 1
  }
  if (matches.length > 1) {
    deps.err(`ID가 ${id}(으)로 시작하는 자료가 ${matches.length}개입니다. 더 길게 입력하세요`)
    return 1
  }
  for (const line of describeSource(target, deps.store.originalPath(target))) deps.out(line)
  if (!(await deps.confirm('이 자료를 삭제할까요? (y/N) '))) {
    deps.out('삭제하지 않았습니다')
    return 0
  }
  await deps.store.remove(target.id)
  deps.out('삭제했습니다')
  return 0
}

/** Returns the exit code. */
export async function runCli(args: string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = args
  if (command !== 'add' && command !== 'list' && command !== 'remove') return printUsage(deps)

  let positionals: string[]
  let input: SourceInput
  try {
    const parsed = parseArgs({ args: rest, options: command === 'add' ? ADD_OPTIONS : {}, allowPositionals: true })
    positionals = parsed.positionals
    input = parsed.values as SourceInput
  } catch (error) {
    deps.err(error instanceof Error ? error.message : String(error))
    return printUsage(deps)
  }
  if (positionals.length !== (command === 'list' ? 0 : 1)) return printUsage(deps)

  try {
    if (command === 'add') return report(await registerSource(positionals[0]!, input, deps), deps)
    if (command === 'remove') return await remove(positionals[0]!, deps)
    return await list(deps)
  } catch (error) {
    deps.err(error instanceof Error ? error.message : String(error))
    return 1
  }
}
