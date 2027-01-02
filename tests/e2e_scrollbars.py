"""Scrollbars follow the theme: the reader's light / dark / system theme and every world theme. For each one the overview
   page is opened with blocks of a set height, and every scroll box on it (the page, the sidebar, the blocks, a menu) is
   checked by its pixels: the thumb has the theme's colour and no system scrollbar (arrows, grey thumb) is left.
   EMULATORS ONLY:
   firebase emulators:start --only firestore,auth --project demo-dezremon
   MSYS_NO_PATHCONV=1 BASE_PATH=/ npx vite build --mode emulator && npx vite preview --port 4174
   python tests/e2e_scrollbars.py <screenshots dir>"""
import sys, os, re, json, base64, random, urllib.request
sys.stdout.reconfigure(encoding='utf-8')
from playwright.sync_api import sync_playwright

BASE = os.environ.get('E2E_URL', 'http://localhost:4174/')
OUT = sys.argv[1] if len(sys.argv) > 1 else 'e2e-scrollbars'
os.makedirs(OUT, exist_ok=True)
RUN = str(random.randint(1000, 9999))
EMAIL = f'scroll{RUN}@example.com'
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'themes', 'designs.ts')
THEMES = re.findall(r"^\s+id: '(\w+)'", open(SRC, encoding='utf-8').read(), re.M)

req = urllib.request.Request('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-dezremon/accounts', method='POST',
                             data=json.dumps({'email': EMAIL, 'password': 'secret123', 'displayName': 'Мастер Скроллов'}).encode(),
                             headers={'Authorization': 'Bearer owner', 'Content-Type': 'application/json'})
urllib.request.urlopen(req).read()

FAILS = []


def check(cond, what):
    print('ok  ' if cond else 'FAIL', what, flush=True)
    if not cond: FAILS.append(what)


STORE = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s"
SEED = """async () => {
  const world = %s.get('world')
  for (let i = 0; i < 14; i++) await world.createEntity('character', 'Персонаж номер ' + i, { visibility: 'public' }, '<p>Текст.</p>')
  await world.updateSettings({ dashboard: { v: 2, blocks: [
    { id: 'b1', type: 'recent', x: 0, y: 0, w: 4, h: 200, limit: 12 },
    { id: 'b2', type: 'text', x: 4, y: 0, w: 4, h: 200, title: 'Широкий', html: '<pre>' + ('x'.repeat(200) + '\\n').repeat(3) + '</pre>' },
    { id: 'b3', type: 'list', x: 8, y: 0, w: 4, h: 200, view: 'rows', types: ['character'], limit: 14 },
    { id: 'b4', type: 'text', x: 0, y: 1, w: 12, h: 0, title: 'Длинный', html: '<p>Строка.</p>'.repeat(40) } ] } })
  for (let i = 0; i < 50 && world.pendingWrites > 0; i++) await new Promise((r) => setTimeout(r, 200))
}""" % STORE

# Every visible box that really scrolls and shows a bar: where its bars are, and the standard properties that would
# switch the themed bars off.
BOXES = """() => {
  const out = []
  const root = document.scrollingElement
  for (const e of [root, ...document.querySelectorAll('body *')]) {
    const s = getComputedStyle(e), page = e === root, r = e.getBoundingClientRect()
    const box = page ? { l: 0, t: 0, r: innerWidth, b: innerHeight } : { l: r.left + e.clientLeft, t: r.top + e.clientTop, r: r.right - parseFloat(s.borderRightWidth), b: r.bottom - parseFloat(s.borderBottomWidth) }
    const barW = Math.round(box.r - box.l - e.clientWidth), barH = Math.round(box.b - box.t - e.clientHeight)
    const v = e.scrollHeight > e.clientHeight && (page || /auto|scroll/.test(s.overflowY)) && barW > 0
    const h = e.scrollWidth > e.clientWidth && (page || /auto|scroll/.test(s.overflowX)) && barH > 0
    if (!v && !h) continue
    if (!page && (r.bottom < 0 || r.top > innerHeight || !r.width)) continue
    out.push({ name: page ? 'page' : e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0], v, h, barW, barH, box,
      std: s.scrollbarWidth + '/' + s.scrollbarColor, top: e.scrollTop / e.scrollHeight, len: e.clientHeight / e.scrollHeight, left: e.scrollLeft / e.scrollWidth, lenX: e.clientWidth / e.scrollWidth })
  }
  return out
}"""
COLOURS = """() => { const p = document.createElement('i'); document.body.append(p)
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const px = (c) => { p.style.backgroundColor = c; cv.clearRect(0, 0, 1, 1); cv.fillStyle = getComputedStyle(p).backgroundColor; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const r = { thumb: px('var(--scroll-thumb)'), hover: px('var(--scroll-thumb-hover)'), bg: px('var(--bg)'), surface: px('var(--surface)') }; p.remove(); return r }"""
# pixels of a screenshot at the given points
PIXELS = """async ({ png, pts }) => { const im = new Image(); im.src = 'data:image/png;base64,' + png; await im.decode()
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0)
  return pts.map(([a, b]) => [...x.getImageData(Math.round(a), Math.round(b), 1, 1).data].slice(0, 3)) }"""


def near(a, b): return all(abs(x - y) <= 6 for x, y in zip(a, b))


def lum(c):
    f = [(v / 255 / 12.92) if v / 255 <= .03928 else ((v / 255 + .055) / 1.055) ** 2.4 for v in c]
    return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]


def contrast(a, b):
    x, y = sorted((lum(a), lum(b)), reverse=True)
    return (x + .05) / (y + .05)


