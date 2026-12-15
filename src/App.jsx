import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Zap, List, PhoneCall, Plus, Pencil, Trash2, Check, X, Download, ClipboardCopy,
  Building2, Home, PhoneForwarded, Mic, Square, RotateCcw, Flame, Save, ChevronUp,
  ChevronDown, Phone, Calendar, Store, Eye, EyeOff, NotebookPen, Copy, Sparkles, FileAudio, FileText, Loader2, AlertTriangle, Settings, KeyRound, Upload,
} from 'lucide-react'
import {
  comma, digits, fmtMoney, gapOf, tenancyLabel, withSuffix, evaluationText, toShareFormat,
  EVAL_TAGS, EMPTY_FORM, migrate, AUTO_KEYS, buildPrompt, normalizeAuto, fieldLabel,
} from './lib.js'

/* =========================================================
   저장소
   ========================================================= */
const KEYS = {
  records: 'jeonim.records.v2',
  oldListings: 'jeonim.listings.v1',
  script: 'jeonim.script.v1',
  draft: 'jeonim.draft.v2',
  cont: 'jeonim.continuous.v1',
  apiKey: 'jeonim.apikey.v1',
}
function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch { return fallback }
}
function persist(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 저장 불가 환경 무시 */ }
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

/* =========================================================
   플랫폼 기능: Claude 아티팩트 안에서는 downloads / dictation,
   일반 브라우저(Vite 배포)에서는 표준 API로 폴백
   ========================================================= */
const cap = { downloads: null, dictation: null, sample: null }
const inArtifact = () => typeof window !== 'undefined' && !!window.claude?.use
const capReady = (async () => {
  try {
    if (inArtifact()) {
      const [dl, dc, sm] = await Promise.all([
        window.claude.use('downloads').catch(() => null),
        window.claude.use('dictation').catch(() => null),
        window.claude.use('sample').catch(() => null),
      ])
      cap.downloads = dl
      cap.dictation = dc
      cap.sample = sm
    }
  } catch { /* ignore */ }
})()

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    ta.remove()
    return ok
  }
}

/* =========================================================
   Claude 호출: Claude 앱 안에서는 내장 기능(sample),
   웹사이트에서는 사용자가 넣은 Anthropic API 키로 직접 호출
   ========================================================= */
const CLAUDE_MODEL = 'claude-sonnet-5-5'
const getApiKey = () => { const k = load(KEYS.apiKey, ''); return typeof k === 'string' ? k.trim() : '' }
const canAutoFill = () => !!cap.sample || !!getApiKey()

function extractJson(text) {
  const t = String(text || '').trim()
  try { return JSON.parse(t) } catch { /* 계속 */ }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) { try { return JSON.parse(fence[1]) } catch { /* 계속 */ } }
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)) } catch { /* 계속 */ } }
  throw { code: 'invalid_json' }
}

async function claudeJson(prompt, signal) {
  if (cap.sample) return cap.sample.json(prompt, { signal })
  const key = getApiKey()
  if (!key) throw { code: 'no_key' }
  let res
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] }),
    })
  } catch (e) {
    if (e?.name === 'AbortError') throw { code: 'cancelled' }
    throw { code: 'network' }
  }
  if (!res.ok) {
    const code = res.status === 401 || res.status === 403 ? 'bad_key' : res.status === 429 ? 'rate_limited' : res.status === 400 ? 'bad_request' : 'upstream_error'
    let message = ''
    try { message = (await res.json())?.error?.message || '' } catch { /* ignore */ }
    throw { code, message }
  }
  const data = await res.json()
  const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('')
  return extractJson(text)
}

/* =========================================================
   기본 데이터
   ========================================================= */
const DEFAULT_SCRIPT = [
  '사장님, [단지명] [평형] 매물 보고 연락드렸는데요, 지금 거래 가능한가요?',
  '실제 거래 가능한 최저 호가(급매가)가 얼마까지 될까요?',
  '현재 집주인 거주인가요, 세입자가 있나요? (세입자 만기일 및 전세보증금 확인)',
  '집 상태(수리 여부, 로열동/로열층, 향, 확장 여부)는 어떤가요?',
  '매도자분은 왜 파시는 건가요? (매도 사유 및 잔금 일정 조율 가능성)',
  '요즘 단지 분위기는 어때요? 거래는 잘 되나요, 전세 찾는 분은 많나요?',
  '이 단지에서 선호하는 동·라인이나 타입은 어디예요? 가격 차이는요?',
  '주변 단지들 중에 어디를 제일 선호하나요? 학교 배정은 어떻게 되나요?',
].map((text) => ({ id: uid(), text, checked: false }))

const now = Date.now()
const SAMPLE = [
  {
    id: uid(), createdAt: now - 1000 * 60 * 35,
    complex: '우미린', builtYear: '2014', households: '1691',
    agency: '우미린행운공인중개사무소', phone: '010-2037-6476',
    size: '84p', unit: '1802동 6층', price: 58000, jeonse: 38000,
    urgency: '급매', tenancy: 'tenant', expiryYear: '2027', expiryMonth: '4',
    evalTags: ['친절함', '정보력 좋음'], evalNote: '단지 시세 흐름 자세히 설명해 주심',
    mood: '최근 두 달 매매 4건 거래. 인근 입주물량 끝나서 전세 대기 수요 3팀 있음',
    condition: '기본 상태, 욕실만 수리. 같은 평형 급매 1개 더 있는데 59,000에서 1,000 네고 가능',
    rr: '1801~1803동 공원뷰 선호, 5층 이하는 2,000 정도 저렴',
    school: '우미린 > OO자이 > △△푸르지오 순. OO초 배정이라 초등 학부모 선호',
    insight: '갭 2억이면 단지 평균보다 낮음. 4월 만기 맞춰 잔금 조율되면 매수 검토, 네고 1,000 시도',
    info: '단지 내 상가 리모델링 예정. 관리비 평당 낮은 편',
  },
  {
    id: uid(), createdAt: now - 1000 * 60 * 60 * 27,
    complex: 'OO자이', builtYear: '2009', households: '842',
    agency: '자이으뜸부동산', phone: '031-555-7777',
    size: '59p', unit: '105동 12층', price: 49500, jeonse: 33000,
    urgency: '일반', tenancy: 'owner', expiryYear: '', expiryMonth: '',
    evalTags: ['시크함'], evalNote: '',
    mood: '거래 뜸함. 전세는 바로 빠지는 편',
    condition: '올수리 2021년. 비교물건 없음',
    rr: '남향 판상형 선호, 타워형은 1,500 저렴',
    school: '△△중 배정 이슈로 중학생 가정 이탈',
    insight: '전세가율 높지만 매매 회전 느림. 보류',
    info: '',
  },
]

const BRIEF_FIELDS = [
  { key: 'mood', label: '현장분위기 & 전세상황', placeholder: '거래 잘됨/안됨, 입주물량 영향, 전세 대기 수요 등' },
  { key: 'condition', label: '집상태 & 비교물건', placeholder: '수리 여부, 공실 시점, 다른 급매 물건 및 네고 가능가' },
  { key: 'rr', label: 'RR(로열동/층) & 선호 타입', placeholder: '로열동/뷰, 비선호 타입 및 가격 차이' },
  { key: 'school', label: '단지 선호도 & 학군', placeholder: '주변 단지 서열 A > B > C, 배정 학교 이슈 등' },
  { key: 'insight', label: '➡️ 투자 생각 (결론)', placeholder: '매수·매도 전략, 주의할 점', accent: true },
  { key: 'info', label: '<얻은 정보> 추가 메모', placeholder: '기타 특이사항' },
]

