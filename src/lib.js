/* 순수 함수 모음: 양식 생성·금액 변환·자동작성 프롬프트 (단위 테스트 대상) */

/* =========================================================
   금액 / 포맷 유틸 (금액 단위: 만원 정수)
   ========================================================= */
export const comma = (n) => (n || n === 0 ? Number(n).toLocaleString('ko-KR') : '')
export const digits = (v) => String(v ?? '').replace(/[^0-9]/g, '')
export function fmtMoney(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-'
  if (v === 0) return '0'
  const neg = v < 0
  const a = Math.abs(v)
  const eok = Math.floor(a / 10000)
  const man = a % 10000
  let s = ''
  if (eok) s += `${eok}억`
  if (man) s += `${eok ? ' ' : ''}${man.toLocaleString('ko-KR')}만`
  return (neg ? '-' : '') + s
}
export const gapOf = (r) => (r.price && r.jeonse ? r.price - r.jeonse : null)

export function tenancyLabel(r) {
  if (r.tenancy === 'owner') return '주인거주'
  if (r.tenancy === 'vacant') return '공실'
  if (r.expiryYear && r.expiryMonth) return `${r.expiryYear}.${String(r.expiryMonth).padStart(2, '0')} 만기`
  if (r.expiryYear) return `${r.expiryYear}년 만기`
  return '세입자'
}
export const withSuffix = (v, suffix) => {
  const s = String(v || '').trim()
  if (!s) return ''
  return /^\d+$/.test(s) ? `${s}${suffix}` : s
}
export const evaluationText = (r) => [...(r.evalTags || []), r.evalNote?.trim()].filter(Boolean).join(', ')

/* ★ 임장 공유 양식 */
export function toShareFormat(r) {
  const line1 = [r.complex, withSuffix(r.builtYear, '년'), withSuffix(r.households, '세대')].filter(Boolean).join(' ') + '^'
  const line2 = [r.agency, r.phone].filter(Boolean).join(' ')
  const line3 = [
    r.size, r.unit,
    `${r.price ? comma(r.price) : '-'} / ${r.jeonse ? comma(r.jeonse) : '-'}`,
    r.urgency && r.urgency !== '일반' ? r.urgency : '',
    r.tenancy === 'tenant' ? `세입자${tenancyLabel(r) !== '세입자' ? ' ' + tenancyLabel(r) : ''}` : tenancyLabel(r),
  ].filter(Boolean).join(' ')
  const t = (v) => (v || '').trim()
  return [
    line1,
    line2,
    line3,
    '',
    `현장분위기. ${t(r.mood)}`.trimEnd(),
    `집상태. ${t(r.condition)}`.trimEnd(),
    `RR 및 선호타입. ${t(r.rr)}`.trimEnd(),
    `단지 선호도 및 학군. ${t(r.school)}`.trimEnd(),
    `➡️투자생각 ${t(r.insight)}`.trimEnd(),
    '',
    '<부동산 평가>',
    '',
    evaluationText(r),
    '',
    '<얻은 정보>',
    '',
    t(r.info),
  ].join('\n').trimEnd()
}

export const EVAL_TAGS = ['친절함', '시크함', '정보력 좋음', '적극적', '급매 보유', '네고 우호적', '전세 잘 맞춤', '응대 아쉬움']

export const EMPTY_FORM = {
  complex: '', builtYear: '', households: '', agency: '', phone: '',
  size: '', unit: '', price: '', jeonse: '',
  urgency: '일반', tenancy: 'tenant', expiryYear: '', expiryMonth: '',
  evalTags: [], evalNote: '', needsCheck: [],
  mood: '', condition: '', rr: '', school: '', insight: '', info: '',
}

/* v1 매물 → v2 기록 변환 */
export function migrate(old) {
  return old.map((l) => ({
    ...EMPTY_FORM,
    id: l.id, createdAt: l.createdAt,
    complex: l.complex || '', agency: l.agency || '', phone: l.phone || '',
    unit: l.unit || '', price: l.price || 0, jeonse: l.jeonse || 0,
    urgency: l.urgency || '일반',
    tenancy: l.tenancy?.type || 'tenant',
    expiryYear: l.tenancy?.year ? String(l.tenancy.year) : '',
    expiryMonth: l.tenancy?.month ? String(l.tenancy.month) : '',
    info: l.memo || '',
  }))
}
export const AUTO_KEYS = ['complex', 'builtYear', 'households', 'agency', 'phone', 'size', 'unit', 'price', 'jeonse', 'urgency', 'tenancy', 'expiryYear', 'expiryMonth', 'evalTags', 'evalNote', 'mood', 'condition', 'rr', 'school', 'insight', 'info']

