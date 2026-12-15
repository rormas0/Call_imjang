import assert from 'node:assert/strict'
import * as L from '../src/lib.js'
let n = 0, fail = 0
const t = (name, fn) => { n++; try { fn() } catch (e) { fail++; console.log('✗', name, '\n  ', e.message.split('\n').slice(0, 6).join('\n   ')) } }

const base = { ...L.EMPTY_FORM, complex: '우미린', builtYear: '2014', households: '1691', agency: '우미린행운공인중개사무소', phone: '010-2037-6476',
  size: '84p', unit: '1802동 6층', price: 58000, jeonse: 38000, urgency: '급매', tenancy: 'tenant', expiryYear: '2027', expiryMonth: '4',
  evalTags: ['친절함'], evalNote: '정보 많음', mood: 'M', condition: 'C', rr: 'R', school: 'S', insight: 'I', info: 'X' }

t('양식 전체 – 사용자 지정 형식 그대로', () => assert.equal(L.toShareFormat(base),
`우미린 2014년 1691세대^
우미린행운공인중개사무소 010-2037-6476
84p 1802동 6층 58,000 / 38,000 급매 세입자 2027.04 만기

현장분위기. M
집상태. C
RR 및 선호타입. R
단지 선호도 및 학군. S
➡️투자생각 I

<부동산 평가>

친절함, 정보 많음

<얻은 정보>

X`))
t('일반 매물 + 공실', () => assert.equal(L.toShareFormat({ ...base, urgency: '일반', tenancy: 'vacant' }).split('\n')[2], '84p 1802동 6층 58,000 / 38,000 공실'))
t('주인거주', () => assert.equal(L.toShareFormat({ ...base, tenancy: 'owner' }).split('\n')[2], '84p 1802동 6층 58,000 / 38,000 급매 주인거주'))
t('세입자 만기 미확인', () => assert.equal(L.toShareFormat({ ...base, expiryYear: '', expiryMonth: '' }).split('\n')[2], '84p 1802동 6층 58,000 / 38,000 급매 세입자'))
t('세입자 년도만', () => assert.match(L.toShareFormat({ ...base, expiryMonth: '' }).split('\n')[2], /세입자 2027년 만기$/))
t('초급매', () => assert.match(L.toShareFormat({ ...base, urgency: '초급매' }).split('\n')[2], / 초급매 세입자/))
t('전세 없음 → -', () => assert.match(L.toShareFormat({ ...base, jeonse: 0 }), /58,000 \/ -/))
t('억 단위 큰 금액 콤마', () => assert.match(L.toShareFormat({ ...base, price: 125000 }), /125,000 \/ 38,000/))
t('연식에 이미 단위가 있으면 중복 없음', () => assert.equal(L.toShareFormat({ ...base, builtYear: '14년식', households: '약 1700세대' }).split('\n')[0], '우미린 14년식 약 1700세대^'))
t('빈 기록도 구조 유지·끝 공백 없음', () => {
  const out = L.toShareFormat({ ...L.EMPTY_FORM, complex: 'A' })
  assert.equal(out.split('\n')[0], 'A^')
  assert.ok(out.includes('현장분위기.\n집상태.\nRR 및 선호타입.\n단지 선호도 및 학군.\n➡️투자생각\n\n<부동산 평가>\n\n\n\n<얻은 정보>'))
  assert.ok(out.split('\n').every((l) => l === l.trimEnd()))
})
t('여러 줄 브리핑 유지', () => assert.ok(L.toShareFormat({ ...base, mood: '1줄\n2줄' }).includes('현장분위기. 1줄\n2줄')))
t('평가 태그만/한줄평만', () => {
  assert.ok(L.toShareFormat({ ...base, evalNote: '' }).includes('<부동산 평가>\n\n친절함\n'))
  assert.ok(L.toShareFormat({ ...base, evalTags: [] }).includes('<부동산 평가>\n\n정보 많음\n'))
})
t('갭', () => { assert.equal(L.gapOf(base), 20000); assert.equal(L.gapOf({ price: 1, jeonse: 0 }), null) })
t('fmtMoney', () => { assert.equal(L.fmtMoney(58000), '5억 8,000만'); assert.equal(L.fmtMoney(30000), '3억'); assert.equal(L.fmtMoney(9500), '9,500만'); assert.equal(L.fmtMoney(-2000), '-2,000만') })

