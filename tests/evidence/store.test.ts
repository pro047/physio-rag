import { createHash } from 'node:crypto'
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { createEvidenceStore } from '../../src/evidence/store.js'
import type { EvidenceStore } from '../../src/evidence/store.js'
import { entries, exitedPid, experienceRecord, liveProcess, makeTempDir, snapshot, writeInput, writeSourceFolder } from './helpers.js'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

async function setup() {
  const root = await makeTempDir()
  const dataDir = join(root, 'data')
  return { root, dataDir, store: createEvidenceStore(dataDir) }
}

async function save(store: EvidenceStore, root: string, text: string, registeredAt?: string) {
  const input = await writeInput(root, `${sha256(text).slice(0, 8)}.txt`, text)
  const staged = await store.stage(input, 'original.txt')
  const record = experienceRecord(staged.id, '홍가상', registeredAt)
  const result = await store.commit(staged, record, [{ page: 1, text, ocr: false }])
  return { input, staged, record, result }
}

describe('저장과 조회', () => {
  test('아직 아무것도 저장하지 않았으면 빈 목록을 돌려줘야 한다', async () => {
    const { store } = await setup()

    expect(await store.list()).toEqual([])
  })

  test('stage를 부르면 자기 프로세스 번호가 든 임시 폴더에 사본과 해시를 만들어야 한다', async () => {
    const { root, dataDir, store } = await setup()
    const input = await writeInput(root, 'note.txt', '지어낸 글')

    const staged = await store.stage(input, 'original.txt')

    expect(staged.id).toBe(sha256('지어낸 글'))
    expect(dirname(staged.dir)).toBe(join(dataDir, '.staging'))
    expect(basename(staged.dir)).toMatch(new RegExp(`^${process.pid}-.+`))
    expect(await readFile(staged.path, 'utf8')).toBe('지어낸 글')
    expect(await store.list()).toEqual([])
  })

  test('commit하면 기록·글·사본을 정해진 위치에서 읽을 수 있어야 한다', async () => {
    const { root, dataDir, store } = await setup()

    const { record, result } = await save(store, root, '지어낸 글')

    const dir = join(dataDir, 'sources', record.id)
    const pages = [{ page: 1, text: '지어낸 글', ocr: false }]
    expect(result).toBe('saved')
    expect(await store.list()).toEqual([record])
    expect(await store.readText(record.id)).toEqual(pages)
    expect(store.originalPath(record)).toBe(join(dir, 'original.txt'))
    expect(await readFile(store.originalPath(record), 'utf8')).toBe('지어낸 글')
    expect(JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))).toEqual(record)
    expect(JSON.parse(await readFile(join(dir, 'text.json'), 'utf8'))).toEqual({ pages })
    expect(await entries(dataDir, '.staging')).toEqual([])
  })

  test('같은 내용을 두 번 commit하면 exists를 돌려주고 먼저 저장한 것을 바꾸지 않아야 한다', async () => {
    const { root, dataDir, store } = await setup()
    await save(store, root, '지어낸 글', '2026-01-01T00:00:00.000Z')
    const before = await snapshot(join(dataDir, 'sources'))

    const second = await save(store, root, '지어낸 글', '2026-02-02T00:00:00.000Z')
    await store.discard(second.staged)

    expect(second.result).toBe('exists')
    expect(await snapshot(join(dataDir, 'sources'))).toEqual(before)
    expect(await entries(dataDir, '.staging')).toEqual([])
  })

  test('여러 건이면 저장한 순서가 아니라 등록 시각이 이른 것부터 돌려줘야 한다', async () => {
    const { root, store } = await setup()
    const middle = await save(store, root, '둘째', '2026-02-01T00:00:00.000Z')
    const last = await save(store, root, '셋째', '2026-03-01T00:00:00.000Z')
    const first = await save(store, root, '첫째', '2026-01-01T00:00:00.000Z')

    const records = await store.list()

    expect(records).toEqual([first.record, middle.record, last.record])
  })

  test('sources에 폴더가 아닌 파일이 있으면 건너뛰어야 한다', async () => {
    const { root, dataDir, store } = await setup()
    const { record } = await save(store, root, '지어낸 글')
    await writeFile(join(dataDir, 'sources', '.DS_Store'), 'x')

    expect(await store.list()).toEqual([record])
  })

  test('meta.json이 깨져 있으면 건너뛰지 않고 폴더 경로가 든 오류를 던져야 한다', async () => {
    const { dataDir, store } = await setup()
    const id = 'a'.repeat(64)
    const dir = await writeSourceFolder(dataDir, experienceRecord(id, '홍가상'), '지어낸 글')
    await writeFile(join(dir, 'meta.json'), '{ broken')

    await expect(store.list()).rejects.toThrow(dir)
  })

  test('원래 파일이 없어 stage가 실패하면 임시 폴더를 남기지 않아야 한다', async () => {
    const { root, dataDir, store } = await setup()

    await expect(store.stage(join(root, 'none.txt'), 'original.txt')).rejects.toThrow()

    expect(await entries(dataDir, '.staging')).toEqual([])
  })
})