function initialRecords() {
  const v2 = load(KEYS.records, null)
  if (v2) return v2
  const v1 = load(KEYS.oldListings, null)
  if (Array.isArray(v1) && v1.length) return migrate(v1)
  return SAMPLE
}

/* =========================================================
   음성 입력 (필드별 마이크)
   ========================================================= */
// dictation은 페이지에 하나뿐이라 핸들러를 한 번만 등록하고, 지금 듣고 있는 화면으로 전달
const voiceBus = { listener: null, registered: false }
function ensureVoiceBus() {
  const d = cap.dictation
  if (!d || voiceBus.registered) return
  voiceBus.registered = true
  d.onFinal?.(({ text }) => { if (text) voiceBus.listener?.final(text) })
  d.onState?.(({ state }) => { if (state !== 'listening') { const l = voiceBus.listener; voiceBus.listener = null; l?.stopped() } })
}

function useVoice(onText) {
  const [target, setTarget] = useState(null)
  const [dictationReady, setDictationReady] = useState(false)
  const recRef = useRef(null)
  const cbRef = useRef(onText)
  useEffect(() => { cbRef.current = onText })
  const SpeechRec = typeof window !== 'undefined' && !inArtifact() && (window.SpeechRecognition || window.webkitSpeechRecognition)

  useEffect(() => {
    let alive = true
    capReady.then(() => { if (alive && cap.dictation) { ensureVoiceBus(); setDictationReady(true) } })
    return () => {
      alive = false
      // 화면이 닫히면 이 화면의 받아쓰기는 정리
      if (voiceBus.listener?.owner === cbRef) { voiceBus.listener = null; cap.dictation?.stop().catch(() => {}) }
      recRef.current?.stop()
    }
  }, [])

  const available = dictationReady || !!SpeechRec

  const stop = () => {
    if (dictationReady) cap.dictation.stop().catch(() => {})
    else recRef.current?.stop()
  }

  const fieldRef = useRef(null)
  const toggle = (field) => {
    if (target === field) { stop(); return }
    // 이미 듣는 중이면 끊지 않고 받아쓸 칸만 바꿈 (끊고 다시 켜면 상태 이벤트가 꼬임)
    if (target) { fieldRef.current = field; setTarget(field); return }
    fieldRef.current = field
    setTarget(field)
    if (dictationReady) {
      voiceBus.listener = {
        owner: cbRef,
        final: (t) => fieldRef.current && cbRef.current(fieldRef.current, t),
        stopped: () => { fieldRef.current = null; setTarget(null) },
      }
      cap.dictation.start().catch(() => { voiceBus.listener = null; fieldRef.current = null; setTarget(null) })
      return
    }
    if (!SpeechRec) { fieldRef.current = null; setTarget(null); return }
    const rec = new SpeechRec()
    rec.lang = 'ko-KR'
    rec.interimResults = false
    rec.continuous = true
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal && fieldRef.current) cbRef.current(fieldRef.current, e.results[i][0].transcript)
      }
    }
    rec.onend = () => { fieldRef.current = null; setTarget(null) }
    rec.onerror = rec.onend
    recRef.current = rec
    try { rec.start() } catch { fieldRef.current = null; setTarget(null) }
  }
  return { available, target, toggle }
}

/* =========================================================
   공통 UI
   ========================================================= */
const inputCls = 'h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base text-slate-900 outline-none placeholder:text-slate-300 focus:border-blue-700 focus:ring-2 focus:ring-blue-100'

function Toast({ toast }) {
  if (!toast) return null
  return (
    <div className="fixed left-1/2 top-3 z-[70] max-w-[90vw] -translate-x-1/2 rounded-full bg-slate-900/90 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
      {toast}
    </div>
  )
}

function Segmented({ options, value, onChange, colors = {} }) {
  return (
    <div className="grid gap-1.5 rounded-2xl bg-slate-100 p-1.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => {
        const active = value === o.value
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={`flex h-11 items-center justify-center gap-1 rounded-xl text-[15px] font-semibold transition ${
              active ? colors[o.value] || 'bg-blue-900 text-white shadow' : 'text-slate-500 active:bg-slate-200'
            }`}
          >
            {o.icon}{o.label}
          </button>
        )
      })}
    </div>
  )
}

function Label({ children, hint }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between">
      <span className="text-[13px] font-semibold text-slate-600">{children}</span>
      {hint && <span className="text-xs text-slate-400">{hint}</span>}
    </div>
  )
}

function AutoTextarea({ value, onChange, placeholder, className = '' }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.max(76, el.scrollHeight) + 'px'
  }, [value])
  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={2}
      className={`w-full resize-none rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-base leading-relaxed text-slate-900 outline-none placeholder:text-slate-300 focus:border-blue-700 focus:ring-2 focus:ring-blue-100 ${className}`}
    />
  )
}

