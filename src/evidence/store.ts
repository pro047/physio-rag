import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { PageText, SourceRecord } from './source.js'

export type StagedFile = { dir: string; path: string; id: string } // id = SHA-256 of the staged copy
export type EvidenceStore = {
  list(): Promise<SourceRecord[]>                      // registeredAt ascending
  readText(id: string): Promise<PageText[]>
  originalPath(record: SourceRecord): string
  stage(sourcePath: string, originalFile: string): Promise<StagedFile>
  commit(staged: StagedFile, record: SourceRecord, pages: PageText[]): Promise<'saved' | 'exists'>
  discard(staged: StagedFile): Promise<void>
  remove(id: string): Promise<void>
}

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

/**
 * Removes a leftover folder only when the process named in it is gone.
 * Age is not used: a long OCR run may legitimately own an old folder.
 */
async function removeIfAbandoned(area: string, name: string): Promise<void> {
  const owner = /^([1-9]\d*)-/.exec(name) // pid 0 would address our own process group
  if (!owner) return
  try {
    process.kill(Number(owner[1]), 0) // signal 0 only checks existence
  } catch (error) {
    if (errorCode(error) === 'ESRCH') await rm(join(area, name), { recursive: true, force: true })
  }
}

export function createEvidenceStore(dataDir: string): EvidenceStore {
  const sources = join(dataDir, 'sources')
  const staging = join(dataDir, '.staging')
  const trash = join(dataDir, '.trash')

  // Cleanup failures must not block registration or removal; the next run retries.
  async function cleanUp(): Promise<void> {
    for (const area of [staging, trash]) {
      const names = await readdir(area).catch(() => [])
      for (const name of names) await removeIfAbandoned(area, name).catch(() => {})
    }
  }

  return {
    async list() {
      const found = await readdir(sources, { withFileTypes: true }).catch((error: unknown) => {
        if (errorCode(error) === 'ENOENT') return []
        throw error
      })
      const records: SourceRecord[] = []
      for (const entry of found) {
        if (!entry.isDirectory()) continue
        const dir = join(sources, entry.name)
        try {
          records.push(JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')) as SourceRecord)
        } catch (error) {
          throw new Error(`자료 정보를 읽을 수 없습니다: ${dir}`, { cause: error })
        }
      }
      return records.sort((a, b) => a.registeredAt.localeCompare(b.registeredAt))
    },

    async readText(id) {
      const content = await readFile(join(sources, id, 'text.json'), 'utf8')
      return (JSON.parse(content) as { pages: PageText[] }).pages
    },

    originalPath(record) {
      return join(sources, record.id, record.originalFile)
    },

    async stage(sourcePath, originalFile) {
      await cleanUp()
      await mkdir(staging, { recursive: true })
      const dir = await mkdtemp(join(staging, `${process.pid}-`))
      try {
        const path = join(dir, originalFile)
        await copyFile(sourcePath, path)
        // Hash the copy, so the id, the text and the stored file always agree.
        return { dir, path, id: await sha256(path) }
      } catch (error) {
        await rm(dir, { recursive: true, force: true })
        throw error
      }
    },

    async commit(staged, record, pages) {
      await writeFile(join(staged.dir, 'meta.json'), JSON.stringify(record, null, 2))
      await writeFile(join(staged.dir, 'text.json'), JSON.stringify({ pages }, null, 2))
      await mkdir(sources, { recursive: true })
      try {
        await rename(staged.dir, join(sources, record.id))
      } catch (error) {
        if (errorCode(error) === 'ENOTEMPTY' || errorCode(error) === 'EEXIST') return 'exists'
        throw error
      }
      return 'saved'
    },

    async discard(staged) {
      await rm(staged.dir, { recursive: true, force: true })
    },

    async remove(id) {
      await cleanUp()
      await mkdir(trash, { recursive: true })
      const doomed = join(trash, `${process.pid}-${randomUUID()}`)
      // Rename first so a half-deleted source never shows up in the list.
      await rename(join(sources, id), doomed)
      try {
        await rm(doomed, { recursive: true, force: true })
      } catch (error) {
        throw new Error(`파일을 모두 지우지 못했습니다. 남은 경로: ${doomed}`, { cause: error })
      }
    },
  }
}
