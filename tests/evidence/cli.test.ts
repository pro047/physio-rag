import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { runCli } from '../../src/evidence/cli.js'
import type { CliDeps } from '../../src/evidence/cli.js'
import type { PdfReader } from '../../src/evidence/extract.js'
import { createEvidenceStore } from '../../src/evidence/store.js'
import { entries, experienceRecord, fakePdfReader, fakeXmlReader, jatsArticle, makeTempDir, pdfBytes, snapshot, writeInput, writeSourceFolder } from './helpers.js'

const BIN = fileURLToPath(new URL('../../bin/evidence.mjs', import.meta.url))
const STUDY_ARGS = ['--kind', '연구', '--title', '가상 요통 연구', '--author', '홍가상', '--year', '2021']
const STUDY_IDS = ['--doi', '10.1234/fake', '--url', 'https://example.com/Fake', '--isbn', '978-0-00-000000-2']
const EXPERIENCE_ARGS = ['--kind', '임상 경험', '--person', '박경험']

async function setup(pdfReader: PdfReader = fakePdfReader(['지어낸 본문'])) {
  const root = await makeTempDir()
  const dataDir = join(root, 'data')
  const store = createEvidenceStore(dataDir)
  let clock = Date.parse('2026-12-26T00:00:00.000Z')

  /** Runs one command and collects what it printed. `answer` is what the user replies to confirm. */
  const run = async (args: string[], answer = false, reader = pdfReader) => {
    const out: string[] = []
    const err: string[] = []
    const shownBeforeConfirm: string[] = []
    const deps: CliDeps = {
      store,
      pdfReader: reader,
      xmlReader: fakeXmlReader(jatsArticle('<p>지어낸 본문</p>')),
      now: () => new Date((clock += 1000)),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      confirm: async () => {
        shownBeforeConfirm.push([...out, ...err].join('\n'))
        return answer
      },
    }
    const code = await runCli(args, deps)
    return { code, out: out.join('\n'), err: err.join('\n'), shownBeforeConfirm }
  }
  return { root, dataDir, store, run }
}