def verify(pg, name, shot=True, want=()):
    col, boxes = pg.evaluate(COLOURS), pg.evaluate(BOXES)
    png = pg.screenshot(path=os.path.join(OUT, f's-{name}.png') if shot else None)
    pts = []
    for b in boxes:
        x0, y0, x1, y1 = b['box']['l'], b['box']['t'], b['box']['r'], b['box']['b']
        if b['v']:
            track = y1 - y0 - (b['barH'] if b['h'] else 0)
            pts.append((b, 'v', x1 - b['barW'] / 2, y0 + track * (b['top'] + b['len'] / 2)))
        if b['h']:
            track = x1 - x0 - (b['barW'] if b['v'] else 0)
            pts.append((b, 'h', x0 + track * (b['left'] + b['lenX'] / 2), y1 - b['barH'] / 2))
    vp = pg.viewport_size
    pts = [p for p in pts if 0 <= p[2] < vp['width'] and 0 <= p[3] < vp['height']]
    # a bar scrolled out of its parent block or covered by something is not on the screen (over the page's own bar
    # elementFromPoint finds nothing)
    on = pg.evaluate("(a) => a.map(([x, y, n]) => { const e = document.elementFromPoint(x, y); return n === 'page' || (!!e && e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0] === n) })",
                     [[p[2], p[3], p[0]['name']] for p in pts])
    pts = [p for p, o in zip(pts, on) if o]
    got = pg.evaluate(PIXELS, {'png': base64.b64encode(png).decode(), 'pts': [[p[2], p[3]] for p in pts]})
    bad = [f"{b['name']}:{axis} {px}" for (b, axis, _, _), px in zip(pts, got) if not near(px, col['thumb'])]
    bad += [f"{b['name']} {b['std']}" for b in boxes if b['std'] != 'auto/auto']
    bad += [f"{b['name']} bar {b['barW']}x{b['barH']}" for b in boxes if (b['v'] and b['barW'] != 10) or (b['h'] and b['barH'] != 10)]
    names = {p[0]['name'] for p in pts}
    bad += [f'no {w} bar on the screen' for w in want if not any(w in n for n in names)]
    c = min(contrast(col['thumb'], col['bg']), contrast(col['thumb'], col['surface']))
    if c < 3: bad.append(f'thumb contrast {c:.2f}')
    check(not bad, f'{name}: {len(pts)} bars in the theme colour {col["thumb"]}, contrast {c:.1f} {bad or ""}')
    return col


with sync_playwright() as p:
    # Playwright hides scrollbars in headless Chrome by default
    b = p.chromium.launch(channel='chrome', ignore_default_args=['--hide-scrollbars'])
    ctx = b.new_context(viewport={'width': 1440, 'height': 800})
    ctx.set_default_timeout(10000)
    ctx.route(re.compile(r'fonts\.(googleapis|gstatic)\.com'), lambda r: r.abort())
    pg = ctx.new_page()
    pg.goto(BASE + '#/login'); pg.wait_for_selector('input[type=email]')
    pg.locator('input[type=email]').fill(EMAIL); pg.locator('input[type=password]').fill('secret123')
    pg.get_by_role('button', name='Войти', exact=True).click()
    pg.wait_for_url(lambda u: '/login' not in u, timeout=10000)
    pg.goto(BASE + '#/worlds')
    pg.get_by_role('button', name='Новый мир').first.click()
    pg.locator('.modal input[placeholder="Название мира"]').fill('Мир скроллов ' + RUN)
    pg.locator('.modal button[type=submit]').click()
    pg.wait_for_selector('.db-grid', timeout=20000)
    pg.evaluate(SEED)
    pg.wait_for_selector('.db-block.fixed', timeout=10000); pg.wait_for_timeout(500)
    WANT = ['page', 'sidebar', 'db-body', 'pre']

    print('== the reader\'s own themes')
    for t in ['light', 'dark']:
        pg.evaluate(f"(t) => {{ {STORE}.get('session').theme = t }}", t); pg.wait_for_timeout(250)
        verify(pg, t, want=WANT)
    pg.evaluate(f"() => {{ {STORE}.get('session').theme = 'auto' }}")
    for s in ['dark', 'light']:
        pg.emulate_media(color_scheme=s); pg.wait_for_timeout(250)
        verify(pg, f'auto-{s}', want=WANT)

    print(f'== world themes ({len(THEMES)})')
    check(len(THEMES) == 18, '18 themes found in designs.ts')
    seen = {}
    for t in THEMES:
        pg.evaluate(f"(t) => {STORE}.get('world').updateSettings({{ theme: t }})", t)
        pg.wait_for_function("(t) => document.documentElement.dataset.wtheme === t", arg=t, timeout=5000); pg.wait_for_timeout(250)
        seen[t] = tuple(verify(pg, t, want=WANT)['thumb'])
    check(len(set(seen.values())) == len(THEMES), 'every theme has its own thumb colour')

    print('== hover')
    box = next(x for x in pg.evaluate(BOXES) if 'sidebar' in x['name'])
    x, y = box['box']['r'] - 5, box['box']['t'] + 30
    pg.mouse.move(x, y); pg.wait_for_timeout(200)
    px = pg.evaluate(PIXELS, {'png': base64.b64encode(pg.screenshot()).decode(), 'pts': [[x, y]]})[0]
    hover = pg.evaluate(COLOURS)['hover']
    check(near(px, hover), f'the thumb under the mouse takes the accent colour ({px} ~ {hover})')
    b.close()

print('\nFAILED:' if FAILS else '\nALL OK', *FAILS, sep='\n  ')
sys.exit(1 if FAILS else 0)