function MicButton({ active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold ${active ? 'animate-pulse bg-red-500 text-white' : 'bg-slate-100 text-slate-500 active:bg-slate-200'}`}
      aria-label={active ? '음성 입력 중지' : '음성 입력'}
    >
      {active ? <><Square size={12} fill="currentColor" />중지</> : <><Mic size={14} />말하기</>}
    </button>
  )
}

function UrgencyBadge({ urgency }) {
  if (urgency === '초급매') return <span className="inline-flex items-center gap-0.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white"><Flame size={12} />초급매</span>
  if (urgency === '급매') return <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white"><Zap size={12} />급매</span>
  return null
}

/* =========================================================
   전임 스크립트 탭
   ========================================================= */
function ScriptTab({ script, setScript, onDone }) {
  const [editing, setEditing] = useState(false)
  const [newText, setNewText] = useState('')
  const done = script.filter((q) => q.checked).length

  const update = (id, patch) => setScript(script.map((q) => (q.id === id ? { ...q, ...patch } : q)))
  const move = (i, d) => {
    const j = i + d
    if (j < 0 || j >= script.length) return
    const next = [...script];
    [next[i], next[j]] = [next[j], next[i]]
    setScript(next)
  }
  const add = () => {
    if (!newText.trim()) return
    setScript([...script, { id: uid(), text: newText.trim(), checked: false }])
    setNewText('')
  }

  return (
    <div className="space-y-4 pb-32">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-slate-900">전임 스크립트</h2>
          <p className="text-sm text-slate-500">통화하면서 하나씩 체크 · {done}/{script.length}</p>
        </div>
        <div className="flex gap-2">
          {!editing && (
            <button onClick={() => setScript(script.map((q) => ({ ...q, checked: false })))} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-slate-600 shadow-sm active:bg-slate-100" aria-label="체크 초기화">
              <RotateCcw size={20} />
            </button>
          )}
          <button onClick={() => setEditing(!editing)} className={`flex h-11 items-center gap-1 rounded-xl px-3.5 text-sm font-semibold shadow-sm ${editing ? 'bg-blue-900 text-white' : 'bg-white text-slate-700'}`}>
            {editing ? <><Check size={18} />완료</> : <><Pencil size={16} />편집</>}
          </button>
        </div>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-blue-800 transition-all" style={{ width: `${script.length ? (done / script.length) * 100 : 0}%` }} />
      </div>

      <ul className="space-y-2.5">
        {script.map((q, i) => (
          <li key={q.id}>
            {editing ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                <textarea value={q.text} onChange={(e) => update(q.id, { text: e.target.value })} rows={2} className="w-full resize-none rounded-lg border border-slate-200 p-2.5 text-base outline-none focus:border-blue-700" />
                <div className="mt-2 flex justify-end gap-1.5">
                  <button onClick={() => move(i, -1)} className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-600" aria-label="위로"><ChevronUp size={18} /></button>
                  <button onClick={() => move(i, 1)} className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-600" aria-label="아래로"><ChevronDown size={18} /></button>
                  <button onClick={() => setScript(script.filter((x) => x.id !== q.id))} className="flex h-10 items-center gap-1 rounded-lg bg-red-50 px-3 text-sm font-semibold text-red-600"><Trash2 size={16} />삭제</button>
                </div>
              </div>
            ) : (
              <button onClick={() => update(q.id, { checked: !q.checked })} className={`flex w-full items-start gap-3 rounded-2xl border p-4 text-left shadow-sm transition ${q.checked ? 'border-blue-200 bg-blue-50' : 'border-slate-200 bg-white active:bg-slate-50'}`}>
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 ${q.checked ? 'border-blue-800 bg-blue-800 text-white' : 'border-slate-300 bg-white'}`}>
                  {q.checked && <Check size={18} strokeWidth={3} />}
                </span>
                <span className="flex-1">
                  <span className="mb-0.5 block text-xs font-bold text-blue-800">Q{i + 1}</span>
                  <span className={`block text-base leading-snug ${q.checked ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{q.text}</span>
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>

      {editing && (
        <div className="flex gap-2">
          <input value={newText} onChange={(e) => setNewText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="새 질문 추가" className={inputCls} />
          <button onClick={add} className="flex h-12 w-14 shrink-0 items-center justify-center rounded-xl bg-blue-900 text-white" aria-label="질문 추가"><Plus size={22} /></button>
        </div>
      )}

      {!editing && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[84px] z-30 mx-auto flex max-w-md justify-center px-4 pb-safe">
          <button onClick={onDone} className="pointer-events-auto flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-blue-900 text-[17px] font-bold text-white shadow-xl shadow-blue-900/30 active:scale-[0.98]">
            <PhoneForwarded size={22} />통화 종료 → 바로 기록하기
          </button>
        </div>
      )}
    </div>
  )
}

/* =========================================================
   통화 녹음 → 자동 작성 (Claude가 받아쓰기 텍스트를 양식으로 정리)
   ========================================================= */
function Sheet({ children, onClose, title }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">{title}</h3>
          <button onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500" aria-label="닫기"><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

function AutoFillSheet({ hints, knownComplexes, onClose, onDone }) {
  const [mode, setMode] = useState('summary') // summary: 말로 요약 | transcript: 녹음 받아쓰기
  const [text, setText] = useState('')
  const [status, setStatus] = useState('idle')
  const [msg, setMsg] = useState('')
  const [audioName, setAudioName] = useState('')
  const ctlRef = useRef(null)
  const fileRef = useRef(null)
  const voice = useVoice((_, t) => setText((cur) => (cur ? cur.trimEnd() + ' ' : '') + t.trim()))
  const listening = voice.target === 'summary'

  const onFile = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const isAudio = f.type.startsWith('audio/') || /\.(m4a|mp3|wav|amr|3gp|aac|ogg|webm|caf)$/i.test(f.name)
    if (isAudio) { setAudioName(f.name); return }
    setAudioName('')
    try {
      setText((await f.text()).slice(0, 60000))
      setMsg('')
    } catch { setMsg('파일을 읽지 못했어요. 내용을 복사해 붙여넣어 주세요.') }
  }

  const run = async () => {
    const body = text.trim()
    if (body.length < 10) { setMsg(mode === 'summary' ? '요약을 조금 더 말하거나 적어 주세요.' : '통화 텍스트를 붙여넣어 주세요.'); return }
    if (!canAutoFill()) { setMsg('자동 작성을 쓰려면 오른쪽 위 ⚙️ 설정에서 Anthropic API 키를 넣어 주세요.'); return }
    if (listening) voice.toggle('summary')
    const ctl = new AbortController()
    ctlRef.current = ctl
    setStatus('running')
    setMsg('')
    try {
      const raw = await claudeJson(buildPrompt(body.slice(0, 60000), hints, { mode, knownComplexes }), ctl.signal)
      const fields = normalizeAuto(raw)
      if (!fields.complex) {
        fields.complex = hints.complex || '단지명 확인 필요'
        if (!hints.complex) fields.needsCheck = [...new Set([...fields.needsCheck, 'complex'])]
      }
      onDone(fields)
    } catch (e) {
      const code = e?.code
      setStatus('idle')
      if (code === 'cancelled') return
      setMsg({
        not_granted: 'Claude 사용이 허용되지 않았어요.',
        sampling_disabled: '이 계정에서는 Claude 자동 정리를 쓸 수 없어요.',
        rate_limited: '요청이 많아요. 잠시 후 다시 눌러 주세요.',
        invalid_json: '정리 결과를 읽지 못했어요. 한 번 더 눌러 주세요.',
        prompt_too_large: '텍스트가 너무 길어요. 핵심 부분만 넣어 주세요.',
        session_expired: '다시 로그인이 필요해요.',
        refused: '이 내용은 정리할 수 없었어요. 내용을 확인해 주세요.',
        no_key: '설정에서 Anthropic API 키를 먼저 넣어 주세요.',
        bad_key: 'API 키가 올바르지 않거나 권한이 없어요. 설정에서 확인해 주세요.',
        network: '인터넷 연결을 확인해 주세요.',
        bad_request: '요청이 거절됐어요. 텍스트를 줄여서 다시 시도해 주세요.',
      }[code] || '정리하지 못했어요. 다시 시도해 주세요.')
    }
  }

  const tabs = [
    { value: 'summary', label: '말로 요약 (추천)' },
    { value: 'transcript', label: '녹음 텍스트' },
  ]

  return (
    <Sheet title="자동 작성" onClose={() => { ctlRef.current?.abort(); if (listening) voice.toggle('summary'); onClose() }}>
      {status === 'running' ? (
        <div className="py-10 text-center">
          <Loader2 className="mx-auto mb-3 animate-spin text-blue-900" size={40} />
          <p className="font-semibold text-slate-800">Claude가 양식으로 정리 중…</p>
          <p className="mt-1 text-sm text-slate-500">오인식 교정 포함 · 보통 20초~1분</p>
          <button onClick={() => ctlRef.current?.abort()} className="mt-5 h-11 rounded-xl bg-slate-100 px-5 text-sm font-semibold text-slate-600">중지</button>
        </div>
      ) : (
        <div className="space-y-3">
          <Segmented value={mode} onChange={(m) => { setMode(m); setMsg('') }} options={tabs} />

          {mode === 'summary' ? (
            <>
              <div className="rounded-2xl bg-blue-50 p-3.5 text-sm leading-relaxed text-slate-700">
                통화 끊자마자 <b>내 목소리로 30초~1분</b> 정리하세요. 조용한 곳에서 한 사람이 또박또박 말하니 녹음 받아쓰기보다 훨씬 정확해요.
                <div className="mt-1.5 text-[13px] text-slate-500">예) “우미린 84 1802동 6층, 매매 5억 8천 전세 3억 8천, 급매, 세입자 27년 4월 만기. 사장님 친절, 전세 대기 3팀…”</div>
              </div>
              {voice.available ? (
                <button type="button" onClick={() => voice.toggle('summary')} className={`flex h-16 w-full items-center justify-center gap-2 rounded-2xl text-[17px] font-bold ${listening ? 'animate-pulse bg-red-500 text-white' : 'bg-slate-800 text-white'}`}>
                  {listening ? <><Square size={18} fill="currentColor" />말하기 끝</> : <><Mic size={22} />눌러서 말하기</>}
                </button>
              ) : (
                <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-500">이 화면에서는 앱 마이크를 쓸 수 없어요. 휴대폰 키보드의 🎤 음성 입력으로 아래 칸에 말해 주세요.</p>
              )}
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-600">
                통화 녹음을 텍스트로 변환한 결과를 붙여넣으세요. <b>클로바노트</b>(한국어·화자 구분에 강함), 갤럭시 통화녹음 ‘텍스트 변환’, 아이폰 통화 녹음 기록을 쓸 수 있어요. 숫자·단지명 오인식은 Claude가 문맥으로 교정하고, 애매한 칸은 ‘확인 필요’로 표시해요.
              </div>
              <button type="button" onClick={() => fileRef.current?.click()} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 text-sm font-semibold text-slate-600 active:bg-slate-50">
                <FileText size={18} />텍스트 파일 선택 (.txt)
              </button>
              <input ref={fileRef} type="file" accept=".txt,text/plain,audio/*,.m4a,.amr,.3gp" className="hidden" onChange={onFile} />
              {audioName && (
                <div className="flex gap-2 rounded-2xl bg-amber-50 p-3.5 text-sm leading-relaxed text-amber-900">
                  <FileAudio size={18} className="mt-0.5 shrink-0" />
                  <div><b>{audioName}</b><br />녹음 파일은 이 앱에서 바로 받아쓸 수 없어요. 클로바노트 등에서 텍스트로 바꾼 뒤 붙여넣어 주세요.</div>
                </div>
              )}
            </>
          )}

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={mode === 'summary' ? 5 : 8}
            placeholder={mode === 'summary' ? '말한 내용이 여기에 적혀요 (직접 입력·수정 가능)' : '통화 텍스트 붙여넣기'}
            className="w-full resize-none rounded-2xl border border-slate-200 p-3.5 text-base leading-relaxed outline-none placeholder:text-slate-300 focus:border-blue-700 focus:ring-2 focus:ring-blue-100"
          />
          {text && <p className="-mt-1 text-right text-xs text-slate-400">{text.length.toLocaleString()}자</p>}
          {msg && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</p>}

          <button onClick={run} disabled={!text.trim()} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-blue-900 text-[17px] font-bold text-white shadow-lg disabled:bg-slate-300 disabled:shadow-none">
            <Sparkles size={20} />자동 작성
          </button>
          <p className="text-center text-xs text-slate-400">{cap.sample ? '내 Claude 사용량으로 정리돼요 · 처음 한 번 허용 확인이 떠요' : getApiKey() ? '내 Anthropic API 키로 정리돼요 (사용량만큼 과금)' : '⚙️ 설정에서 API 키를 넣으면 쓸 수 있어요'}</p>
        </div>
      )}
    </Sheet>
  )
}

function AutoResultSheet({ record, onClose, onEdit, notify }) {
  const text = toShareFormat(record)
  const copy = async () => {
    const ok = await copyToClipboard(text)
    notify(ok ? '📋 임장 양식 복사 완료' : '복사 실패 · 아래 내용을 길게 눌러 복사하세요')
  }
  return (
    <Sheet title="자동 작성 완료 · 저장됨" onClose={onClose}>
      <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-slate-50 p-3.5 font-sans text-[13px] leading-relaxed text-slate-700">{text}</pre>
      {record.needsCheck?.length > 0 ? (
        <div className="mt-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
          <div className="mb-1.5 flex items-center gap-1 font-bold"><AlertTriangle size={16} />확인 필요 {record.needsCheck.length}곳</div>
          <div className="flex flex-wrap gap-1.5">
            {record.needsCheck.map((k) => <span key={k} className="rounded-full bg-amber-200/70 px-2.5 py-0.5 text-xs font-semibold">{fieldLabel(k)}</span>)}
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-400">숫자와 단지명은 한 번 확인해 주세요.</p>
      )}
      <div className="mt-3 space-y-2">
        <button onClick={copy} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-blue-900 text-[17px] font-bold text-white shadow-lg"><ClipboardCopy size={20} />임장 양식 복사</button>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={onEdit} className={`flex h-12 items-center justify-center gap-1.5 rounded-2xl font-semibold ${record.needsCheck?.length ? 'bg-amber-400 text-slate-900' : 'bg-slate-100 text-slate-700'}`}><Pencil size={17} />{record.needsCheck?.length ? '확인·수정' : '수정하기'}</button>
          <button onClick={onClose} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-slate-100 font-semibold text-slate-700"><List size={17} />리스트로</button>
        </div>
      </div>
    </Sheet>
  )
}

function SettingsSheet({ onClose, records, setRecords, notify }) {
  const [key, setKey] = useState(getApiKey())
  const [show, setShow] = useState(false)
  const fileRef = useRef(null)
  const inClaude = !!cap.sample

  const saveKey = () => {
    persist(KEYS.apiKey, key.trim())
    notify(key.trim() ? 'API 키 저장됨' : 'API 키 삭제됨')
    onClose()
  }

  const backup = async () => {
    const d = new Date()
    const filename = `전임노트_백업_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`
    const data = JSON.stringify({ app: 'jeonim', version: 2, exportedAt: d.toISOString(), records }, null, 2)
    if (inArtifact()) {
      await capReady
      if (!cap.downloads) { notify('이 화면에서는 파일 저장이 안 돼요'); return }
      try { await cap.downloads.save({ filename, data }); notify('백업 파일 저장') } catch (e) { if (e?.code !== 'declined') notify('저장하지 못했어요') }
      return
    }
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url; a.download = filename
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify(`기록 ${records.length}건 백업`)
  }

  const restore = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const parsed = JSON.parse(await f.text())
      const list = Array.isArray(parsed) ? parsed : parsed?.records
      if (!Array.isArray(list)) throw new Error('형식 오류')
      const clean = list.filter((r) => r && typeof r === 'object' && r.complex).map((r) => ({ ...EMPTY_FORM, ...r, id: r.id || uid(), createdAt: Number(r.createdAt) || Date.now() }))
      // 같은 id는 덮어쓰고 나머지는 합치기
      setRecords((rs) => {
        const map = new Map(rs.map((r) => [r.id, r]))
        clean.forEach((r) => map.set(r.id, r))
        return [...map.values()]
      })
      notify(`${clean.length}건 불러옴`)
      onClose()
    } catch { notify('백업 파일을 읽지 못했어요') }
  }

  return (
    <Sheet title="설정" onClose={onClose}>
      <div className="space-y-5">
        <section>
          <div className="mb-2 flex items-center gap-1.5 font-bold text-slate-800"><KeyRound size={18} />자동 작성 (Claude API 키)</div>
          {inClaude ? (
            <p className="rounded-2xl bg-emerald-50 p-3.5 text-sm text-emerald-800">Claude 앱 안에서 열려 있어서 키 없이 자동 작성을 쓸 수 있어요.</p>
          ) : (
            <>
              <p className="mb-2 text-sm leading-relaxed text-slate-500">
                웹사이트에서 자동 작성을 쓰려면 Anthropic API 키가 필요해요. console.anthropic.com에서 발급하고, 쓴 만큼 과금돼요. 키는 이 휴대폰 브라우저에만 저장되고 Anthropic 외 다른 곳으로 보내지 않아요.
              </p>
              <div className="flex gap-2">
                <input type={show ? 'text' : 'password'} value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-..." autoComplete="off" className={inputCls} />
                <button type="button" onClick={() => setShow(!show)} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600" aria-label="키 보기">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </div>
              <button onClick={saveKey} className="mt-2 h-12 w-full rounded-xl bg-blue-900 font-bold text-white">{key.trim() ? '키 저장' : '키 삭제'}</button>
            </>
          )}
        </section>

        <section>
          <div className="mb-2 font-bold text-slate-800">데이터 백업 · 복원</div>
          <p className="mb-2 text-sm leading-relaxed text-slate-500">기록은 이 브라우저에만 저장돼요. 브라우저 데이터를 지우거나 휴대폰을 바꾸기 전에 백업해 두세요.</p>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={backup} className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-slate-100 font-semibold text-slate-700"><Download size={17} />백업 ({records.length})</button>
            <button onClick={() => fileRef.current?.click()} className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-slate-100 font-semibold text-slate-700"><Upload size={17} />복원</button>
          </div>
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={restore} />
        </section>
      </div>
    </Sheet>
  )
}

/* =========================================================
   빠른 입력 탭
   ========================================================= */
function QuickInputTab({ form, setForm, complexes, editingId, onSave, onCancelEdit, onReset, continuous, setContinuous, onAuto, autoAvailable }) {
  const set = useCallback((k) => (v) => setForm((f) => ({ ...f, [k]: v, needsCheck: (f.needsCheck || []).filter((x) => x !== k) })), [setForm])
  // 자동 작성에서 '확인 필요'로 표시된 칸 강조
  const ck = (k) => ((form.needsCheck || []).includes(k) ? ' !border-amber-400 !bg-amber-50 ring-2 ring-amber-200' : '')
  const needsLabel = (k) => ((form.needsCheck || []).includes(k) ? '확인 필요' : undefined)
  const [briefOpen, setBriefOpen] = useState(true)
  const [customTag, setCustomTag] = useState('')

  const appendText = useCallback((field, text) => {
    setForm((f) => ({ ...f, [field]: (f[field] ? f[field].trimEnd() + ' ' : '') + text.trim(), needsCheck: (f.needsCheck || []).filter((x) => x !== field) }))
  }, [setForm])
  const voice = useVoice(appendText)

  const price = parseInt(form.price || 0, 10) || 0
  const jeonse = parseInt(form.jeonse || 0, 10) || 0
  const gap = price && jeonse ? price - jeonse : null
  const thisYear = new Date().getFullYear()
  const years = Array.from({ length: 5 }, (_, i) => thisYear + i)
  const suggestions = complexes.filter((c) => c.name !== form.complex && (!form.complex || c.name.includes(form.complex))).slice(0, 8)
  const filledBrief = BRIEF_FIELDS.filter((f) => form[f.key]?.trim()).length
  const allTags = [...EVAL_TAGS, ...form.evalTags.filter((t) => !EVAL_TAGS.includes(t))]
  const canSave = form.complex.trim()

  const pickComplex = (c) => setForm((f) => ({
    ...f,
    complex: c.name,
    builtYear: f.builtYear || c.builtYear || '',
    households: f.households || c.households || '',
  }))
  const toggleTag = (t) => setForm((f) => ({
    ...f, evalTags: f.evalTags.includes(t) ? f.evalTags.filter((x) => x !== t) : [...f.evalTags, t], needsCheck: (f.needsCheck || []).filter((x) => x !== 'evalTags'),
  }))
  const addCustomTag = () => {
    const t = customTag.trim()
    if (!t) return
    if (!form.evalTags.includes(t)) setForm((f) => ({ ...f, evalTags: [...f.evalTags, t] }))
    setCustomTag('')
  }

  return (
    <div className="space-y-4 pb-32">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{editingId ? '기록 수정' : '빠른 입력'}</h2>
          <p className="text-sm text-slate-500">{editingId ? ((form.needsCheck || []).length ? `노란 칸 ${form.needsCheck.length}곳을 확인해 주세요` : '수정 후 저장을 눌러주세요') : '입력 중인 내용은 자동으로 임시저장돼요'}</p>
        </div>
        {editingId ? (
          <button onClick={onCancelEdit} className="flex h-10 items-center gap-1 rounded-xl bg-white px-3 text-sm font-semibold text-slate-600 shadow-sm"><X size={16} />취소</button>
        ) : (
          <button onClick={onReset} className="flex h-10 items-center gap-1 rounded-xl bg-white px-3 text-sm font-semibold text-slate-500 shadow-sm"><RotateCcw size={15} />비우기</button>
        )}
      </div>

      {!editingId && autoAvailable && (
        <button type="button" onClick={onAuto} className="flex w-full items-center gap-3 rounded-3xl bg-gradient-to-r from-blue-900 to-slate-800 p-4 text-left text-white shadow-lg active:scale-[0.99]">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15"><Sparkles size={24} /></span>
          <span className="flex-1">
            <span className="block text-[16px] font-bold">말로 요약 · 녹음으로 자동 작성</span>
            <span className="block text-sm text-blue-100">통화 직후 30초 말하면 양식이 완성돼요</span>
          </span>
          <ChevronDown size={20} className="-rotate-90 text-blue-200" />
        </button>
      )}

      {/* ---------- 섹션 A ---------- */}
      <div className="flex items-center gap-2 px-1 pt-1">
        <span className="rounded-md bg-blue-900 px-2 py-0.5 text-xs font-bold text-white">A</span>
        <span className="text-[15px] font-bold text-slate-800">매물 & 부동산 기본 정보</span>
      </div>

      <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
        <div>
          <Label hint={needsLabel('complex')}>단지명 *</Label>
          <input value={form.complex} onChange={(e) => set('complex')(e.target.value)} placeholder="예: 우미린" className={inputCls + ck('complex')} />
          {suggestions.length > 0 && (
            <div className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {suggestions.map((c) => (
                <button key={c.name} type="button" onClick={() => pickComplex(c)} className="h-9 shrink-0 rounded-full border border-blue-200 bg-blue-50 px-3.5 text-sm font-semibold text-blue-900 active:bg-blue-100">{c.name}</button>
              ))}
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label hint={needsLabel('builtYear')}>준공연도</Label>
            <input inputMode="numeric" value={form.builtYear} onChange={(e) => set('builtYear')(digits(e.target.value).slice(0, 4))} placeholder="2014" className={inputCls + ck('builtYear')} />
          </div>
          <div>
            <Label hint={needsLabel('households')}>세대수</Label>
            <input inputMode="numeric" value={form.households} onChange={(e) => set('households')(digits(e.target.value).slice(0, 5))} placeholder="1691" className={inputCls + ck('households')} />
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label hint={needsLabel('size')}>평형/타입</Label>
            <input value={form.size} onChange={(e) => set('size')(e.target.value)} placeholder="84p" className={inputCls + ck('size')} />
          </div>
          <div>
            <Label hint={needsLabel('unit')}>동/층</Label>
            <input value={form.unit} onChange={(e) => set('unit')(e.target.value)} placeholder="1802동 6층" className={inputCls + ck('unit')} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[['price', '매매 호가', '58000'], ['jeonse', '전세가', '38000']].map(([k, label, ph]) => (
            <div key={k}>
              <Label hint={needsLabel(k) || (form[k] ? fmtMoney(parseInt(form[k], 10)) : '만원')}>{label}</Label>
              <div className="relative">
                <input inputMode="numeric" pattern="[0-9]*" value={form[k] ? comma(form[k]) : ''} onChange={(e) => set(k)(digits(e.target.value).slice(0, 7))} placeholder={ph} className={`${inputCls} pr-11 text-right text-lg font-bold${ck(k)}`} />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">만원</span>
              </div>
            </div>
          ))}
        </div>
        <div className={`flex items-center justify-between rounded-2xl px-4 py-3 ${gap !== null ? 'bg-blue-900 text-white' : 'bg-slate-100 text-slate-400'}`}>
          <span className="text-sm font-semibold">예상 갭(Gap)</span>
          <span className={gap !== null ? 'text-2xl font-extrabold tracking-tight' : 'text-sm'}>
            {gap !== null ? `${comma(gap)}만 · ${fmtMoney(gap)}` : '매매·전세 입력 시 자동계산'}
          </span>
        </div>
      </section>

      <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
        <div>
          <Label hint={needsLabel('urgency')}>급매 여부</Label>
          <Segmented
            value={form.urgency}
            onChange={set('urgency')}
            colors={{ 급매: 'bg-orange-500 text-white shadow', 초급매: 'bg-red-600 text-white shadow' }}
            options={[
              { value: '일반', label: '일반' },
              { value: '급매', label: '급매', icon: <Zap size={16} /> },
              { value: '초급매', label: '초급매', icon: <Flame size={16} /> },
            ]}
          />
        </div>
        <div>
          <Label hint={needsLabel('tenancy') || needsLabel('expiryYear') || needsLabel('expiryMonth')}>상태</Label>
          <Segmented
            value={form.tenancy}
            onChange={set('tenancy')}
            options={[
              { value: 'vacant', label: '공실' },
              { value: 'tenant', label: '세입자' },
              { value: 'owner', label: '주인거주' },
            ]}
          />
          {form.tenancy === 'tenant' && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <select value={form.expiryYear} onChange={(e) => set('expiryYear')(e.target.value)} className={inputCls + ck('expiryYear')} aria-label="만기 년도">
                <option value="">만기 년도</option>
                {years.map((y) => <option key={y} value={y}>{y}년</option>)}
              </select>
              <select value={form.expiryMonth} onChange={(e) => set('expiryMonth')(e.target.value)} className={inputCls + ck('expiryMonth')} aria-label="만기 월">
                <option value="">월</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}월</option>)}
              </select>
            </div>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
        <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
          <div>
            <Label hint={needsLabel('agency')}>부동산 상호</Label>
            <input value={form.agency} onChange={(e) => set('agency')(e.target.value)} placeholder="OO공인중개사무소" className={inputCls + ck('agency')} />
          </div>
          <div>
            <Label hint={needsLabel('phone')}>연락처</Label>
            <input type="tel" inputMode="tel" value={form.phone} onChange={(e) => set('phone')(e.target.value)} placeholder="010-" className={inputCls + ck('phone')} />
          </div>
        </div>
        <div>
          <Label hint={needsLabel('evalTags') || '여러 개 선택 가능'}>부동산 평가</Label>
          <div className="flex flex-wrap gap-1.5">
            {allTags.map((t) => {
              const on = form.evalTags.includes(t)
              return (
                <button key={t} type="button" onClick={() => toggleTag(t)} className={`h-9 rounded-full px-3.5 text-sm font-semibold transition ${on ? 'bg-blue-900 text-white' : 'bg-slate-100 text-slate-600 active:bg-slate-200'}`}>
                  {on && <Check size={13} className="-mt-0.5 mr-0.5 inline" strokeWidth={3} />}{t}
                </button>
              )
            })}
          </div>
          <div className="mt-2 flex gap-2">
            <input value={customTag} onChange={(e) => setCustomTag(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCustomTag()} placeholder="태그 직접 추가" className={`${inputCls} h-11`} />
            <button type="button" onClick={addCustomTag} className="flex h-11 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600" aria-label="태그 추가"><Plus size={20} /></button>
          </div>
          <input value={form.evalNote} onChange={(e) => set('evalNote')(e.target.value)} placeholder="한줄 평 (예: 시세 흐름 자세히 설명해 주심)" className={`${inputCls} mt-2`} />
        </div>
      </section>

      {/* ---------- 섹션 B ---------- */}
      <button type="button" onClick={() => setBriefOpen(!briefOpen)} className="flex w-full items-center gap-2 px-1 pt-2 text-left">
        <span className="rounded-md bg-slate-700 px-2 py-0.5 text-xs font-bold text-white">B</span>
        <span className="text-[15px] font-bold text-slate-800">현장 브리핑 & 투자 인사이트</span>
        <span className="text-xs text-slate-400">{filledBrief}/{BRIEF_FIELDS.length}</span>
        <span className="ml-auto text-slate-400">{briefOpen ? <ChevronUp size={20} /> : <ChevronDown size={20} />}</span>
      </button>

      {briefOpen && (
        <section className="space-y-4 rounded-3xl bg-white p-4 shadow-sm">
          {BRIEF_FIELDS.map((f) => (
            <div key={f.key}>
              <div className="mb-1.5 flex items-center justify-between">
                <span className={`text-[13px] font-semibold ${f.accent ? 'text-blue-900' : 'text-slate-600'}`}>{f.label}{needsLabel(f.key) && <span className="ml-1.5 rounded bg-amber-200 px-1.5 py-0.5 text-[11px] text-amber-900">확인 필요</span>}</span>
                {voice.available && <MicButton active={voice.target === f.key} onClick={() => voice.toggle(f.key)} />}
              </div>
              <AutoTextarea value={form[f.key]} onChange={set(f.key)} placeholder={f.placeholder} className={(f.accent ? 'border-blue-200 bg-blue-50/40' : '') + ck(f.key)} />
            </div>
          ))}
        </section>
      )}

      {!editingId && (
        <button type="button" onClick={() => setContinuous(!continuous)} className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left shadow-sm">
          <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${continuous ? 'bg-blue-800' : 'bg-slate-300'}`}>
            <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${continuous ? 'left-[22px]' : 'left-0.5'}`} />
          </span>
          <span className="text-[15px] font-medium text-slate-700">연속 입력 <span className="text-sm text-slate-400">(저장 후 이 화면 유지)</span></span>
        </button>
      )}

      <div className="pointer-events-none fixed inset-x-0 bottom-[84px] z-30 mx-auto flex max-w-md px-4 pb-safe">
        <button disabled={!canSave} onClick={onSave} className="pointer-events-auto flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-blue-900 text-[17px] font-bold text-white shadow-xl shadow-blue-900/30 transition active:scale-[0.98] disabled:bg-slate-300 disabled:shadow-none">
          <Save size={22} />{canSave ? (editingId ? '수정 저장' : '저장하기') : '단지명을 입력하세요'}
        </button>
      </div>
    </div>
  )
}

/* =========================================================
   전임 리스트 탭
   ========================================================= */
function RecordCard({ r, onEdit, onDelete, onCopy }) {
  const gap = gapOf(r)
  const [confirm, setConfirm] = useState(false)
  const [preview, setPreview] = useState(false)
  const d = new Date(r.createdAt)
  const dateStr = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const meta = [withSuffix(r.builtYear, '년'), withSuffix(r.households, '세대')].filter(Boolean).join(' · ')
  const spec = [r.size, r.unit].filter(Boolean).join(' · ')
  const evalTxt = evaluationText(r)

  return (
    <article className={`overflow-hidden rounded-3xl bg-white shadow-sm ${r.urgency === '초급매' ? 'ring-2 ring-red-500' : r.urgency === '급매' ? 'ring-2 ring-orange-400' : 'border border-slate-200'}`}>
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-[17px] font-bold text-slate-900">{r.complex}</h3>
              <UrgencyBadge urgency={r.urgency} />
              {r.needsCheck?.length > 0 && <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-950"><AlertTriangle size={11} />확인 {r.needsCheck.length}</span>}
            </div>
            {(meta || spec) && <p className="mt-0.5 text-sm text-slate-500">{[meta, spec].filter(Boolean).join('  |  ')}</p>}
          </div>
          <span className="shrink-0 text-xs text-slate-400">{dateStr}</span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-slate-50 py-2">
            <div className="text-[11px] font-medium text-slate-400">매매</div>
            <div className="text-[15px] font-bold text-slate-800">{r.price ? comma(r.price) : '-'}</div>
          </div>
          <div className="rounded-xl bg-slate-50 py-2">
            <div className="text-[11px] font-medium text-slate-400">전세</div>
            <div className="text-[15px] font-bold text-slate-800">{r.jeonse ? comma(r.jeonse) : '-'}</div>
          </div>
          <div className="rounded-xl bg-blue-900 py-2">
            <div className="text-[11px] font-medium text-blue-200">갭</div>
            <div className="text-[15px] font-extrabold text-white">{gap !== null ? comma(gap) : '-'}</div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${r.tenancy === 'owner' ? 'bg-emerald-50 text-emerald-700' : r.tenancy === 'vacant' ? 'bg-violet-50 text-violet-700' : 'bg-slate-100 text-slate-600'}`}>
            {r.tenancy === 'tenant' ? <Calendar size={12} /> : <Home size={12} />}{tenancyLabel(r)}
          </span>
          {r.agency && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600"><Store size={12} />{r.agency}</span>}
        </div>

        {evalTxt && <p className="mt-2 text-sm text-slate-500"><span className="font-semibold text-slate-600">평가</span> {evalTxt}</p>}
        {r.insight?.trim() && (
          <p className="mt-2.5 line-clamp-3 rounded-xl bg-blue-50 px-3 py-2 text-sm leading-snug text-slate-700">
            <span className="font-bold text-blue-900">➡️ 투자생각 </span>{r.insight}
          </p>
        )}

        <div className="mt-3 flex gap-2">
          <button onClick={() => onCopy(r)} className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-blue-900 text-[15px] font-bold text-white shadow-sm active:bg-blue-950">
            <ClipboardCopy size={18} />임장 양식 복사
          </button>
          <button onClick={() => setPreview(!preview)} className={`flex h-12 w-12 items-center justify-center rounded-2xl ${preview ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`} aria-label="양식 미리보기">
            {preview ? <EyeOff size={19} /> : <Eye size={19} />}
          </button>
        </div>
        {preview && (
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-slate-50 p-3 font-sans text-[13px] leading-relaxed text-slate-700">{toShareFormat(r)}</pre>
        )}
      </div>

      <div className="flex border-t border-slate-100 text-sm font-semibold">
        {r.phone && (
          <a href={`tel:${r.phone.replace(/[^0-9+]/g, '')}`} className="flex h-12 flex-1 items-center justify-center gap-1.5 text-blue-900 active:bg-slate-50"><Phone size={16} />전화</a>
        )}
        <button onClick={() => onEdit(r)} className="flex h-12 flex-1 items-center justify-center gap-1.5 border-l border-slate-100 text-slate-600 active:bg-slate-50"><Pencil size={16} />수정</button>
        {confirm ? (
          <div className="flex flex-1 border-l border-slate-100">
            <button onClick={() => onDelete(r.id)} className="h-12 flex-1 bg-red-600 text-white">삭제</button>
            <button onClick={() => setConfirm(false)} className="h-12 flex-1 text-slate-500">취소</button>
          </div>
        ) : (
          <button onClick={() => setConfirm(true)} className="flex h-12 flex-1 items-center justify-center gap-1.5 border-l border-slate-100 text-red-600 active:bg-slate-50"><Trash2 size={16} />삭제</button>
        )}
      </div>
    </article>
  )
}

