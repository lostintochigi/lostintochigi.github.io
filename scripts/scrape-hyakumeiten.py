#!/usr/bin/env python3
"""Scrape the Tabelog 百名店 (Hyakumeiten) lists and each shop's facts.

Standard library only, so it runs on any machine with Python 3.9+.

    python3 scripts/scrape-hyakumeiten.py --out data/hyakumeiten/raw [--workers 4] [--rate 2.5] [--only ramen_tokyo]

Writes to --out:
  lists.json      every list (genre/area), its dates and notes, and its shops in page order
  shops.jsonl     one line per shop from the Japanese page (name, address, coordinates, genre, hours, awards...)
  shops_en.jsonl  one line per shop from the English page (English name, area, genre, hours)
  errors.log      failed fetches (re-run to retry them; finished shops are skipped)

Only facts are kept: no ratings, reviews or photos. Requests are rate-limited across all workers, and the
script stops if Tabelog answers 403/429 repeatedly.
"""
import argparse
import html
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = 'https://award.tabelog.com'
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'


class Limiter:
    def __init__(self, rate):
        self.gap = 1.0 / rate
        self.next = 0.0
        self.lock = threading.Lock()

    def wait(self):
        with self.lock:
            now = time.monotonic()
            t = max(now, self.next)
            self.next = t + self.gap
        if t > now:
            time.sleep(t - now)


class Blocked(Exception):
    pass


limiter = None
block_count = 0
block_lock = threading.Lock()


def fetch(url, tries=4):
    global block_count
    for attempt in range(tries):
        limiter.wait()
        req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8'})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                with block_lock:
                    block_count = 0
                return r.read().decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (403, 429):
                with block_lock:
                    block_count += 1
                    if block_count >= 8:
                        raise Blocked(f'HTTP {e.code} repeatedly, stopping')
                time.sleep(60 * (attempt + 1))
            else:
                time.sleep(5 * (attempt + 1))
        except Exception:
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f'failed after {tries} tries')


def text(fragment):
    s = re.sub(r'<br\s*/?>', '\n', fragment or '')
    s = re.sub(r'<(script|style)\b.*?</\1>', '', s, flags=re.S)
    s = re.sub(r'<[^>]+>', ' ', s)
    s = html.unescape(s)
    s = re.sub(r'[ \t\u3000]+', ' ', s)
    s = re.sub(r' *\n[ \n]*', '\n', s)
    return s.strip()


def ld_restaurant(h):
    for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', h, re.S):
        try:
            d = json.loads(m.group(1))
        except Exception:
            continue
        if isinstance(d, dict) and d.get('@type') == 'Restaurant':
            return d
    return {}


def info_table(h):
    rows = {}
    for m in re.finditer(r'<th[^>]*>\s*(.*?)\s*</th>\s*<td[^>]*>(.*?)</td>', h, re.S):
        k = text(m.group(1))
        if k and k not in rows:
            rows[k] = m.group(2)
    return rows


def closed_flags(h):
    a = h.find('rdheader-title-data')
    b = h.find('rdheader-info-data')
    head = text(h[a:b]) if a > 0 and b > a else ''
    return sorted({w for w in ('閉店', '休業', '移転', 'Closed', 'Temporarily closed', 'Relocated') if w in head})


def status_alert(h):
    """Tabelog's warning banner (closed, on hold, moved...) and the new page's URL if it moved."""
    m = re.search(r'<div class="c-alert[^"]*rst-status-alert">(.*?)</div>', h, re.S)
    if not m:
        return '', ''
    moved = re.search(r'href="(https://tabelog\.com/(?:en/)?[a-z]+/A\d+/A\d+/\d+/)"', m.group(1))
    return text(m.group(1)), moved.group(1) if moved else ''


# ---------- lists ----------

def year_links(h):
    """(slug, year) pairs of other lists this page links to."""
    return set((s, int(y)) for s, y in re.findall(r'href="(?:https://award\.tabelog\.com)?/hyakumeiten/([a-z_]+)/(\d{4})/?"', h))