const cases = [['5억 2천', 52000], ['5억2,000', 52000], ['58,000', 58000], [58000, 58000], ['3억', 30000], ['5억 2천500', 52500],
  ['2억 8천만', 28000], ['9500만', 9500], ['1.5억', 15000], ['5억 8천만원', 58000], ['', 0], [null, 0], ['모름', 0], ['12억 5,000', 125000], ['5억 8000만원', 58000]]
for (const [i, o] of cases) t(`parseKoMoney(${JSON.stringify(i)})`, () => assert.equal(L.parseKoMoney(i), o))

t('normalizeAuto – 이상값 방어', () => {
  const r = L.normalizeAuto({ complex: ' 우미린 ', price: '5억 8천', jeonse: 38000.4, urgency: '매우급함', tenancy: 'renter', expiryMonth: '4월', builtYear: '2014년', evalTags: 'x', uncertain: ['price', 'nope', 'price'] })
  assert.equal(r.complex, '우미린'); assert.equal(r.price, 58000); assert.equal(r.jeonse, 38000)
  assert.equal(r.urgency, '일반'); assert.equal(r.tenancy, 'tenant'); assert.equal(r.expiryMonth, '4'); assert.equal(r.builtYear, '2014')
  assert.deepEqual(r.evalTags, []); assert.deepEqual(r.needsCheck, ['price'])
})
t('normalizeAuto – null/배열 입력', () => { assert.equal(L.normalizeAuto(null).complex, ''); assert.equal(L.normalizeAuto([]).price, 0) })
t('normalizeAuto 결과가 양식으로 변환됨', () => assert.ok(L.toShareFormat({ ...L.normalizeAuto({ complex: 'A', price: 1000 }) }).startsWith('A^')))

t('migrate v1 → v2', () => {
  const [r] = L.migrate([{ id: 'a', createdAt: 1, complex: 'X', unit: '1동', price: 5, jeonse: 3, tenancy: { type: 'tenant', year: 2027, month: 5 }, urgency: '급매', agency: 'Ag', phone: 'P', memo: 'm' }])
  assert.equal(r.expiryYear, '2027'); assert.equal(r.expiryMonth, '5'); assert.equal(r.info, 'm'); assert.deepEqual(r.needsCheck, [])
  assert.match(L.toShareFormat(r), /1동 5 \/ 3 급매 세입자 2027.05 만기/)
})
t('migrate – tenancy 없음', () => assert.equal(L.migrate([{ complex: 'X' }])[0].tenancy, 'tenant'))

t('buildPrompt – 모드·힌트·단지목록', () => {
  const p = L.buildPrompt('본문', { complex: '우미린', price: '', evalTags: [], foo: 'bar' }, { mode: 'summary', knownComplexes: [{ name: 'OO자이', builtYear: '2009' }] })
  assert.ok(p.includes('직접 말로 요약')); assert.ok(p.includes('- complex: 우미린')); assert.ok(!p.includes('foo'))
  assert.ok(p.includes('- OO자이 2009년')); assert.ok(p.includes('"uncertain"')); assert.ok(p.endsWith('본문'))
  assert.ok(!p.includes('- price:'))
})
t('buildPrompt – 녹음 모드 기본', () => assert.ok(L.buildPrompt('x').includes('통화 녹음을 음성 인식으로')))

console.log(`\n${n - fail}/${n} 통과`)
process.exit(fail ? 1 : 0)
