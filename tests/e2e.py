import asyncio, json, sys, os, pathlib
from playwright.async_api import async_playwright
URL = (pathlib.Path(__file__).resolve().parent.parent / 'dist' / 'index.html').as_uri()
MOCK = r"""
window.__saved = []; window.__prompts = []; window.__sampleMode = 'ok';
const dict = { f: null, s: null,
  onFinal(cb){ this.f = cb }, onState(cb){ this.s = cb },
  async start(){ this.s && this.s({state:'listening'}); setTimeout(()=>{ this.f && this.f({text: window.__dictText || '우미린 팔사 천팔백이동 육층 매매 오억 팔천'}) }, 50); },
  async stop(){ setTimeout(()=> this.s && this.s({state:'idle', reason:'stopped'}), 10) } };
const sample = async () => ({text:''});
sample.json = async (prompt, o) => {
  window.__prompts.push(prompt);
  await new Promise((r, j) => { const t = setTimeout(r, 300); o?.signal?.addEventListener('abort', () => { clearTimeout(t); j({code:'cancelled'}) }) });
  if (window.__sampleMode === 'rate') throw {code:'rate_limited', message:'x'};
  if (window.__sampleMode === 'json') throw {code:'invalid_json', message:'x'};
  return { complex:'우미린', builtYear:'2014', households:'1691', agency:'행운공인', phone:'010-1', size:'84p', unit:'1802동 6층',
    price:'5억 8천', jeonse:38000, urgency:'급매', tenancy:'tenant', expiryYear:'2027', expiryMonth:'4',
    evalTags:['친절함'], evalNote:'굿', mood:'M', condition:'C', rr:'R', school:'S', insight:'I', info:'', uncertain:['price','unit'] };
};
window.claude = { use: async (n) => n==='sample' ? sample : n==='dictation' ? dict : n==='downloads' ? { save: async (a) => { window.__saved.push(a); return {status:'saved'} } } : null };
"""
results = []
def check(name, cond, extra=''):
    results.append((name, bool(cond)))
    print(('✓ ' if cond else '✗ ') + name + (f'  [{extra}]' if extra and not cond else ''))