describe('add', () => {
  test('AC-30: 글자층·OCR·빈 페이지가 섞인 PDF를 등록하면 쪽수를 나눠 보여줘야 한다', async () => {
    const { root, run } = await setup(fakePdfReader(['본문', null, null], { 1: '스캔', 2: '' }))
    const file = await writeInput(root, 'mixed.pdf', pdfBytes(['x', '', '']))

    const result = await run(['add', file, ...STUDY_ARGS, ...STUDY_IDS])

    expect(result.code).toBe(0)
    expect(result.out).toContain('전체 3쪽: 글자층 1쪽, OCR 1쪽, 글자 없음 1쪽')
    expect(result.err).toBe('')
  })

  test('AC-36: 환자 정보가 두 줄에 있으면 두 건을 모두 보여주고 1을 돌려줘야 한다', async () => {
    const { root, dataDir, run } = await setup()
    const file = await writeInput(root, 'note.txt', '굴곡 시 통증\n45세 남성\n2026-12-26 내원\n')

    const result = await run(['add', file, ...EXPERIENCE_ARGS])

    expect(result.code).toBe(1)
    expect(result.err).toContain('환자 정보로 보이는 내용이 있어 등록하지 않았습니다')
    const findingLines = result.err.split('\n').filter((line) => line.includes('번째 줄'))
    expect(findingLines.map((line) => line.trim())).toEqual(['2번째 줄 · 나이 · 45세', '3번째 줄 · 날짜 · 2026-12-26'])
    expect(result.err).toContain('해당 내용을 지우거나 넓은 표현(예: 40대)으로 바꾼 뒤 다시 등록하세요')
    expect(await entries(dataDir, 'sources')).toEqual([])
  })

  test('AC-36: 임상 경험에서 걸린 것이 없으면 직접 확인하라는 안내와 함께 등록해야 한다', async () => {
    const { root, store, run } = await setup()
    const file = await writeInput(root, 'note.txt', '굴곡 시 통증\n')

    const result = await run(['add', file, ...EXPERIENCE_ARGS])

    expect(result.code).toBe(0)
    expect(result.out).toContain('환자 정보 검사에서 걸린 것이 없습니다')
    expect(result.out).toContain('직접 한 번 더 확인하세요')
    expect((await store.list()).map((record) => record.citation)).toEqual([{ kind: '임상 경험', person: '박경험' }])
  })

  test('AC-3: 출처 항목이 빠지면 빠진 이름을 모두 stderr에 보여주고 1을 돌려줘야 한다', async () => {
    const { root, dataDir, run } = await setup()
    const file = await writeInput(root, 'source.pdf', pdfBytes(['x']))

    const result = await run(['add', file, '--kind', '연구', '--author', '홍가상'])

    expect(result.code).toBe(1)
    for (const name of ['제목', '연도', '식별 정보(DOI·URL·ISBN 중 하나 이상)']) expect(result.err).toContain(name)
    expect(await entries(dataDir, 'sources')).toEqual([])
  })

  test('AC-12: 이미 있는 자료를 등록하면 기존 자료를 보여주고 1을 돌려줘야 한다', async () => {
    const { root, store, run } = await setup()
    const file = await writeInput(root, 'source.pdf', pdfBytes(['x']))
    await run(['add', file, ...STUDY_ARGS, ...STUDY_IDS])

    const result = await run(['add', file, ...STUDY_ARGS, ...STUDY_IDS])

    const [existing] = await store.list()
    expect(result.code).toBe(1)
    expect(result.err).toContain('이미 등록된 자료입니다')
    expect(`${result.out}\n${result.err}`).toContain(existing!.id.slice(0, 12))
    expect(`${result.out}\n${result.err}`).toContain('가상 요통 연구')
    expect(await store.list()).toHaveLength(1)
  })

  test('AC-11: 추출이 실패하면 이유를 stderr에 보여주고 1을 돌려줘야 한다', async () => {
    const { root, run } = await setup(fakePdfReader(new Error('가짜 추출 고장')))
    const file = await writeInput(root, 'source.pdf', pdfBytes(['x']))

    const result = await run(['add', file, ...STUDY_ARGS, ...STUDY_IDS])

    expect(result.code).toBe(1)
    expect(result.err).toContain('가짜 추출 고장')
  })
})

