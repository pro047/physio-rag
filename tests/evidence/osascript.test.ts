import { expect, test } from 'vitest'
import { runOsascript } from '../../src/evidence/osascript.js'
import { makeTempDir, writeInput } from './helpers.js'

// These tests start the real osascript with small made-up scripts, so they only run on macOS.
const TIMEOUT = 30_000

async function script(body: string): Promise<string> {
  return writeInput(await makeTempDir(), 'script.js', `function run(argv) { ${body} }`)
}

test('ok가 true면 인자를 그대로 넘기고 스크립트의 응답을 돌려줘야 한다', { timeout: TIMEOUT }, async () => {
  const path = await script('return JSON.stringify({ ok: true, args: argv })')
  const args = ['가상 "파일" it\'s $HOME', '2']

  const reply = await runOsascript(path, args, { timeoutMs: 20_000, subject: 'XML' })

  expect(reply).toEqual({ ok: true, args })
})

test.each(['PDF', 'XML'])('AC-117: %s 스크립트가 ok: false를 주면 스크립트의 이유로 거부해야 한다', { timeout: TIMEOUT }, async (subject) => {
  const path = await script('return JSON.stringify({ ok: false, reason: "지어낸 이유" })')

  await expect(runOsascript(path, [], { timeoutMs: 20_000, subject })).rejects.toThrow(/^지어낸 이유$/)
})

test.each(['PDF', 'XML'])('AC-117: %s 스크립트의 출력이 JSON이 아니면 해석할 수 없다는 이유로 거부해야 한다', { timeout: TIMEOUT }, async (subject) => {
  const path = await script('return "not json"')

  await expect(runOsascript(path, [], { timeoutMs: 20_000, subject })).rejects.toThrow(
    `${subject} 처리 프로그램의 출력을 해석할 수 없습니다`,
  )
})

test.each(['PDF', 'XML'])('AC-117: %s 스크립트가 비정상 종료하면 실패했다는 이유로 거부해야 한다', { timeout: TIMEOUT }, async (subject) => {
  const path = await script('throw new Error("made-up crash")')

  await expect(runOsascript(path, [], { timeoutMs: 20_000, subject })).rejects.toThrow(`${subject} 처리 프로그램이 실패했습니다`)
})

test('ok가 없는 JSON이면 거부해야 한다', { timeout: TIMEOUT }, async () => {
  const path = await script('return "null"')

  await expect(runOsascript(path, [], { timeoutMs: 20_000, subject: 'XML' })).rejects.toThrow('XML')
})

test('제한 시간을 넘으면 대상이 든 시간 초과 이유로 거부해야 한다', { timeout: TIMEOUT }, async () => {
  const path = await script('delay(20); return "{}"')

  await expect(runOsascript(path, [], { timeoutMs: 200, subject: 'XML' })).rejects.toThrow('XML 처리 시간 초과')
})