def parse_list_old(slug, year, h):
    """Layout used up to about 2021: <li class="rstlist__item">."""
    title = re.search(r'<title>(.*?)</title>', h, re.S)
    sel = re.search(r'選出基準日：\s*([^<]+)', h)
    rel = re.search(r'発表日：\s*([^<]+)', h)
    items = []
    for m in re.finditer(r'<li class="rstlist__item">(.*?)</li>', h, re.S):
        blk = m.group(1)
        href = re.search(r'href="(https://tabelog\.com/[^"]+?/(\d+)/)"', blk)
        if not href:
            continue
        name = re.search(r'rstlist__name">(.*?)</div>', blk, re.S)
        pref = re.search(r'rstlist__prefecture">(.*?)</div>', blk, re.S)
        area = re.search(r'rstlist__area">(.*?)</div>', blk, re.S)
        items.append({
            'id': href.group(2),
            'url': href.group(1),
            'name': text(name.group(1)) if name else '',
            'area': ' '.join(x for x in (text(pref.group(1)) if pref else '', text(area.group(1)) if area else '') if x),
            'holiday': '',
            'new': 'rstlist__new' in blk or '初選出' in blk,
        })
    return {
        'slug': slug,
        'year': year,
        'title': text(title.group(1)) if title else '',
        'released': rel.group(1).strip() if rel else '',
        'selectionDate': sel.group(1).strip() if sel else '',
        'notes': [],
        'areaAbout': '',
        'shops': items,
    }


def parse_list_2018(slug, year, h):
    """Layout used around 2018-2019: facts in data-* attributes of .hyakumeiten-rstlist__item.
    The attributes also carry review excerpts and scores; those are not kept."""
    title = re.search(r'<title>(.*?)</title>', h, re.S)
    sel = re.search(r'選出基準日：\s*([^<]+)', h)
    rel = re.search(r'発表日：\s*([^<]+)', h)
    items = []
    for m in re.finditer(r'<li class="hyakumeiten-rstlist__item">\s*<div ([^>]*)>(.*?)</li>', h, re.S):
        attrs = dict((k, html.unescape(v)) for k, v in re.findall(r'data-([a-z-]+)="([^"]*)"', m.group(1)))
        if not attrs.get('rst-id') or not attrs.get('url'):
            continue
        items.append({
            'id': attrs['rst-id'],
            'url': attrs['url'],
            'name': attrs.get('name', '').strip(),
            'area': ' '.join(x for x in (attrs.get('prefecture', ''), attrs.get('near-station', '') or attrs.get('area', '')) if x),
            'holiday': attrs.get('holiday', '').strip(),
            'new': '初選出' in m.group(2),
        })
    return {
        'slug': slug,
        'year': year,
        'title': text(title.group(1)) if title else '',
        'released': rel.group(1).strip() if rel else '',
        'selectionDate': sel.group(1).strip() if sel else '',
        'notes': [],
        'areaAbout': '',
        'shops': items,
    }


def parse_list_2019(slug, year, h):
    """Layout used around 2019: <a class="list-shop__link-page"> with name and area."""
    title = re.search(r'<title>(.*?)</title>', h, re.S)
    sel = re.search(r'選出基準日：\s*([^<]+)', h)
    items, seen = [], set()
    for m in re.finditer(r'<a class="list-shop__link-page" href="(https://tabelog\.com/[^"]+?/(\d+)/)"[^>]*>\s*'
                         r'<p class="list-shop__name">(.*?)</p>\s*<p class="list-shop__area">(.*?)</p>', h, re.S):
        if m.group(2) in seen:
            continue
        seen.add(m.group(2))
        items.append({'id': m.group(2), 'url': m.group(1), 'name': text(m.group(3)),
                      'area': text(m.group(4)).replace(' / ', ' '), 'holiday': '', 'new': False})
    return {'slug': slug, 'year': year, 'title': text(title.group(1)) if title else '', 'released': '',
            'selectionDate': sel.group(1).strip() if sel else '', 'notes': [], 'areaAbout': '', 'shops': items}