function ListTab({ records, onEdit, onDelete, notify }) {
  const [filter, setFilter] = useState('all')
  const [complex, setComplex] = useState('')
  const [sort, setSort] = useState('recent')
  const complexes = useMemo(() => [...new Set(records.map((r) => r.complex))], [records])

  const view = useMemo(() => {
    let arr = records
    if (filter === 'urgent') arr = arr.filter((r) => r.urgency !== '일반')
    if (complex) arr = arr.filter((r) => r.complex === complex)
    const big = Number.MAX_SAFE_INTEGER
    const sorted = [...arr]
    if (sort === 'recent') sorted.sort((a, b) => b.createdAt - a.createdAt)
    if (sort === 'price') sorted.sort((a, b) => (a.price || big) - (b.price || big))
    if (sort === 'gap') sorted.sort((a, b) => (gapOf(a) ?? big) - (gapOf(b) ?? big))
    return sorted
  }, [records, filter, complex, sort])

  const copyOne = async (r) => {
    const ok = await copyToClipboard(toShareFormat(r))
    notify(ok ? `📋 ${r.complex} 임장 양식 복사 완료` : '복사 실패 · 미리보기에서 길게 눌러 복사하세요')
  }
  const copyAll = async () => {
    const text = view.map(toShareFormat).join('\n\n━━━━━━━━━━\n\n')
    const ok = await copyToClipboard(text)
    notify(ok ? `${view.length}건 양식 전체 복사 완료` : '복사 실패')
  }

  const downloadCSV = async () => {
    const head = ['등록일시', '단지명', '준공연도', '세대수', '부동산', '연락처', '평형', '동/층', '매매가(만원)', '전세가(만원)', '갭(만원)', '급매여부', '상태', '부동산평가', '현장분위기', '집상태', 'RR/선호타입', '선호도/학군', '투자생각', '얻은정보']
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = view.map((r) => [
      new Date(r.createdAt).toLocaleString('ko-KR'), r.complex, r.builtYear, r.households, r.agency, r.phone, r.size, r.unit,
      r.price || '', r.jeonse || '', gapOf(r) ?? '', r.urgency, tenancyLabel(r), evaluationText(r),
      r.mood, r.condition, r.rr, r.school, r.insight, r.info,
    ])
    const csv = '﻿' + [head, ...rows].map((row) => row.map(esc).join(',')).join('\r\n')
    const d = new Date()
    const filename = `전임기록_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.csv`
    if (inArtifact()) {
      await capReady
      if (!cap.downloads) { notify('이 화면에서는 파일 저장이 안 돼요 · 전체 복사를 이용하세요'); return }
      try {
        await cap.downloads.save({ filename, data: csv })
        notify(`CSV ${view.length}건 저장`)
      } catch (e) {
        if (e?.code !== 'declined') notify('저장하지 못했어요 · 전체 복사를 이용하세요')
      }
      return
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    notify(`CSV ${view.length}건 다운로드`)
  }

  return (
    <div className="space-y-4 pb-24">
      <div>
        <h2 className="text-xl font-bold text-slate-900">전임 리스트</h2>
        <p className="text-sm text-slate-500">총 {records.length}건 · 표시 {view.length}건</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button onClick={copyAll} disabled={!view.length} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-yellow-400 text-[15px] font-semibold text-slate-900 shadow-sm active:bg-yellow-500 disabled:opacity-40"><Copy size={18} />양식 전체 복사</button>
        <button onClick={downloadCSV} disabled={!view.length} className="flex h-12 items-center justify-center gap-1.5 rounded-2xl bg-emerald-600 text-[15px] font-semibold text-white shadow-sm active:bg-emerald-700 disabled:opacity-40"><Download size={18} />엑셀(CSV)</button>
      </div>

      <div className="space-y-2 rounded-3xl bg-white p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2">
          <Segmented value={filter} onChange={setFilter} options={[{ value: 'all', label: '전체' }, { value: 'urgent', label: '급매만' }]} colors={{ urgent: 'bg-orange-500 text-white shadow' }} />
          <select value={complex} onChange={(e) => setComplex(e.target.value)} className={`${inputCls} h-14 rounded-2xl bg-slate-100 font-semibold`} aria-label="단지 필터">
            <option value="">모든 단지</option>
            {complexes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1">
          {[['recent', '최신 등록순'], ['price', '매매가 낮은순'], ['gap', '갭 적은순']].map(([v, label]) => (
            <button key={v} onClick={() => setSort(v)} className={`h-10 shrink-0 rounded-full px-4 text-sm font-semibold ${sort === v ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-500'}`}>{label}</button>
          ))}
        </div>
      </div>

      {view.length === 0 ? (
        <div className="rounded-3xl border-2 border-dashed border-slate-300 py-16 text-center text-slate-400">
          <Building2 className="mx-auto mb-2" size={36} />
          {records.length ? '조건에 맞는 기록이 없어요' : '아직 기록이 없어요'}
        </div>
      ) : (
        <div className="space-y-3">
          {view.map((r) => <RecordCard key={r.id} r={r} onEdit={onEdit} onDelete={onDelete} onCopy={copyOne} />)}
        </div>
      )}
    </div>
  )
}

/* =========================================================
   앱
   ========================================================= */
export default function App() {
  const [tab, setTab] = useState('script')
  const [records, setRecords] = useState(initialRecords)
  const [script, setScript] = useState(() => load(KEYS.script, DEFAULT_SCRIPT))
  const [continuous, setContinuous] = useState(() => load(KEYS.cont, false))
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM, ...load(KEYS.draft, {}) }))
  const [editingId, setEditingId] = useState(null)
  const [toast, setToast] = useState('')
  const [autoOpen, setAutoOpen] = useState(false)
  const [autoResult, setAutoResult] = useState(null)
  const [autoAvailable, setAutoAvailable] = useState(() => !inArtifact())
  const toastTimer = useRef()
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Claude 앱 안이면 내장 기능, 웹사이트면 항상 버튼 표시(키가 없으면 설정 안내)
  useEffect(() => { capReady.then(() => { if (cap.sample) setAutoAvailable(true) }) }, [])

  useEffect(() => persist(KEYS.records, records), [records])
  useEffect(() => persist(KEYS.script, script), [script])
  useEffect(() => persist(KEYS.cont, continuous), [continuous])
  // 새 기록 작성 중일 때만 임시저장 (수정 중인 내용은 덮어쓰지 않음)
  useEffect(() => { if (!editingId) persist(KEYS.draft, form) }, [form, editingId])

  const notify = (msg) => {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2000)
  }
  const goTab = (t) => { setTab(t); window.scrollTo({ top: 0 }) }

  // 단지 자동완성: 최근 사용 순, 연식·세대수도 함께 채움
  const complexes = useMemo(() => {
    const map = new Map()
    ;[...records].sort((a, b) => b.createdAt - a.createdAt).forEach((r) => {
      if (r.complex && !map.has(r.complex)) map.set(r.complex, { name: r.complex, builtYear: r.builtYear, households: r.households })
    })
    return [...map.values()]
  }, [records])

  const handleSave = () => {
    const data = {
      ...form,
      complex: form.complex.trim(),
      price: parseInt(form.price || 0, 10) || 0,
      jeonse: parseInt(form.jeonse || 0, 10) || 0,
      expiryYear: form.tenancy === 'tenant' ? form.expiryYear : '',
      expiryMonth: form.tenancy === 'tenant' ? form.expiryMonth : '',
    }
    if (editingId) {
      setRecords((rs) => rs.map((r) => (r.id === editingId ? { ...r, ...data } : r)))
      setEditingId(null)
      setForm({ ...EMPTY_FORM, ...load(KEYS.draft, {}) })
      notify('수정되었습니다')
      goTab('list')
      return
    }
    setRecords((rs) => [{ ...data, id: uid(), createdAt: Date.now() }, ...rs])
    setForm(EMPTY_FORM)
    setScript((s) => s.map((q) => ({ ...q, checked: false })))
    notify(`✓ ${data.complex} 저장 완료`)
    if (continuous) window.scrollTo({ top: 0, behavior: 'smooth' })
    else goTab('list')
  }

  const handleEdit = (r) => {
    // 쓰던 초안은 KEYS.draft에 남아 있으므로 수정이 끝나면 복구됨
    setForm({
      ...EMPTY_FORM, ...r,
      price: r.price ? String(r.price) : '', jeonse: r.jeonse ? String(r.jeonse) : '',
      evalTags: r.evalTags || [],
    })
    setEditingId(r.id)
    goTab('input')
  }
  const cancelEdit = () => { setEditingId(null); setForm({ ...EMPTY_FORM, ...load(KEYS.draft, {}) }); goTab('list') }
  const handleAutoDone = (fields) => {
    // 이미 입력해 둔 칸은 그대로 두고 빈 칸만 자동 결과로 채움
    const merged = { ...EMPTY_FORM }
    AUTO_KEYS.forEach((k) => {
      const mine = form[k]
      const hasMine = Array.isArray(mine) ? mine.length : String(mine ?? '').trim() && !(k === 'urgency' && mine === '일반') && !(k === 'tenancy' && mine === 'tenant')
      merged[k] = hasMine ? mine : fields[k]
    })
    merged.needsCheck = (fields.needsCheck || []).filter((k) => merged[k] === fields[k])
    const rec = {
      ...merged,
      price: parseInt(merged.price || 0, 10) || 0,
      jeonse: parseInt(merged.jeonse || 0, 10) || 0,
      id: uid(), createdAt: Date.now(),
    }
    setRecords((rs) => [rec, ...rs])
    setForm(EMPTY_FORM)
    setScript((sc) => sc.map((q) => ({ ...q, checked: false })))
    setAutoOpen(false)
    setAutoResult(rec)
  }

  const resetForm = () => { setForm(EMPTY_FORM); notify('입력 내용을 비웠어요') }

  const tabs = [
    { id: 'input', label: '빠른 입력', icon: NotebookPen },
    { id: 'list', label: '전임 리스트', icon: List },
    { id: 'script', label: '전임 스크립트', icon: PhoneCall },
  ]

  return (
    <div className="mx-auto min-h-full max-w-md bg-slate-50 shadow-xl">
      <Toast toast={toast} />
      <header className="sticky top-0 z-20 flex items-center gap-2 bg-blue-950 px-5 pb-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] text-white">
        <Building2 size={22} />
        <span className="text-lg font-extrabold tracking-tight">전임노트</span>
        <span className="ml-auto rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold">기록 {records.length}</span>
        <button onClick={() => setSettingsOpen(true)} className="-mr-2 flex h-10 w-10 items-center justify-center rounded-full active:bg-white/10" aria-label="설정"><Settings size={20} /></button>
      </header>

      <main className="px-4 pt-5">
        {tab === 'script' && <ScriptTab script={script} setScript={setScript} onDone={() => goTab('input')} />}
        {tab === 'input' && (
          <QuickInputTab form={form} setForm={setForm} complexes={complexes} editingId={editingId} onSave={handleSave} onCancelEdit={cancelEdit} onReset={resetForm} continuous={continuous} setContinuous={setContinuous} onAuto={() => setAutoOpen(true)} autoAvailable={autoAvailable} />
        )}
        {tab === 'list' && (
          <ListTab records={records} onEdit={handleEdit} onDelete={(id) => { setRecords((rs) => rs.filter((r) => r.id !== id)); notify('삭제되었습니다') }} notify={notify} />
        )}
      </main>

      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} records={records} setRecords={setRecords} notify={notify} />}
      {autoOpen && <AutoFillSheet knownComplexes={complexes} hints={Object.fromEntries(Object.entries(form).filter(([k, v]) => !(k === 'urgency' && v === '일반') && !(k === 'tenancy' && v === 'tenant')))} onClose={() => setAutoOpen(false)} onDone={handleAutoDone} />}
      {autoResult && (
        <AutoResultSheet
          record={autoResult}
          notify={notify}
          onClose={() => { setAutoResult(null); goTab('list') }}
          onEdit={() => { const r = autoResult; setAutoResult(null); handleEdit(r) }}
        />
      )}

      <nav className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md border-t border-slate-200 bg-white/95 backdrop-blur pb-safe">
        <div className="grid h-[76px] grid-cols-3">
          {tabs.map(({ id, label, icon: Icon }) => {
            const active = tab === id
            return (
              <button key={id} onClick={() => goTab(id)} className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold ${active ? 'text-blue-900' : 'text-slate-400'}`}>
                <span className={`flex h-9 w-14 items-center justify-center rounded-full transition ${active ? 'bg-blue-100' : ''}`}>
                  <Icon size={22} strokeWidth={active ? 2.5 : 2} />
                </span>
                {label}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