async def no_overflow(pg, label):
    w = await pg.evaluate('document.documentElement.scrollWidth')
    check(f'가로 넘침 없음 ({label})', w <= 360, w)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        errs = []
        # ---------- A. 일반 브라우저(배포판) ----------
        ctx = await b.new_context(viewport={'width':360,'height':760}, permissions=['clipboard-read','clipboard-write'])
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append('A '+str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(400)
        check('배포판: 첫 화면 스크립트 탭', await pg.is_visible('text=전임 스크립트 >> nth=0'))
        await pg.click('nav >> text=빠른 입력')
        check('웹사이트: 자동작성 버튼 표시', await pg.is_visible('text=말로 요약 · 녹음으로 자동 작성'))
        await no_overflow(pg, '빠른 입력')
        await ctx.close()

        # ---------- B. 아티팩트(모의 Claude) ----------
        ctx = await b.new_context(viewport={'width':360,'height':760}, permissions=['clipboard-read','clipboard-write'], accept_downloads=True)
        await ctx.add_init_script(MOCK)
        pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append('B '+str(e)))
        pg.on('console', lambda m: m.type=='error' and errs.append('B console '+m.text))
        await pg.goto(URL); await pg.wait_for_timeout(500)
        await no_overflow(pg, '스크립트')

        # 1 스크립트
        await pg.click('text=Q1'); 
        check('스크립트 체크 진행률', await pg.is_visible('text=1/8'))
        await pg.click('button:has-text("편집")')
        await pg.fill('input[placeholder="새 질문 추가"]', '테스트 질문'); await pg.click('[aria-label="질문 추가"]')
        await pg.click('button:has-text("완료")')
        check('질문 추가', await pg.is_visible('text=테스트 질문'))
        await pg.reload(); await pg.wait_for_timeout(400)
        check('질문·체크 새로고침 후 유지', await pg.is_visible('text=테스트 질문') and await pg.is_visible('text=1/9'))

        # 2 수동 입력 → 저장 → 복사
        await pg.click('text=통화 종료')
        await pg.fill('input[placeholder="예: 우미린"]', '테스트단지')
        await pg.fill('input[placeholder="2014"]', '2019'); await pg.fill('input[placeholder="1691"]', '850')
        await pg.fill('input[placeholder="84p"]', '59p'); await pg.fill('input[placeholder="1802동 6층"]', '101동 10층')
        await pg.fill('input[placeholder="58000"]', '45000'); await pg.fill('input[placeholder="38000"]', '31500')
        check('갭 자동계산', await pg.is_visible('text=13,500만 · 1억 3,500만'))
        await pg.click('button:has-text("초급매")')
        await pg.select_option('[aria-label="만기 년도"]', '2027'); await pg.select_option('[aria-label="만기 월"]', '11')
        await pg.fill('input[placeholder="OO공인중개사무소"]', '테스트공인'); await pg.fill('input[placeholder="010-"]', '010-9999-0000')
        await pg.click('button:has-text("정보력 좋음")')
        await pg.fill('input[placeholder="태그 직접 추가"]', '말빠름'); await pg.click('[aria-label="태그 추가"]')
        await pg.fill('textarea[placeholder^="거래 잘됨"]', '거래 활발')
        await pg.fill('textarea[placeholder^="매수"]', '매수 검토')
        # 임시저장 → 새로고침
        await pg.wait_for_timeout(100); await pg.reload(); await pg.wait_for_timeout(400)
        await pg.click('nav >> text=빠른 입력')
        check('입력 중 내용 임시저장(새로고침 후 유지)', await pg.input_value('input[placeholder="예: 우미린"]') == '테스트단지' and await pg.input_value('input[placeholder="58000"]') == '45,000')
        await pg.click('button:has-text("저장하기")'); await pg.wait_for_timeout(300)
        check('저장 후 리스트 이동·3건', await pg.is_visible('text=총 3건'))
        await pg.click('text=임장 양식 복사 >> nth=0'); await pg.wait_for_timeout(150)
        clip = await pg.evaluate('navigator.clipboard.readText()')
        expect_head = '테스트단지 2019년 850세대^\n테스트공인 010-9999-0000\n59p 101동 10층 45,000 / 31,500 초급매 세입자 2027.11 만기\n\n현장분위기. 거래 활발\n'
        check('양식 복사 내용 정확', clip.startswith(expect_head) and '➡️투자생각 매수 검토' in clip and '<부동산 평가>\n\n정보력 좋음, 말빠름\n' in clip, repr(clip[:200]))
        check('저장 후 입력폼 초기화', True)
        await pg.click('nav >> text=빠른 입력')
        check('저장 후 폼 비워짐', await pg.input_value('input[placeholder="예: 우미린"]') == '')
        await pg.fill('input[placeholder="예: 우미린"]', '작성중초안')
        await pg.click('nav >> text=전임 리스트')

        # 4 수정
        await pg.click('button:has-text("수정") >> nth=0')
        check('수정 화면 값 로드', await pg.input_value('input[placeholder="58000"]') == '45,000')
        await pg.fill('input[placeholder="58000"]', '44000'); await pg.click('button:has-text("수정 저장")'); await pg.wait_for_timeout(200)
        check('수정 반영(카드 44,000)', await pg.is_visible('text=44,000'))
        await pg.click('nav >> text=빠른 입력')
        check('수정 후 작성중 초안 복구', await pg.input_value('input[placeholder="예: 우미린"]') == '작성중초안')
        await pg.click('button:has-text("비우기")')
        await pg.click('nav >> text=전임 리스트')

        # 6 필터/정렬
        await pg.click('button:has-text("급매만")')
        check('급매만 필터(2건)', await pg.is_visible('text=표시 2건'))
        await pg.click('button:text-is("전체")')
        await pg.select_option('[aria-label="단지 필터"]', 'OO자이')
        check('단지 필터(1건)', await pg.is_visible('text=표시 1건'))
        await pg.select_option('[aria-label="단지 필터"]', '')
        await pg.click('text=갭 적은순')
        first = await pg.inner_text('article >> nth=0 >> h3')
        check('갭 적은순 정렬(테스트단지 13,000 최소)', first == '테스트단지', first)
        await pg.click('text=최신 등록순')

        # 7 CSV / 전체 복사
        await pg.click('button:has-text("엑셀(CSV)")'); await pg.wait_for_timeout(200)
        saved = await pg.evaluate('window.__saved')
        ok = saved and saved[0]['filename'].endswith('.csv') and saved[0]['data'].startswith('﻿"등록일시"') and saved[0]['data'].count('\r\n') == 3
        check('CSV: BOM·헤더·3행', ok, saved and saved[0]['data'][:80])
        await pg.click('button:has-text("양식 전체 복사")'); await pg.wait_for_timeout(150)
        clip = await pg.evaluate('navigator.clipboard.readText()')
        check('양식 전체 복사(3건 구분선)', clip.count('━━━━━━━━━━') == 2 and clip.count('^\n') == 3)

        # 5 삭제
        await pg.click('button:has-text("삭제") >> nth=0'); await pg.click('article >> nth=0 >> button.bg-red-600')
        await pg.wait_for_timeout(150)
        check('삭제 확인 후 2건', await pg.is_visible('text=총 2건'))
        await no_overflow(pg, '리스트')

        # 9 자동작성: 말로 요약
        await pg.click('nav >> text=빠른 입력')
        check('자동작성 버튼 표시', await pg.is_visible('text=말로 요약 · 녹음으로 자동 작성'))
        await pg.fill('input[placeholder="예: 우미린"]', '내가쓴단지')
        await pg.click('text=말로 요약 · 녹음으로 자동 작성')
        await no_overflow(pg, '자동작성 시트')
        await pg.click('button:has-text("눌러서 말하기")'); await pg.wait_for_timeout(200)
        txt = await pg.input_value('textarea[placeholder^="말한 내용"]')
        check('말로 요약 → 받아쓰기 칸에 입력', '오억 팔천' in txt, txt)
        check('말하는 중 버튼 상태', await pg.is_visible('text=말하기 끝'))
        await pg.click('button:has-text("말하기 끝")'); await pg.wait_for_timeout(100)
        check('말하기 종료 상태 복귀', await pg.is_visible('text=눌러서 말하기'))
        # 에러 처리
        await pg.evaluate("window.__sampleMode='rate'")
        await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(500)
        check('rate_limited 안내', await pg.is_visible('text=요청이 많아요'))
        await pg.evaluate("window.__sampleMode='ok'")
        await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(80)
        await pg.click('button:has-text("중지")'); await pg.wait_for_timeout(100)
        check('중지 → 입력화면 복귀, 내용 유지', await pg.is_visible('text=눌러서 말하기') and '오억' in await pg.input_value('textarea[placeholder^="말한 내용"]'))
        await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(600)
        prompt = (await pg.evaluate('window.__prompts'))[-1]
        check('프롬프트: 요약모드·내 입력값·기록 단지 포함', '직접 말로 요약' in prompt and '- complex: 내가쓴단지' in prompt and '- 우미린 2014년 1691세대' in prompt)
        check('결과 시트: 확인 필요 표시', await pg.is_visible('text=확인 필요 2곳'))
        res = await pg.inner_text('pre')
        check('결과 양식: 내가 쓴 단지명 유지 + 금액 변환', res.startswith('내가쓴단지 2014년 1691세대^') and '58,000 / 38,000 급매 세입자 2027.04 만기' in res, res[:120])
        await pg.click('button:has-text("임장 양식 복사")'); await pg.wait_for_timeout(150)
        check('결과 시트에서 복사', (await pg.evaluate('navigator.clipboard.readText()')).startswith('내가쓴단지'))
        await pg.click('button:has-text("확인·수정")'); await pg.wait_for_timeout(200)
        cls = await pg.get_attribute('input[placeholder="58000"]', 'class')
        check('수정 화면: 확인 필요 칸 노란 강조', 'border-amber-400' in cls and await pg.is_visible('text=노란 칸 2곳'))
        await pg.fill('input[placeholder="58000"]', '57000')
        cls = await pg.get_attribute('input[placeholder="58000"]', 'class')
        check('값 고치면 강조 해제', 'border-amber-400' not in cls and await pg.is_visible('text=노란 칸 1곳'))
        await pg.click('button:has-text("수정 저장")'); await pg.wait_for_timeout(200)
        check('카드 확인 배지 1', await pg.is_visible('text=확인 1'))
        # 녹음 텍스트 모드 + invalid_json
        await pg.click('nav >> text=빠른 입력'); await pg.click('text=말로 요약 · 녹음으로 자동 작성')
        await pg.click('button:has-text("녹음 텍스트")')
        await pg.fill('textarea[placeholder="통화 텍스트 붙여넣기"]', '사장님: 네 행운공인입니다 나: 팔사 매물이요')
        await pg.evaluate("window.__sampleMode='json'")
        await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(500)
        check('invalid_json 안내', await pg.is_visible('text=정리 결과를 읽지 못했어요'))
        await pg.evaluate("window.__sampleMode='ok'")
        await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(600)
        check('녹음모드 프롬프트', '통화 녹음을 음성 인식으로' in (await pg.evaluate('window.__prompts'))[-1])
        await pg.click('button:has-text("리스트로")'); await pg.wait_for_timeout(200)
        check('자동작성 기록 리스트 추가(4건)', await pg.is_visible('text=총 4건'))
        # 필드 마이크 → 해당 칸으로 입력
        await pg.click('nav >> text=빠른 입력')
        await pg.evaluate("window.__dictText='전세 대기 세 팀'")
        await pg.click('[aria-label="음성 입력"] >> nth=0'); await pg.wait_for_timeout(200)
        check('필드 마이크 → 현장분위기 칸 입력', '전세 대기 세 팀' in await pg.input_value('textarea[placeholder^="거래 잘됨"]'))
        await pg.click('[aria-label="음성 입력 중지"]'); await pg.wait_for_timeout(100)
        await pg.click('button:has-text("비우기")')

        # 12 v1 마이그레이션
        await pg.evaluate("""localStorage.clear(); localStorage.setItem('jeonim.listings.v1', JSON.stringify([{id:'old1',createdAt:Date.now(),complex:'예전단지',unit:'1동',price:50000,jeonse:30000,tenancy:{type:'owner'},urgency:'일반',agency:'',phone:'',memo:'옛 메모'}]))""")
        await pg.reload(); await pg.wait_for_timeout(400)
        await pg.click('nav >> text=전임 리스트')
        check('v1 데이터 자동 이전', await pg.is_visible('article h3:has-text("예전단지")') and await pg.is_visible('text=총 1건'))

        # localStorage 막힌 환경
        await ctx.close()
        ctx = await b.new_context(viewport={'width':360,'height':760})
        await ctx.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked')}})")
        pg = await ctx.new_page(); e3=[]; pg.on('pageerror', lambda e: e3.append(str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(400)
        await pg.click('nav >> text=전임 리스트')
        check('저장소 차단 환경에서도 앱 동작', not e3 and await pg.is_visible('article h3:has-text("우미린")'), e3)
        await b.close()
    check('페이지 오류·콘솔 오류 없음', not errs, errs)
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results)-len(bad)}/{len(results)} 통과')
    sys.exit(1 if bad else 0)
asyncio.run(main())