describe('파일 형식', () => {
  const FILES: [string, string, string | Buffer][] = [
    ['PDF', 'source.pdf', pdfBytes(['x'])],
    ['XML', 'source.xml', jatsArticle('<p>지어낸 본문</p>')],
    ['텍스트', 'source.txt', '지어낸 본문'],
  ]

  test('AC-123: 형식이 다른 자료가 섞여 있으면 목록에 자료마다 근거 종류 다음 줄에 형식이 나와야 한다', async () => {
    const { root, run } = await setup()
    for (const [format, name, content] of FILES) {
      const args = ['--kind', '연구', '--title', `가상 ${format} 연구`, '--author', '홍가상', '--year', '2021', '--isbn', '978-1']
      await run(['add', await writeInput(root, name, content), ...args])
    }
    await run(['add', await writeInput(root, 'note.md', '굴곡 시 통증'), ...EXPERIENCE_ARGS])

    const result = await run(['list'])

    const sources = result.out.split(/^ID: /m).slice(1).map((source) => source.split('\n').slice(1, 4))
    expect(sources).toEqual([
      ['  근거 종류: 연구', '  파일 형식: PDF', '  제목: 가상 PDF 연구'],
      ['  근거 종류: 연구', '  파일 형식: XML', '  제목: 가상 XML 연구'],
      ['  근거 종류: 연구', '  파일 형식: 텍스트', '  제목: 가상 텍스트 연구'],
      ['  근거 종류: 임상 경험', '  파일 형식: 텍스트', '  누구의 경험인지: 박경험'],
    ])
  })

  test.each(FILES)('AC-123: %s 자료를 지우거나 다시 등록하면 삭제 확인과 중복 안내에 형식이 나와야 한다', async (format, name, content) => {
    const { root, store, run } = await setup()
    const file = await writeInput(root, name, content)
    await run(['add', file, ...STUDY_ARGS, ...STUDY_IDS])
    const [record] = await store.list()

    const removal = await run(['remove', record!.id], false)
    const duplicate = await run(['add', file, ...STUDY_ARGS, ...STUDY_IDS])

    expect(removal.shownBeforeConfirm[0]!.split('\n')).toContain(`  파일 형식: ${format}`)
    expect(duplicate.err.split('\n')).toContain(`  파일 형식: ${format}`)
  })

  test.each(FILES)('AC-124: %s 문헌을 등록하면 쪽수 줄은 PDF일 때만 나와야 한다', async (format, name, content) => {
    const { root, run } = await setup()

    const result = await run(['add', await writeInput(root, name, content), ...STUDY_ARGS, ...STUDY_IDS])

    expect(result).toMatchObject({ code: 0, err: '' })
    expect(result.out).toContain('등록했습니다')
    const pageLines = result.out.split('\n').filter((line) => /전체 \d+쪽/.test(line))
    expect(pageLines).toEqual(format === 'PDF' ? ['전체 1쪽: 글자층 1쪽, OCR 0쪽, 글자 없음 0쪽'] : [])
    expect(result.out).not.toContain('환자 정보')
  })

  test('사용법을 보여주면 받는 파일 확장자가 모두 나와야 한다', async () => {
    const { run } = await setup()

    const result = await run(['add'])

    expect(result.code).toBe(1)
    for (const extension of ['.pdf', '.xml', '.txt', '.md']) expect(result.err).toContain(extension)
  })
})

describe('list', () => {
  test('AC-17: 자료가 없으면 빈 상태 문구와 0을 돌려줘야 한다', async () => {
    const { run } = await setup()

    const result = await run(['list'])

    expect(result).toMatchObject({ code: 0, out: '등록한 자료가 없습니다', err: '' })
  })

  test('AC-16: 자료가 있으면 종류·출처·사본 경로를 보여주고 OCR 표시는 OCR 자료에만 있어야 한다', async () => {
    const { root, store, run } = await setup()
    await run(['add', await writeInput(root, 'text.pdf', pdfBytes(['x'])), ...STUDY_ARGS, ...STUDY_IDS])
    await run(['add', await writeInput(root, 'note.txt', '굴곡 시 통증'), ...EXPERIENCE_ARGS])

    const withoutOcr = await run(['list'])

    expect(withoutOcr.code).toBe(0)
    for (const record of await store.list()) {
      expect(withoutOcr.out).toContain(record.id.slice(0, 12))
      expect(withoutOcr.out).toContain(store.originalPath(record))
    }
    const values = ['연구', '가상 요통 연구', '홍가상', '2021', '10.1234/fake', 'https://example.com/Fake', '978-0-00-000000-2']
    for (const value of [...values, '임상 경험', '박경험']) expect(withoutOcr.out).toContain(value)
    expect(withoutOcr.out).not.toContain('OCR로 읽음')

    const scan = await writeInput(root, 'scan.pdf', pdfBytes(['']))
    const scanArgs = ['--kind', '교과서', '--title', '가상 교과서', '--author', '김가상', '--year', '2020', '--isbn', '978-1']
    await run(['add', scan, ...scanArgs], false, fakePdfReader([null], { 0: '스캔' }))

    const withOcr = await run(['list'])

    expect(withOcr.out).toContain('가상 교과서')
    expect(withOcr.out.split('OCR로 읽음')).toHaveLength(2)
  })
})

