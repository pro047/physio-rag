import { expect, test } from 'vitest'
import { findPatientInfo } from '../../src/evidence/patient-info.js'
import type { PatientInfoKind } from '../../src/evidence/patient-info.js'

// Every name, hospital and number below is made up.

const BLOCKED: Record<PatientInfoKind, string[]> = {
  이름: [
    '김철수 님이 허리 통증으로 왔다',
    '박영희씨는 호전됐다',
    '김철수 환자는 굴곡 시 통증',
    '환자 김철수는 호전',
    '홍길동(남, 요통)',
    '이름: 홍길동',
  ],
  나이: ['45세 남성', '45살', '마흔다섯 살 여성', '나이: 45', '1980년생', 'M/45 요통'],
  날짜: ['2026-12-26 내원', '2026.3.5', '2026년 3월에 수술', '12월 26일 재방문', '26.03.05 초진'],
  병원: ['서울가상병원에서 수술', '가상대 병원에서 의뢰', '튼튼정형외과', '한빛한의원에서 침'],
  '연락처·번호': ['010-1234-5678', '800101-1234567', 'a.b@example.com', '차트번호 12345'],
}

const ALLOWED = [
  '40대 남성, 사무직',
  '65세 이상에서는 골절을 먼저 본다',
  '40~50세에서 흔하다',
  '2019년 가이드라인과 다르다',
  '3개월 전부터 요통',
  '3세트 10회',
  '10-10-10회',
  'NRS 7/10, MMT 4/5',
  'L4/5 디스크',
  'SLR 60도 양성',
  '대학병원에서 MRI 촬영',
  '다른 병원에서 수술',
  'A병원에서 의뢰',
  'OO병원',
  '정형외과에서 의뢰',
  '고혈압 환자는 주의',
  '허리 환자',
  '심각한 환자',
  '환자 고관절 굴곡 제한',
  '환자 이야기를 들었다',
  '선생님께 의뢰',
  '이름: ○○○',
  '10.1016/j.x.2020.05.012',
]

const blockedCases = Object.entries(BLOCKED).flatMap(([kind, texts]) => texts.map((text) => [kind, text] as const))

test.each(blockedCases)('AC-31: %s 정보가 든 "%s"를 넣으면 그 종류를 찾아야 한다', (kind, text) => {
  const findings = findPatientInfo(text)

  expect(findings.map((finding) => finding.kind)).toContain(kind)
})

test.each(ALLOWED)('AC-32: 환자 정보가 없는 "%s"를 넣으면 아무것도 찾지 않아야 한다', (text) => {
  expect(findPatientInfo(text)).toEqual([])
})

test('AC-33: 한글 자모가 나뉜 이름과 전각 숫자 나이도 찾아야 한다', () => {
  expect(findPatientInfo('김철수 님'.normalize('NFD'))).toEqual([{ line: 1, kind: '이름', match: '김철수 님' }])
  expect(findPatientInfo('４５세')).toEqual([{ line: 1, kind: '나이', match: '45세' }])
})

test('AC-33: 줄바꿈 종류가 섞이면 찾은 것을 모두 맞는 줄 번호로 위에서부터 돌려줘야 한다', () => {
  const text = '주 호소: 요통\r\n45세\n\n2026-01-02\r010-1234-5678\r\n김철수 님'

  expect(findPatientInfo(text)).toEqual([
    { line: 2, kind: '나이', match: '45세' },
    { line: 4, kind: '날짜', match: '2026-01-02' },
    { line: 5, kind: '연락처·번호', match: '010-1234-5678' },
    { line: 6, kind: '이름', match: '김철수 님' },
  ])
})

test('한 줄에 여러 개가 있으면 규칙 순서가 아니라 줄 안의 위치 순서로 돌려줘야 한다', () => {
  expect(findPatientInfo('2026-01-02 내원, 45세, 김철수 님')).toEqual([
    { line: 1, kind: '날짜', match: '2026-01-02' },
    { line: 1, kind: '나이', match: '45세' },
    { line: 1, kind: '이름', match: '김철수 님' },
  ])
})

test('같은 줄의 같은 내용은 하나로 합치고 다른 줄의 것은 따로 남겨야 한다', () => {
  expect(findPatientInfo('45세였고 지금도 45세\n45세')).toEqual([
    { line: 1, kind: '나이', match: '45세' },
    { line: 2, kind: '나이', match: '45세' },
  ])
})

test('빈 글이면 아무것도 찾지 않아야 한다', () => {
  expect(findPatientInfo('')).toEqual([])
})

test('인터넷 주소 안의 숫자는 날짜로 보지 않고 주소 밖의 날짜는 찾아야 한다', () => {
  expect(findPatientInfo('https://example.com/2020.05.012 참고, 2026-01-02')).toEqual([
    { line: 1, kind: '날짜', match: '2026-01-02' },
  ])
})