const FIELD_LABELS = {
  complex: '단지명', builtYear: '준공연도', households: '세대수', agency: '부동산 상호', phone: '연락처',
  size: '평형', unit: '동/층', price: '매매가', jeonse: '전세가', urgency: '급매 여부', tenancy: '거주 상태',
  expiryYear: '만기 년도', expiryMonth: '만기 월', evalTags: '부동산 평가', evalNote: '한줄 평',
  mood: '현장분위기', condition: '집상태', rr: 'RR/선호타입', school: '선호도/학군', insight: '투자생각', info: '얻은 정보',
}
export const fieldLabel = (k) => FIELD_LABELS[k] || k

/**
 * mode: 'transcript' = 통화 녹음 받아쓰기(두 사람 대화, 오인식 많음)
 *       'summary'    = 통화 직후 내가 말로 정리한 요약(한 사람, 비교적 정확)
 * knownComplexes: 지금까지 기록한 단지 [{name, builtYear, households}] → 단지명 오인식 교정용
 */
export function buildPrompt(text, hints = {}, { mode = 'transcript', knownComplexes = [] } = {}) {
  const hintLines = Object.entries(hints)
    .filter(([k, v]) => AUTO_KEYS.includes(k) && (Array.isArray(v) ? v.length : String(v ?? '').trim()))
    .map(([k, v]) => `- ${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
  const known = knownComplexes.slice(0, 40).map((c) => [c.name, c.builtYear && `${c.builtYear}년`, c.households && `${c.households}세대`].filter(Boolean).join(' '))

  const source = mode === 'summary'
    ? `아래는 통화가 끝난 직후 투자자(나)가 통화 내용을 직접 말로 요약한 것을 음성 인식으로 받아쓴 텍스트야.`
    : `아래는 투자자(나)와 부동산 중개사무소 사장님의 통화 녹음을 음성 인식으로 받아쓴 텍스트야. 화자 구분이 틀리거나 말이 끊겨 있을 수 있어.`

  return `너는 부동산 투자자의 '전화임장(전임)' 기록을 정리하는 비서야.
${source}

[음성 인식 오류 교정 규칙]
- 받아쓰기는 숫자·고유명사를 자주 틀려. 문맥과 부동산 상식으로 바로잡아.
  · 금액: "오억 팔천" "5억8" "오팔" → 58000(만원). "삼억 팔" → 38000. 억 단위 뒤 한 자리 숫자는 보통 천만 단위.
  · 평형: "팔십사" "팔사" "84제곱" "34평" → 84p(전용 84㎡ ≈ 34평), "오십구" "25평" → 59p.
  · 동/층: "천팔백이동" "1802 동" → 1802동, "육 층" → 6층. "고층/중층/저층/탑층/로얄층" 표현은 그대로.
  · 만기: "내년 사월" 같은 상대 표현은 오늘 날짜(${new Date().getFullYear()}년 ${new Date().getMonth() + 1}월) 기준으로 계산.
  · 비슷한 발음의 단어(전세/전체, 매매/매물, 갭/개, 급매/금매, 네고/내고)는 부동산 문맥에 맞게.
- 단지명이 아래 '내가 기록한 단지' 중 하나와 발음이 비슷하면 그 이름으로 맞춰.
- 금액이 앞뒤로 다르게 나오면(호가 → 네고 후 가격) price에는 현재 호가를 넣고, 네고 가능가는 condition에 적어.
- 확신이 없는 값은 가장 그럴듯한 값을 넣되 그 칸 이름을 uncertain 배열에 꼭 넣어. 숫자 칸은 조금이라도 애매하면 uncertain에 넣어.
- 통화에 나오지 않은 내용은 지어내지 말고 "" 또는 0. (insight만 예외: 통화 내용 근거로 초안)
${known.length ? `\n[내가 기록한 단지]\n${known.map((k) => `- ${k}`).join('\n')}\n` : ''}${hintLines.length ? `\n[내가 이미 입력한 값 — 통화와 모순되지 않으면 그대로 사용]\n${hintLines.join('\n')}\n` : ''}
아래 JSON 객체 하나만 답해. 다른 글은 쓰지 마.
{
  "complex": "단지명",
  "builtYear": "준공연도 4자리 문자열 또는 \"\"",
  "households": "총 세대수 숫자 문자열 또는 \"\"",
  "agency": "부동산 상호 또는 \"\"",
  "phone": "부동산 연락처 또는 \"\"",
  "size": "평형/타입 (예: 84p, 59A)",
  "unit": "동/층 (예: 1802동 6층)",
  "price": 매매 호가 만원 단위 정수 또는 0,
  "jeonse": 전세가(또는 현 세입자 보증금) 만원 단위 정수 또는 0,
  "urgency": "일반" | "급매" | "초급매",
  "tenancy": "vacant" | "tenant" | "owner",
  "expiryYear": "세입자 만기 년도 4자리 또는 \"\"",
  "expiryMonth": "만기 월(1~12) 또는 \"\"",
  "evalTags": [사장님 응대에 맞는 태그를 ${EVAL_TAGS.join(', ')} 중 고르거나 짧게 작성, 0~3개],
  "evalNote": "부동산(사장님) 한줄 평",
  "mood": "현장분위기 & 전세상황",
  "condition": "집상태 & 비교물건(다른 급매, 네고 가능가)",
  "rr": "RR(로열동/층) & 선호 타입, 가격 차이",
  "school": "단지 선호도(A > B > C) & 학군·배정 학교",
  "insight": "투자 생각(결론) 2~3문장 초안",
  "info": "기타 얻은 정보",
  "uncertain": ["확신이 없는 칸 이름들, 예: \"price\", \"complex\""]
}
서술형 칸은 핵심만 짧은 문장으로, 금액은 천단위 콤마(예: 1,000)로 쓰고, 한국어로 작성해.

[받아쓴 텍스트]
${text}`
}

/* "5억 2천", "5억2,000", "58,000", 58000 → 만원 정수 */
export function parseKoMoney(v) {
  if (typeof v === 'number') return Math.round(v)
  const t = String(v ?? '').replace(/[\s,원]/g, '')
  if (!t) return 0
  if (!/[억천만]/.test(t)) return parseInt(t.replace(/[^0-9]/g, ''), 10) || 0
  let total = 0
  const eok = t.match(/([\d.]+)억/)
  if (eok) total += Math.round(parseFloat(eok[1]) * 10000)
  const rest = eok ? t.slice(t.indexOf('억') + 1) : t
  const cheon = rest.match(/([\d.]+)천/)
  if (cheon) total += Math.round(parseFloat(cheon[1]) * 1000)
  const man = rest.replace(/[\d.]+천/, '').match(/([\d.]+)만?/)
  if (man) total += parseInt(man[1], 10) || 0
  return total
}

export function normalizeAuto(raw) {
  const o = raw && typeof raw === 'object' ? raw : {}
  const str = (v) => (v === null || v === undefined ? '' : String(v).trim())
  const num = (v) => parseInt(String(v ?? '').replace(/[^0-9]/g, ''), 10) || 0
  return {
    complex: str(o.complex), builtYear: digits(o.builtYear).slice(0, 4), households: digits(o.households),
    agency: str(o.agency), phone: str(o.phone), size: str(o.size), unit: str(o.unit),
    price: parseKoMoney(o.price), jeonse: parseKoMoney(o.jeonse),
    urgency: ['일반', '급매', '초급매'].includes(o.urgency) ? o.urgency : '일반',
    tenancy: ['vacant', 'tenant', 'owner'].includes(o.tenancy) ? o.tenancy : 'tenant',
    expiryYear: digits(o.expiryYear).slice(0, 4), expiryMonth: String(num(o.expiryMonth) || '').slice(0, 2),
    evalTags: Array.isArray(o.evalTags) ? o.evalTags.map(str).filter(Boolean).slice(0, 5) : [],
    evalNote: str(o.evalNote), mood: str(o.mood), condition: str(o.condition), rr: str(o.rr),
    school: str(o.school), insight: str(o.insight), info: str(o.info),
    needsCheck: Array.isArray(o.uncertain) ? [...new Set(o.uncertain.map(str).filter((k) => AUTO_KEYS.includes(k)))] : [],
  }
}