def parse_list(slug, h, year_hint=None):
    if 'hyakumeiten-shop__item' not in h:
        if 'list-shop__link-page' in h:
            return parse_list_2019(slug, year_hint, h)
        if 'hyakumeiten-rstlist__item' in h:
            return parse_list_2018(slug, year_hint, h)
        if 'rstlist__item' in h:
            return parse_list_old(slug, year_hint, h)
    year = re.search(r'hyakumeiten_%s_(\d{4})_' % re.escape(slug), h)
    title = re.search(r'<title>(.*?)</title>', h, re.S)
    rel = re.search(r'発表日：\s*([^<]+)', h)
    sel = re.search(r'選出基準日：\s*([^<]+)', h)
    notes = [text(x) for x in re.findall(r'<li class="hyakumeiten-shop__notice[^"]*-item">(.*?)</li>', h, re.S)]
    about = re.search(r'<div class="hyakumeiten-shop__area-about">(.*?)</div>', h, re.S)
    items = []
    for m in re.finditer(r'<div class="hyakumeiten-shop__item">(.*?)hyakumeiten-shop__btn', h, re.S):
        blk = m.group(1)
        href = re.search(r'href="(https://tabelog\.com/[^"]+?/(\d+)/)"', blk)
        if not href:
            continue
        name = re.search(r'hyakumeiten-shop__name">(.*?)</div>', blk, re.S)
        area = re.search(r'hyakumeiten-shop__area">(.*?)</div>', blk, re.S)
        hol = re.search(r'hyakumeiten-shop__holiday">(.*?)</div>', blk, re.S)
        items.append({
            'id': href.group(2),
            'url': href.group(1),
            'name': text(name.group(1)) if name else '',
            'area': text(area.group(1)) if area else '',
            'holiday': text(hol.group(1)) if hol else '',
            'new': 'hyakumeiten-shop__new' in blk,
        })
    return {
        'slug': slug,
        'year': int(year.group(1)) if year else year_hint,
        'title': text(title.group(1)) if title else '',
        'released': rel.group(1).strip() if rel else '',
        'selectionDate': sel.group(1).strip() if sel else '',
        'notes': notes,
        'areaAbout': text(about.group(1)) if about else '',
        'shops': items,
    }


# ---------- shops ----------

def parse_shop_ja(sid, url, h):
    ld = ld_restaurant(h)
    t = info_table(h)
    addr = ld.get('address') or {}
    geo = ld.get('geo') or {}
    awards = []
    for m in re.finditer(r'href="https://award\.tabelog\.com/([a-z_]+)/([a-z_]+)/(\d{4})/?"[^>]*>(.*?)</a>', t.get('受賞・選出歴', ''), re.S):
        awards.append({'award': m.group(1), 'list': m.group(2), 'year': int(m.group(3)), 'label': text(m.group(4))})
    addr_td = t.get('住所', '')
    addr_td = re.split(r'<p class="rstinfo-table__address-note|<div class="rstinfo-table__map', addr_td)[0]
    alert, moved = status_alert(h)
    return {
        'id': sid,
        'url': url,
        'name': text(t.get('店名')) or ld.get('name', ''),
        'genre': text(t.get('ジャンル')),
        'address': text(addr_td).replace('\n', ' '),
        'region': addr.get('addressRegion', ''),
        'locality': addr.get('addressLocality', ''),
        'street': addr.get('streetAddress', ''),
        'postalCode': addr.get('postalCode', ''),
        'lat': geo.get('latitude'),
        'lng': geo.get('longitude'),
        'priceRange': ld.get('priceRange', ''),
        'budget': text(t.get('予算')),
        'access': text(t.get('交通手段')),
        'hours': text(t.get('営業時間')),
        'opened': text(t.get('オープン日')),
        'awards': awards,
        'flags': closed_flags(h),
        'statusAlert': alert,
        'movedTo': moved,
    }


def parse_shop_en(sid, url, h):
    ld = ld_restaurant(h)
    t = info_table(h)
    addr = ld.get('address') or {}
    return {
        'id': sid,
        'url': url,
        'name': text(t.get('Restaurant name')) or ld.get('name', ''),
        'genre': text(t.get('Categories')),
        'locality': addr.get('addressLocality', ''),
        'region': addr.get('addressRegion', ''),
        'address': text(t.get('Address')).replace('\n', ' '),
        'access': text(t.get('Transportation')),
        'hours': text(t.get('Business hours')),
        'flags': closed_flags(h),
    }