describe('remove', () => {
  const ID_A = 'abcdef1'.padEnd(64, '0')
  const ID_B = 'abcdef2'.padEnd(64, '0')

  async function withTwoSources() {
    const context = await setup()
    await writeSourceFolder(context.dataDir, experienceRecord(ID_A, '박경험'), '첫째 글')
    await writeSourceFolder(context.dataDir, experienceRecord(ID_B, '최경험'), '둘째 글')
    return context
  }

  test('AC-18: 확인을 묻기 전에 지울 자료를 보여주고, 거절하면 파일을 그대로 둬야 한다', async () => {
    const { dataDir, run } = await withTwoSources()
    const before = await snapshot(dataDir)

    const result = await run(['remove', ID_A], false)

    expect(result.shownBeforeConfirm).toHaveLength(1)
    expect(result.shownBeforeConfirm[0]).toContain(ID_A.slice(0, 12))
    expect(result.shownBeforeConfirm[0]).toContain('박경험')
    expect(result.shownBeforeConfirm[0]).not.toContain('최경험')
    expect(result.code).toBe(0)
    expect(`${result.out}\n${result.err}`).toContain('삭제하지 않았습니다')
    expect(await snapshot(dataDir)).toEqual(before)
  })

  test('AC-19: 동의하면 그 자료 폴더만 없어지고 다른 자료와 원래 파일은 그대로여야 한다', async () => {
    const { root, dataDir, store, run } = await setup()
    const input = await writeInput(root, 'target.txt', '지울 글')
    await run(['add', input, ...EXPERIENCE_ARGS])
    const [target] = await store.list()
    const otherDir = await writeSourceFolder(dataDir, experienceRecord(ID_B, '최경험'), '둘째 글')
    const otherBefore = await snapshot(otherDir)

    const result = await run(['remove', target!.id.slice(0, 12)], true)

    expect(result.code).toBe(0)
    expect(await entries(dataDir, 'sources')).toEqual([ID_B])
    expect(await snapshot(otherDir)).toEqual(otherBefore)
    expect(await readFile(input, 'utf8')).toBe('지울 글')
  })

  test.each([
    ['맞는 자료가 없는 ID', '123456789'],
    ['6자보다 짧은 ID', 'abcde'],
    ['두 자료에 맞는 ID', 'abcdef'],
  ])('AC-21: %s면 확인을 묻지 않고 1을 돌려주며 지우지 않아야 한다', async (_name, id) => {
    const { dataDir, run } = await withTwoSources()

    const result = await run(['remove', id], true)

    expect(result.code).toBe(1)
    expect(result.err).toMatch(/\S/)
    expect(result.shownBeforeConfirm).toEqual([])
    expect(await entries(dataDir, 'sources')).toEqual([ID_A, ID_B])
  })

  test('AC-21: 한 자료에만 맞아도 6자보다 짧으면 지우지 않고, 6자면 지워야 한다', async () => {
    const { dataDir, run } = await setup()
    await writeSourceFolder(dataDir, experienceRecord(ID_A, '박경험'), '첫째 글')

    const short = await run(['remove', ID_A.slice(0, 5)], true)

    expect(short.code).toBe(1)
    expect(short.shownBeforeConfirm).toEqual([])
    expect(await entries(dataDir, 'sources')).toEqual([ID_A])

    const enough = await run(['remove', ID_A.slice(0, 6)], true)

    expect(enough.code).toBe(0)
    expect(await entries(dataDir, 'sources')).toEqual([])
  })
})

test.each([
  ['모르는 명령', ['delete-all']],
  ['모르는 옵션', ['list', '--force']],
])('%s이면 사용법을 stderr에 보여주고 1을 돌려줘야 한다', async (_name, args) => {
  const { run } = await setup()

  const result = await run(args)

  expect(result.code).toBe(1)
  for (const command of ['add', 'list', 'remove']) expect(result.err).toContain(command)
})