test('AC-19: 하나를 remove하면 그 폴더 전체만 없어지고 다른 자료와 원래 파일은 그대로여야 한다', async () => {
  const { root, dataDir, store } = await setup()
  const target = await save(store, root, '지울 글')
  const other = await save(store, root, '남길 글')
  const otherDir = join(dataDir, 'sources', other.record.id)
  const otherBefore = await snapshot(otherDir)

  await store.remove(target.record.id)

  expect(await entries(dataDir, 'sources')).toEqual([other.record.id])
  expect(await entries(dataDir, '.trash')).toEqual([])
  expect(await snapshot(otherDir)).toEqual(otherBefore)
  expect(await readFile(target.input, 'utf8')).toBe('지울 글')
})

describe('찌꺼기 정리', () => {
  type Action = 'stage' | 'remove'

  /** Returns a function that triggers cleanup through the given operation. */
  async function prepare(action: Action) {
    const context = await setup()
    const { record } = await save(context.store, context.root, '이미 있는 글')
    const input = await writeInput(context.root, 'next.txt', '다음 글')
    const run = async () => {
      if (action === 'remove') return context.store.remove(record.id)
      await context.store.discard(await context.store.stage(input, 'original.txt'))
    }
    return { ...context, run }
  }

  async function addLeftover(dataDir: string, area: string, name: string) {
    const dir = join(dataDir, area, name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'original.txt'), `${area}/${name}`)
    return dir
  }

  test.each<Action>(['stage', 'remove'])(
    'AC-26: 주인 프로세스가 끝난 폴더는 방금 만든 것이어도 %s 때 지워져야 한다',
    async (action) => {
      const { dataDir, run } = await prepare(action)
      const pid = await exitedPid()
      await addLeftover(dataDir, '.staging', `${pid}-dead`)
      await addLeftover(dataDir, '.trash', `${pid}-dead`)

      await run()

      expect(await entries(dataDir, '.staging')).toEqual([])
      expect(await entries(dataDir, '.trash')).toEqual([])
    },
  )

  test.each<Action>(['stage', 'remove'])(
    'AC-28: 주인이 살아 있는 오래된 폴더와 이름 모양이 다른 항목은 %s 뒤에도 내용까지 남아야 한다',
    async (action) => {
      const { dataDir, run } = await prepare(action)
      const { pid } = await liveProcess()
      const old = new Date(Date.now() - 72 * 60 * 60 * 1000)
      // Process 1 always exists; signalling it gives EPERM for a normal user, which must not count as "gone".
      const names = [`${pid}-live`, '1-other-user', '0-zero', 'notes', 'x12-abc']
      const expected: Record<string, string> = {}
      for (const area of ['.staging', '.trash']) {
        for (const name of names) {
          const dir = await addLeftover(dataDir, area, name)
          await utimes(dir, old, old)
          expected[`${name}/original.txt`] = Buffer.from(`${area}/${name}`).toString('base64')
        }
        await writeFile(join(dataDir, area, '.DS_Store'), 'x')
      }
      const stagingBefore = await snapshot(join(dataDir, '.staging'))
      const trashBefore = await snapshot(join(dataDir, '.trash'))
      expect(Object.keys(stagingBefore).sort()).toEqual([...Object.keys(expected), '.DS_Store'].sort())

      await run()

      expect(await snapshot(join(dataDir, '.staging'))).toEqual(stagingBefore)
      expect(await snapshot(join(dataDir, '.trash'))).toEqual(trashBefore)
    },
  )
})
