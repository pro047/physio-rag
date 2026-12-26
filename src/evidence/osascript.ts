import { execFile } from 'node:child_process'

export type ScriptReply = Record<string, unknown>

const MAX_BUFFER = 256 * 1024 * 1024

/** `subject` ('PDF' | 'XML') is used in the messages. Rejects unless the script prints {"ok":true,...}. */
export function runOsascript(
  scriptPath: string,
  args: string[],
  options: { timeoutMs: number; subject: string },
): Promise<ScriptReply> {
  const { timeoutMs, subject } = options
  return new Promise((done, reject) => {
    execFile(
      'osascript',
      ['-l', 'JavaScript', scriptPath, ...args],
      { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        if (error) {
          // stderr carries system log noise on success, so it is only used on failure.
          if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            return reject(new Error(`${subject}에서 나온 글이 너무 큽니다`))
          }
          if (error.killed) return reject(new Error(`${subject} 처리 시간 초과 (${timeoutMs}ms)`))
          const detail = stderr.trim() || (error.signal ? `신호 ${error.signal}` : `종료 코드 ${error.code}`)
          return reject(new Error(`${subject} 처리 프로그램이 실패했습니다: ${detail}`))
        }
        let reply: ScriptReply | null
        try {
          reply = JSON.parse(stdout) as ScriptReply | null
        } catch {
          return reject(new Error(`${subject} 처리 프로그램의 출력을 해석할 수 없습니다`))
        }
        if (reply?.ok !== true) {
          const reason = typeof reply?.reason === 'string' ? reply.reason : `${subject}를 처리하지 못했습니다`
          return reject(new Error(reason))
        }
        done(reply)
      },
    )
  })
}