describe('bin/evidence.mjs', () => {
  const TIMEOUT = 30_000
  const ID = 'abcdef1'.padEnd(64, '0')

  /** `input` is sent to stdin, which is then closed. */
  function runBin(root: string, args: string[], input = '') {
    return spawnSync(process.execPath, [BIN, ...args], {
      cwd: root,
      env: { ...process.env, EVIDENCE_DATA_DIR: join(root, 'data') },
      encoding: 'utf8',
      input,
      timeout: 20_000,
    })
  }

  test('AC-27: 자료가 없을 때 list를 실제로 실행하면 빈 상태 문구와 0이 나와야 한다', { timeout: TIMEOUT }, async () => {
    const result = runBin(await makeTempDir(), ['list'])

    expect(result.stdout.trim()).toBe('등록한 자료가 없습니다')
    expect(result.status).toBe(0)
  })

  test.each([
    ['stdin이 닫히면', ''],
    ['n이라고 답하면', 'n\n'],
    ['빈 줄로 답하면', '\n'],
  ])('AC-27: remove를 실행하고 %s 지우지 않아야 한다', { timeout: TIMEOUT }, async (_name, input) => {
    const root = await makeTempDir()
    await writeSourceFolder(join(root, 'data'), experienceRecord(ID, '박경험'), '지어낸 글')
    const before = await snapshot(join(root, 'data'))

    const result = runBin(root, ['remove', ID], input)

    expect(`${result.stdout}\n${result.stderr}`).toContain('삭제하지 않았습니다')
    expect(result.status).toBe(0)
    expect(await snapshot(join(root, 'data'))).toEqual(before)
  })

  test.each(['y', 'yes', '예'])('remove를 실행하고 %s라고 답하면 지워야 한다', { timeout: TIMEOUT }, async (answer) => {
    const root = await makeTempDir()
    await writeSourceFolder(join(root, 'data'), experienceRecord(ID, '박경험'), '지어낸 글')

    const result = runBin(root, ['remove', ID], `${answer}\n`)

    expect(result.status).toBe(0)
    expect(await entries(root, 'data', 'sources')).toEqual([])
  })

  test('AC-125: JATS XML을 실제로 등록하면 참고문헌 번호가 구분된 글이 저장되고 목록에 XML로 나와야 한다', { timeout: TIMEOUT }, async () => {
    const root = await makeTempDir()
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Archiving and Interchange DTD v1.3 20210610//EN" "JATS-archivearticle1-3.dtd">',
      '<article xmlns:xlink="http://www.w3.org/1999/xlink"><front/><body>',
      '<!-- made up --><p>A made-up trial from 2017<sup><xref ref-type="bibr" rid="b40">40</xref></sup> &#x3b1; &lt; 5.</p>',
      '</body></article>',
    ].join('\n')
    const file = await writeInput(root, 'article.xml', xml)

    const added = runBin(root, ['add', file, ...STUDY_ARGS, ...STUDY_IDS])
    const listed = runBin(root, ['list'])

    expect(added).toMatchObject({ status: 0, stderr: '' })
    const store = createEvidenceStore(join(root, 'data'))
    const [record] = await store.list()
    expect(await store.readText(record!.id)).toEqual([{ page: 1, text: 'A made-up trial from 2017[40] α < 5.', ocr: false }])
    expect(await readFile(store.originalPath(record!), 'utf8')).toBe(xml)
    expect(listed.status).toBe(0)
    expect(listed.stdout.split('\n')).toContain('  파일 형식: XML')
  })

  test('입력 오류면 이유를 stderr에 쓰고 종료 코드가 1이어야 한다', { timeout: TIMEOUT }, async () => {
    const result = runBin(await makeTempDir(), ['remove', 'abcdef'])

    expect(result.stderr).toMatch(/\S/)
    expect(result.stdout).toBe('')
    expect(result.status).toBe(1)
  })
})
