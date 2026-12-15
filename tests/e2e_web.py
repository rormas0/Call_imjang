# 웹사이트(GitHub Pages) 전용 테스트: 로컬 서버로 dist를 띄워 API 키 모드·백업·PWA 확인
import asyncio, json, sys, subprocess, time, os
from playwright.async_api import async_playwright
DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dist')
PORT = 8123
results = []
def check(name, cond, extra=''):
    results.append(bool(cond)); print(('✓ ' if cond else '✗ ') + name + (f'  [{extra}]' if extra and not cond else ''))

AI = {"complex":"한빛마을","builtYear":"2011","households":"1250","agency":"한빛공인","phone":"010-1111-2222","size":"84p","unit":"103동 15층",
      "price":"5억 2천","jeonse":36000,"urgency":"급매","tenancy":"tenant","expiryYear":"2027","expiryMonth":"6","evalTags":["친절함"],"evalNote":"굿",
      "mood":"M","condition":"C","rr":"R","school":"S","insight":"I","info":"","uncertain":["price"]}

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', DIST], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            ctx = await b.new_context(viewport={'width':390,'height':844}, accept_downloads=True, permissions=['clipboard-read','clipboard-write'])
            pg = await ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            reqs = []; mode = {'v': 'ok'}
            async def handle(route):
                reqs.append(route.request)
                if mode['v'] == '401':
                    await route.fulfill(status=401, content_type='application/json', body=json.dumps({"error":{"message":"invalid x-api-key"}}))
                else:
                    text = '정리 결과입니다.\n```json\n' + json.dumps(AI, ensure_ascii=False) + '\n```'
                    await route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin':'*'},
                        body=json.dumps({"content":[{"type":"text","text":text}]}))
            await ctx.route('https://api.anthropic.com/**', handle)
            await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_timeout(800)

            man = await pg.evaluate("fetch('./manifest.webmanifest').then(r=>r.json()).then(j=>j.short_name)")
            check('PWA manifest 로드', man == '전임노트')
            sw = await pg.evaluate("navigator.serviceWorker.getRegistration().then(r=>!!r)")
            check('서비스워커 등록(오프라인·설치)', sw)

            await pg.click('nav >> text=빠른 입력')
            await pg.click('text=말로 요약 · 녹음으로 자동 작성')
            await pg.fill('textarea[placeholder^="말한 내용"]', '한빛마을 팔사 매물 오억 이천 급매 전세 삼억 육천')
            await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(200)
            check('키 없으면 설정 안내', await pg.is_visible('text=API 키를 넣어 주세요'))
            await pg.click('[aria-label="닫기"]')

            await pg.click('[aria-label="설정"]')
            await pg.fill('input[placeholder="sk-ant-..."]', 'sk-ant-test-123'); await pg.click('button:has-text("키 저장")')
            await pg.click('text=말로 요약 · 녹음으로 자동 작성')
            await pg.fill('textarea[placeholder^="말한 내용"]', '한빛마을 팔사 매물 오억 이천 급매 전세 삼억 육천')
            mode['v'] = '401'
            await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(500)
            check('잘못된 키 안내', await pg.is_visible('text=API 키가 올바르지 않거나'))
            mode['v'] = 'ok'
            await pg.click('button:has-text("자동 작성") >> nth=-1'); await pg.wait_for_timeout(700)
            r = reqs[-1]; h = r.headers; body = json.loads(r.post_data)
            check('API 호출 헤더(키·직접호출 허용·버전)', h.get('x-api-key') == 'sk-ant-test-123' and h.get('anthropic-dangerous-direct-browser-access') == 'true' and h.get('anthropic-version'))
            check('API 모델·프롬프트', body['model'] == 'claude-sonnet-5-5' and '직접 말로 요약' in body['messages'][0]['content'])
            pre = await pg.inner_text('pre')
            check('코드블록 섞인 응답도 파싱 → 양식 완성', pre.startswith('한빛마을 2011년 1250세대^') and '52,000 / 36,000 급매 세입자 2027.06 만기' in pre, pre[:100])
            check('확인 필요 표시', await pg.is_visible('text=확인 필요 1곳'))
            await pg.click('button:has-text("리스트로")')

            await pg.click('[aria-label="설정"]')
            async with pg.expect_download() as dl:
                await pg.click('button:has-text("백업")')
            d = await dl.value; path = await d.path(); data = json.load(open(path))
            check('백업 파일(JSON, 3건)', d.suggested_filename.endswith('.json') and len(data['records']) == 3)
            await pg.click('[aria-label="닫기"]')
            await pg.evaluate("localStorage.removeItem('jeonim.records.v2')"); await pg.reload(); await pg.wait_for_timeout(500)
            await pg.click('nav >> text=전임 리스트')
            # 샘플 2건 상태에서 복원 → 같은 id 덮어쓰기 + 새 기록 합치기
            await pg.click('[aria-label="설정"]')
            await pg.set_input_files('input[accept=".json,application/json"]', path); await pg.wait_for_timeout(300)
            check('복원(합치기)', await pg.is_visible('text=한빛마을') or await pg.is_visible('article h3:has-text("한빛마을")'))
            async with pg.expect_download() as dl:
                await pg.click('button:has-text("엑셀(CSV)")')
            d = await dl.value; raw = open(await d.path(), 'rb').read()
            check('CSV 다운로드(UTF-8 BOM)', d.suggested_filename.endswith('.csv') and raw.startswith(b'\xef\xbb\xbf'))
            await pg.click('text=임장 양식 복사 >> nth=0'); await pg.wait_for_timeout(150)
            check('웹사이트에서 양식 복사', (await pg.evaluate('navigator.clipboard.readText()')).endswith('^') is False)
            # 오프라인
            await ctx.set_offline(True); await pg.reload(); await pg.wait_for_timeout(500)
            check('오프라인에서도 열림', await pg.is_visible('text=전임노트'))
            await ctx.set_offline(False)
            check('페이지 오류 없음', not errs, errs)
            await b.close()
    finally:
        srv.terminate()
    print(f'\n{sum(results)}/{len(results)} 통과'); sys.exit(0 if all(results) else 1)
asyncio.run(main())