def done_ids(path):
    ids = set()
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            for line in f:
                try:
                    ids.add(json.loads(line)['id'])
                except Exception:
                    pass
    return ids


def main():
    global limiter
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='data/hyakumeiten/raw')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--rate', type=float, default=2.5, help='max requests per second, all workers together')
    ap.add_argument('--only', help='comma-separated list slugs (default: every list on the index page)')
    ap.add_argument('--no-en', action='store_true', help='skip the English pages')
    ap.add_argument('--refresh-lists', action='store_true')
    ap.add_argument('--history', action='store_true', help='also scrape every past edition of every list (writes history.json)')
    ap.add_argument('--first-year', type=int, default=2017)
    ap.add_argument('--recheck-flagged', action='store_true',
                    help='re-fetch shops whose page had a status banner (closed/moved) and, if moved, the new page; '
                         'appends updated records to shops.jsonl (the build keeps the last record per id)')
    a = ap.parse_args()
    limiter = Limiter(a.rate)
    os.makedirs(a.out, exist_ok=True)
    log = open(os.path.join(a.out, 'errors.log'), 'a', encoding='utf-8')

    def say(*x):
        print(time.strftime('%H:%M:%S'), *x, flush=True)

    if a.recheck_flagged:
        path = os.path.join(a.out, 'shops.jsonl')
        last = {}
        for line in open(path, encoding='utf-8'):
            r = json.loads(line)
            last[r['id']] = r
        todo = [r for r in last.values()
                if (r.get('flags') and 'statusAlert' not in r) or (r.get('movedTo') and 'moved' not in r)]
        say(f'{len(todo)} flagged shops to re-check')
        with open(path, 'a', encoding='utf-8') as out:
            for r in todo:
                rec = parse_shop_ja(r['id'], r['url'], fetch(r['url']) or '')
                if rec['movedTo']:
                    h2 = fetch(rec['movedTo'])
                    if h2:
                        m = parse_shop_ja(rec['movedTo'].rstrip('/').split('/')[-1], rec['movedTo'], h2)
                        rec['moved'] = {k: m[k] for k in ('id', 'url', 'name', 'address', 'region', 'locality', 'lat', 'lng',
                                                          'hours', 'access', 'flags', 'statusAlert')}
                out.write(json.dumps(rec, ensure_ascii=False) + '\n')
                say(r['name'], '|', rec['statusAlert'][:60], '|', rec['movedTo'])
        return

    # 1. lists
    lists_path = os.path.join(a.out, 'lists.json')
    lists = {}
    if os.path.exists(lists_path) and not a.refresh_lists:
        lists = {l['slug']: l for l in json.load(open(lists_path, encoding='utf-8'))}
    index = fetch(BASE + '/hyakumeiten')
    slugs = []
    for s in re.findall(r'href="/hyakumeiten/([a-z_]+)"', index):
        if s not in slugs:
            slugs.append(s)
    if a.only:
        slugs = [s for s in a.only.split(',') if s]
    say(f'{len(slugs)} lists')
    for s in slugs:
        if s in lists and lists[s]['shops']:
            continue
        h = fetch(f'{BASE}/hyakumeiten/{s}')
        lists[s] = parse_list(s, h or '')
        say(f'list {s}: {len(lists[s]["shops"])} shops, {lists[s]["year"]}')
        if len(lists[s]['shops']) == 0:
            log.write(f'list {s}: no shops parsed\n')
        json.dump([lists[x] for x in slugs if x in lists], open(lists_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    # 1b. past editions (--history): every (list, year) back to FIRST_YEAR
    history = []
    if a.history:
        hist_path = os.path.join(a.out, 'history.json')
        saved = json.load(open(hist_path, encoding='utf-8')) if os.path.exists(hist_path) else {'lists': [], 'absent': []}
        got = {(l['slug'], l['year']): l for l in saved['lists']}
        absent = set(tuple(x) for x in saved['absent'])
        current = {(s, lists[s]['year']) for s in slugs}
        last_year = max(l['year'] for l in lists.values() if l['year'])
        todo = set()
        for y in range(a.first_year, last_year + 1):
            todo.add(('ramen_tokyo', y))
            for s in slugs:
                if y < (lists[s]['year'] or 0):
                    todo.add((s, y))
        for line in open(os.path.join(a.out, 'shops.jsonl'), encoding='utf-8'):
            for aw in json.loads(line).get('awards', []):
                if aw['award'] == 'hyakumeiten':
                    todo.add((aw['list'], aw['year']))
        seen = set()

        def save_hist():
            json.dump({'lists': sorted(got.values(), key=lambda l: (l['slug'], l['year'])), 'absent': sorted(absent)},
                      open(hist_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

        def probe(key):
            s, y = key
            h = fetch(f'{BASE}/hyakumeiten/{s}/{y}')
            return key, h

        while True:
            batch = [k for k in todo - seen - current if k not in absent and k not in got]
            seen |= set(batch)
            if not batch:
                break
            say(f'history: probing {len(batch)} list pages')
            with ThreadPoolExecutor(a.workers) as ex:
                for f in as_completed([ex.submit(probe, k) for k in batch]):
                    try:
                        (s, y), h = f.result()
                    except Blocked as e:
                        save_hist()
                        say('BLOCKED:', e)
                        sys.exit(2)
                    except Exception as e:
                        log.write(f'history list: {e}\n')
                        continue
                    if not h:
                        absent.add((s, y))
                        continue
                    for k in year_links(h):
                        if k[1] >= a.first_year:
                            todo.add(k)
                    l = parse_list(s, h, y)
                    if l['shops']:
                        l['year'] = y
                        got[(s, y)] = l
                    else:
                        # The page exists but no layout we know matched: report it, probe again next run.
                        log.write(f'history list {s}/{y}: page found but no shops parsed\n')
                        say(f'history: {s}/{y} has an unknown layout')
            save_hist()
        history = list(got.values())
        say(f'history: {len(history)} past lists, {sum(len(l["shops"]) for l in history)} entries')

    # 2. shops
    shops = {}
    for s in slugs:
        for it in lists[s]['shops']:
            shops.setdefault(it['id'], it['url'])
    for l in history:
        for it in l['shops']:
            shops.setdefault(it['id'], it['url'])
    jobs = []
    for fname, lang in (('shops.jsonl', 'ja'), ('shops_en.jsonl', 'en')):
        if lang == 'en' and a.no_en:
            continue
        have = done_ids(os.path.join(a.out, fname))
        for sid, url in shops.items():
            if sid not in have:
                jobs.append((lang, sid, url))
    say(f'{len(shops)} unique shops, {len(jobs)} pages to fetch')

    outs = {'ja': open(os.path.join(a.out, 'shops.jsonl'), 'a', encoding='utf-8'),
            'en': open(os.path.join(a.out, 'shops_en.jsonl'), 'a', encoding='utf-8')}
    wlock = threading.Lock()

    def work(job):
        lang, sid, url = job
        u = url if lang == 'ja' else url.replace('https://tabelog.com/', 'https://tabelog.com/en/', 1)
        h = fetch(u)
        if h is None:
            rec = {'id': sid, 'url': u, 'missing': True}
        else:
            rec = (parse_shop_ja if lang == 'ja' else parse_shop_en)(sid, u, h)
            if lang == 'ja' and rec['lat'] is None:
                raise RuntimeError('no coordinates on page')
        with wlock:
            outs[lang].write(json.dumps(rec, ensure_ascii=False) + '\n')
            outs[lang].flush()

    n = 0
    stop = False
    with ThreadPoolExecutor(a.workers) as ex:
        futs = {ex.submit(work, j): j for j in jobs}
        for f in as_completed(futs):
            n += 1
            try:
                f.result()
            except Blocked as e:
                say('BLOCKED:', e)
                stop = True
                for g in futs:
                    g.cancel()
                break
            except Exception as e:
                log.write(f'{futs[f]}: {e}\n')
                log.flush()
            if n % 200 == 0:
                say(f'{n}/{len(jobs)}')
    say('stopped early (blocked); re-run later to resume' if stop else f'done: {n} pages')
    sys.exit(2 if stop else 0)


if __name__ == '__main__':
    main()
