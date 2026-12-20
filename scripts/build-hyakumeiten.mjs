// Builds the Tabelog Hyakumeiten map data from the scrape in data/hyakumeiten/raw
// (scripts/scrape-hyakumeiten.py). Writes public/data/hyakumeiten/<genre>.json and
// data/hyakumeiten-report.md.
//
//   npm run data:hyakumeiten
//
// Only facts are published (name, address, coordinates, hours, budget, award years) with a
// link back to each Tabelog page: no ratings, reviews or photos.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RAW = path.join(ROOT, 'data/hyakumeiten/raw')
const OUT_DIR = path.join(ROOT, 'public/data/hyakumeiten')
const REPORT = path.join(ROOT, 'data/hyakumeiten-report.md')
const OVERRIDES = path.join(ROOT, 'data/hyakumeiten-overrides.json')
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/hyakumeiten-genres.json'), 'utf8'))

const PREFS = {
    北海道: 'Hokkaido', 青森県: 'Aomori', 岩手県: 'Iwate', 宮城県: 'Miyagi', 秋田県: 'Akita', 山形県: 'Yamagata', 福島県: 'Fukushima',
    茨城県: 'Ibaraki', 栃木県: 'Tochigi', 群馬県: 'Gunma', 埼玉県: 'Saitama', 千葉県: 'Chiba', 東京都: 'Tokyo', 神奈川県: 'Kanagawa',
    新潟県: 'Niigata', 富山県: 'Toyama', 石川県: 'Ishikawa', 福井県: 'Fukui', 山梨県: 'Yamanashi', 長野県: 'Nagano', 岐阜県: 'Gifu',
    静岡県: 'Shizuoka', 愛知県: 'Aichi', 三重県: 'Mie', 滋賀県: 'Shiga', 京都府: 'Kyoto', 大阪府: 'Osaka', 兵庫県: 'Hyogo', 奈良県: 'Nara',
    和歌山県: 'Wakayama', 鳥取県: 'Tottori', 島根県: 'Shimane', 岡山県: 'Okayama', 広島県: 'Hiroshima', 山口県: 'Yamaguchi',
    徳島県: 'Tokushima', 香川県: 'Kagawa', 愛媛県: 'Ehime', 高知県: 'Kochi', 福岡県: 'Fukuoka', 佐賀県: 'Saga', 長崎県: 'Nagasaki',
    熊本県: 'Kumamoto', 大分県: 'Oita', 宮崎県: 'Miyazaki', 鹿児島県: 'Kagoshima', 沖縄県: 'Okinawa',
}
const PREF_ORDER = Object.values(PREFS)

const readJsonl = (f) =>
    fs.existsSync(f)
        ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
        : []
// Last record per id wins (the scraper's --recheck-flagged appends updates).
const byId = (rows) => new Map(rows.map((r) => [r.id, r]))

// ---------- hours ----------
// Tabelog's Japanese hours text: day groups ("火・水・金") each followed by time spans
// ("11:00 - 14:30", "18:00 - 翌02:00") or 定休日, then free-text notes.
const DAY = { 日: 0, 月: 1, 火: 2, 水: 3, 木: 4, 金: 5, 土: 6 }
const DAY_LINE = /^(月|火|水|木|金|土|日|祝日|祝前日|祝後日)(・(月|火|水|木|金|土|日|祝日|祝前日|祝後日))*$/
const TIME_LINE = /^(\d{1,2}):(\d{2})\s*-\s*(翌)?(\d{1,2}):(\d{2})$/
const BOILERPLATE = /営業時間・定休日は変更となる場合|更新[)）]?$|^お店が更新|^■\s*(営業時間|定休日)$|^【(営業時間|定休日)】$/

export function parseJaHours(text) {
    if (!text) return { week: null, note: '' }
    if (/^24時間営業/.test(text.trim()) && !/定休日\n(?!無休|なし)/.test(text)) return { week: Array.from({ length: 7 }, () => [[0, 1440]]), note: '' }
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
    const week = Array(7).fill(null)
    let days = null
    let gotTime = false
    let i = 0
    for (; i < lines.length; i++) {
        const l = lines[i]
        if (DAY_LINE.test(l)) {
            days = l.split('・').filter((t) => t in DAY).map((t) => DAY[t])
            continue
        }
        const t = l.match(TIME_LINE)
        if (t) {
            if (!days) days = [0, 1, 2, 3, 4, 5, 6]
            const open = +t[1] * 60 + +t[2]
            let close = +t[4] * 60 + +t[5] + (t[3] ? 1440 : 0)
            if (close <= open) close += 1440
            if (open < 1440 && close <= 2880) {
                for (const d of days) (week[d] = week[d] || []).push([open, close])
                gotTime = true
            }
            continue
        }
        if (l === '定休日' && days) {
            for (const d of days) if (!week[d]) week[d] = []
            continue
        }
        if (/^L\.O\./.test(l)) continue
        break
    }
    const note = lines
        .slice(i)
        .filter((l) => !BOILERPLATE.test(l))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    for (const spans of week) spans?.sort((a, b) => a[0] - b[0])
    const free = gotTime ? null : parseFreeHours(text)
    const max = gotTime ? 240 : 500
    return {
        week: gotTime ? week : free?.week || null,
        free: !!free,
        note: note.length > max ? note.slice(0, max - 1) + '…' : note,
    }
}

// ---------- free-text hours ----------
// Shops that write their hours by hand ("■ 営業時間\n[月～土]\n11:00～売り切れ次第終了\n■ 定休日\n日曜日").
// Spans are [open, close]; close is null when only a start time is given ("11:00～", "18:00一斉スタート").
// Returns { week, free: true } or null when no time could be read.
const DAY_CHARS = '月火水木金土日'
const DAY_SPEC = new RegExp(
    `^[\\[【(<＜]?\\s*((?:[${DAY_CHARS}](?:曜日?)?|平日|週末|祝前日|祝後日|祝日|祝|祭日|[・、,.･～&＋+\\s])+)[\\]】)>＞]?`
)
const SKIP_LINE = /繁忙期|予約は|予約受付|電話|問い?合わせ|整理券|退店|入店|モーニング|朝食|年末|年始|\d+月[～、：:]|\d+月\s*\d|貼り紙|メンテナンス|配り|お知らせ|キャンセル/
const LO = /[（(]?\s*(?:フード)?(?:L\.?\s*O\.?|LO|ラストオーダー|ラスト)[^)）]*[)）]?/gi

function daysOf(spec) {
    const s = spec.replace(/曜日?/g, '').replace(/祝前日|祝後日|祝日|祝|祭日/g, ' ')
    const out = new Set()
    if (/平日/.test(spec)) [1, 2, 3, 4, 5].forEach((d) => out.add(d))
    if (/週末/.test(spec)) [0, 6].forEach((d) => out.add(d))
    const order = [1, 2, 3, 4, 5, 6, 0]
    const re = new RegExp(`([${DAY_CHARS}])\\s*～\\s*([${DAY_CHARS}])`, 'g')
    let rest = s.replace(re, (_, a, b) => {
        let i = order.indexOf(DAY[a])
        const j = order.indexOf(DAY[b])
        for (let n = 0; n < 7; n++, i = (i + 1) % 7) {
            out.add(order[i])
            if (i === j) break
        }
        return ' '
    })
    for (const ch of rest.replace(/平日|週末/g, '')) if (ch in DAY) out.add(DAY[ch])
    return [...out]
}

function closedDaysOf(text) {
    const t = text
        .replace(/[（(][^)）]*[)）]/g, ' ')
        .replace(/第[\d・･,、]+[月火水木金土日]曜?日?/g, ' ')
        .replace(/隔週[月火水木金土日]曜?日?|祝日の[月火水木金土日]曜?日?|不定休[月火水木金土日]曜?日?/g, ' ')
        .replace(/\d+月/g, ' ')
    const out = new Set()
    for (const m of t.matchAll(/([月火水木金土日])曜/g)) out.add(DAY[m[1]])
    for (const m of t.matchAll(/(?:^|[、・･,\s])([月火水木金土日])(?=祝|[、・･,\s]|$)/g)) out.add(DAY[m[1]])
    return [...out]
}

export function parseFreeHours(text) {
    if (!text) return null
    const norm = text
        .normalize('NFKC')
        .replace(/[〜~―－−ｰ]/g, '～')
        .replace(/(\d{1,2}):(\d{2})\s*-\s*(?=\d)/g, '$1:$2～')
        .replace(/a\.m\.|p\.m\./gi, '')
        .replace(/(\d{1,2})時半/g, '$1:30')
        .replace(/(\d{1,2})時(\d{1,2})分?/g, '$1:$2')
        .replace(/(\d{1,2})時/g, '$1:00')
        .replace(/(?<![\d:])([012]?\d)([0-5]\d)(?=\s*～)/g, '$1:$2')
    const lines = norm.split('\n').map((l) => l.trim()).filter(Boolean)
    if (/^\s*24時間営業\s*$/m.test(text) || (/24時間営業/.test(text) && !/\d[:：]\d{2}/.test(text))) {
        return { week: Array.from({ length: 7 }, () => [[0, 1440]]), free: true }
    }
    const groups = [] // { days | null, spans }
    let holidayText = ''
    let section = 'hours'
    let cur = null
    for (let raw of lines) {
        const head = raw.match(/^[■◆【\[]?\s*(営業時間|定休日)\s*[】\]◆]?\s*[:：]?\s*(.*)$/)
        if (head) {
            section = head[1] === '定休日' ? 'holiday' : 'hours'
            cur = null
            raw = head[2]
            if (!raw) continue
        }
        if (BOILERPLATE.test(raw)) continue
        if (/が定休日|定休$/.test(raw)) {
            holidayText += ' ' + raw
            continue
        }
        if (section === 'holiday') {
            holidayText += ' ' + raw
            continue
        }
        if (raw.startsWith('※') || SKIP_LINE.test(raw)) continue
        let l = raw.replace(LO, ' ')
        const spec = l.match(DAY_SPEC)
        if (spec && /[月火水木金土日]|平日|週末/.test(spec[1]) && !/^\d/.test(l)) {
            const days = daysOf(spec[1])
            if (days.length) {
                cur = { days, spans: [] }
                groups.push(cur)
                l = l.slice(spec[0].length)
            }
        }
        const spans = []
        const re = /(\d{1,2}):(\d{2})\s*(?:～\s*(?:(翌|深夜)?(\d{1,2}):(\d{2}))?|(?=(?:\s*開錠)?\s*(?:一斉)?\s*スタート))/g
        for (const m of l.matchAll(re)) {
            const open = +m[1] * 60 + +m[2]
            if (open >= 1440) continue
            let close = m[4] != null ? +m[4] * 60 + +m[5] + (m[3] ? 1440 : 0) : null
            if (close != null && close <= open) close += 1440
            if (close != null && close > 2880) continue
            spans.push([open, close])
        }
        if (!spans.length) continue
        if (!cur) {
            cur = { days: null, spans: [] }
            groups.push(cur)
        }
        cur.spans.push(...spans)
    }
    const closed = closedDaysOf(holidayText)
    if (!groups.some((g) => g.spans.length)) return null
    const week = Array(7).fill(null)
    // Lines without days apply to every day; a day group ("[土・日] 11:00～") replaces them for its days.
    const touched = new Set()
    for (const g of [...groups.filter((x) => !x.days), ...groups.filter((x) => x.days)]) {
        if (!g.spans.length) continue
        for (const d of g.days || [0, 1, 2, 3, 4, 5, 6]) {
            const keep = g.days && touched.has(d)
            week[d] = [...(keep || !g.days ? week[d] || [] : []), ...g.spans]
            if (g.days) touched.add(d)
        }
    }
    for (const d of closed) week[d] = []
    for (let d = 0; d < 7; d++) week[d] = week[d] && mergeSpans(week[d])
    if (week.some((s) => s && s.length > 4)) return null
    return { week, free: true }
}

// Sort, drop duplicates and join overlapping spans; an open-ended start inside a span is dropped.
function mergeSpans(spans) {
    const s = [...spans].sort((a, b) => a[0] - b[0] || (a[1] ?? 1e9) - (b[1] ?? 1e9))
    const out = []
    for (const [o, c] of s) {
        const last = out[out.length - 1]
        if (last && last[1] != null && o <= last[1]) {
            if (c != null && c > last[1]) last[1] = c
            continue
        }
        if (last && last[0] === o && last[1] == null) {
            last[1] = c
            continue
        }
        out.push([o, c])
    }
    return out
}

// ---------- budget ----------
// "￥1,000～￥1,999" -> [1000, 1999]; "～￥999" -> [0, 999]; "￥30,000～" -> [30000, null]
function parseRange(s) {
    const m = (s || '').replace(/,/g, '').match(/^(?:[￥¥](\d+))?\s*[～~]\s*(?:[￥¥](\d+))?$/)
    if (!m || (!m[1] && !m[2])) return null
    return [m[1] ? +m[1] : 0, m[2] ? +m[2] : null]
}
function parseBudget(text) {
    const [dinner, lunch] = (text || '').split('\n').map(parseRange)
    return dinner || lunch ? { dinner: dinner || null, lunch: lunch || null } : null
}

// ---------- status ----------
function status(r) {
    const a = r.statusAlert || ''
    if (r.movedTo || /移転前/.test(a)) return { status: 'moved', note: 'Tabelog lists this as the old location; the shop has moved.' }
    if (/掲載保留|確認が出来ておらず/.test(a)) return { status: 'unconfirmed', note: "Tabelog can't confirm whether this shop is open (listing on hold)." }
    if (/閉店/.test(a)) return { status: 'closed', note: 'Tabelog reports this shop closed.' }
    if (/休業/.test(a)) return { status: 'paused', note: 'Tabelog reports this shop temporarily closed.' }
    if (!('statusAlert' in r)) {
        // Records from before the scraper saved the banner text.
        const f = r.flags || []
        if (f.length === 3) return { status: 'unconfirmed', note: "Tabelog can't confirm whether this shop is open (listing on hold)." }
        if (f.includes('移転')) return { status: 'moved', note: 'Tabelog lists this as the old location; the shop has moved.' }
        if (f.includes('閉店')) return { status: 'closed', note: 'Tabelog reports this shop closed.' }
        if (f.includes('休業')) return { status: 'paused', note: 'Tabelog reports this shop temporarily closed.' }
    }
    return { status: null, note: '' }
}

// Old list slugs that were renamed (pan -> bread).
const unalias = (slug) => {
    const [head, ...rest] = slug.split('_')
    const a = CONFIG.aliases?.[slug] || CONFIG.aliases?.[head]
    return a ? [a, ...(CONFIG.aliases[slug] ? [] : rest)].join('_') : slug
}
const genreOfList = (slug) => {
    const s = unalias(slug)
    let best = null
    for (const g of CONFIG.genres) if ((s === g.key || s.startsWith(g.key + '_')) && (!best || g.key.length > best.key.length)) best = g
    return best
}
const areaOfList = (slug, g) => unalias(slug).slice(g.key.length + 1).toUpperCase()
// English names on closed/moved pages carry the banner: "移転 Kuki Zen\nThis is information from before the relocation."
const cleanName = (n) => (n || '').split('\n')[0].replace(/^(移転|閉店|休業|掲載保留|改装)\s*/, '').trim()
const firstLine = (s) => (s || '').split('\n')[0].replace(/^-\s*/, '').trim()
const round = (x) => Math.round(x * 1e6) / 1e6
const jaDate = (s) => {
    const m = (s || '').match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null
}

function main() {
    const current = JSON.parse(fs.readFileSync(path.join(RAW, 'lists.json'), 'utf8'))
    const histFile = path.join(RAW, 'history.json')
    const past = fs.existsSync(histFile) ? JSON.parse(fs.readFileSync(histFile, 'utf8')).lists : []
    // Drop duplicate lists (an old slug and its renamed twin with the same shops).
    const seenLists = new Set()
    const lists = [...current, ...past].filter((l) => {
        const g = genreOfList(l.slug)
        const k = `${g?.key}|${l.year}|${l.shops.map((x) => x.id).sort().join(',')}`
        if (!g || !l.year || seenLists.has(k)) return false
        seenLists.add(k)
        return true
    })
    const unknown = [...new Set([...current, ...past].filter((l) => !genreOfList(l.slug)).map((l) => l.slug))]
    const ja = byId(readJsonl(path.join(RAW, 'shops.jsonl')))
    const en = byId(readJsonl(path.join(RAW, 'shops_en.jsonl')))
    const overrides = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')).overrides || {} : {}
    fs.mkdirSync(OUT_DIR, { recursive: true })

    const report = { genres: [], missing: [], noCoords: [], noHours: 0, partialHours: 0, total: 0, status: [], noEn: 0, unknown }
    const index = []
    const areaRank = (a) => {
        const i = Object.keys(CONFIG.areas).indexOf(a)
        return i < 0 ? 99 : i
    }

    for (const g of CONFIG.genres) {
        const gl = lists
            .filter((l) => genreOfList(l.slug)?.key === g.key)
            .sort((x, y) => y.year - x.year || areaRank(areaOfList(x.slug, g)) - areaRank(areaOfList(y.slug, g)))
        if (!gl.length) {
            report.genres.push({ g, n: 0, note: 'no lists scraped' })
            continue
        }
        const latestYear = gl[0].year
        const latest = gl.find((l) => l.title) || gl[0]
        const labelJa = (latest.title.match(/食べログ\s+(.+?)\s+(?:[A-Z]+\s+)?百名店/) || [])[1] || ''
        const shops = new Map()
        gl.forEach((l, li) => {
            for (const it of l.shops) {
                let s = shops.get(it.id)
                if (!s) shops.set(it.id, (s = { it, sel: [], newIn: [] }))
                s.sel.push(li)
                if (it.new) s.newIn.push(li)
                if (l.year === latestYear || !s.it.holiday) s.it = { ...s.it, holiday: it.holiday || s.it.holiday }
            }
        })
        const out = []
        for (const { it, sel, newIn } of shops.values()) {
            const r = ja.get(it.id)
            if (!r || r.missing) {
                report.missing.push({ g, it })
                continue
            }
            const e = en.get(it.id)
            const enOk = e && !e.missing
            if (!enOk) report.noEn++
            const st = status(r)
            const moved = st.status === 'moved' && r.moved && r.moved.lat != null ? r.moved : null
            const src = moved || r
            if (src.lat == null || src.lng == null) {
                report.noCoords.push({ g, it })
                continue
            }
            const { week, note, free } = parseJaHours(src.hours)
            if (!week) report.noHours++
            else if (week.some((d) => d === null)) report.partialHours++
            const years = [...new Set(sel.map((i) => gl[i].year))].sort((a, b) => b - a)
            const also = {}
            for (const a of r.awards || []) {
                const og = genreOfList(a.list)
                if (og && og.key !== g.key && (!also[og.key] || a.year > also[og.key])) also[og.key] = a.year
            }
            const shop = {
                id: it.id,
                url: moved ? moved.url : r.url,
                name: (enOk && cleanName(e.name)) || (moved ? moved.name : r.name),
                nameJa: moved ? moved.name : r.name,
                cuisine: (enOk && e.genre) || r.genre,
                cuisineJa: r.genre,
                address: src.address,
                prefecture: PREFS[src.region] || src.region,
                city: /^[-‐ー\s]*$/.test(src.locality || '') ? '' : src.locality,
                lat: round(src.lat),
                lng: round(src.lng),
                sel,
                newIn,
                years,
                current: years[0] === latestYear,
                holiday: it.holiday || null,
                week,
                ...(free ? { hoursFree: true } : {}),
                hoursNote: note || null,
                budget: parseBudget(r.budget),
                access: firstLine(enOk ? e.access : r.access) || null,
                opened: jaDate(r.opened),
                status: st.status,
                statusNote: moved ? `Moved. Showing the new location (${moved.name}).` : st.note || null,
                alsoIn: Object.entries(also)
                    .map(([k, y]) => ({ genre: k, year: y }))
                    .sort((a, b) => b.year - a.year),
                ...(overrides[it.id] || {}),
            }
            if (shop.status && shop.current) report.status.push({ g, s: shop })
            out.push(shop)
        }
        // Most-selected first, then most recent.
        out.sort((a, b) => b.current - a.current || b.years.length - a.years.length || b.years[0] - a.years[0] || a.id.localeCompare(b.id))
        const prefCount = {}
        for (const s of out) prefCount[s.prefecture] = (prefCount[s.prefecture] || 0) + 1
        const years = [...new Set(gl.map((l) => l.year))]
        const data = {
            genre: { key: g.key, label: g.label, labelJa },
            latestYear,
            years,
            lists: gl.map((l, li) => {
                const area = areaOfList(l.slug, g)
                return {
                    slug: l.slug,
                    area,
                    areaLabel: CONFIG.areas[area] || area,
                    year: l.year,
                    released: jaDate(l.released),
                    selectionDate: jaDate(l.selectionDate),
                    count: out.filter((s) => s.sel.includes(li)).length,
                    url: `https://award.tabelog.com/hyakumeiten/${l.slug}${l.year === latestYear && current.includes(l) ? '' : `/${l.year}`}`,
                }
            }),
            prefectures: PREF_ORDER.filter((p) => prefCount[p]).map((p) => ({ name: p, count: prefCount[p] })),
            shops: out,
            generated: new Date().toISOString(),
        }
        fs.writeFileSync(path.join(OUT_DIR, `${g.key}.json`), JSON.stringify(data))
        const latestAreas = data.lists.filter((l) => l.year === latestYear).map((l) => l.areaLabel)
        index.push({ key: g.key, label: g.label, labelJa, count: out.length, latestYear, firstYear: years[years.length - 1], editions: years.length, areas: latestAreas })
        report.genres.push({ g, n: out.length, lists: gl.length, years: `${years[years.length - 1]}–${latestYear}` })
        report.total += out.length
    }
    fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify({ genres: index, generated: new Date().toISOString() }))
    fs.writeFileSync(path.join(ROOT, 'src/data/hyakumeiten-index.json'), JSON.stringify(index, null, 1) + '\n')

    const L = [
        '# Tabelog Hyakumeiten data report',
        '',
        `Generated ${new Date().toISOString()} from data/hyakumeiten/raw (${ja.size} shop pages, ${en.size} English pages).`,
        '',
        `- Shops on maps (per genre, a shop in two genres counts twice): ${report.total}`,
        `- Not scraped yet / page missing: ${report.missing.length}`,
        `- No coordinates: ${report.noCoords.length}`,
        `- No machine-readable hours: ${report.noHours}; some days unknown: ${report.partialHours}`,
        `- No English page (Japanese name shown): ${report.noEn}`,
        '',
        '## Genres',
        '',
        '| Genre | Lists | Years | Shops |',
        '|---|---|---|---|',
        ...report.genres.map((x) => `| ${x.g.label} | ${x.lists || 0} | ${x.years || ''} | ${x.n}${x.note ? ` (${x.note})` : ''} |`),
        '',
        ...(report.unknown.length ? [`Unknown list slugs (add to aliases in src/data/hyakumeiten-genres.json): ${report.unknown.join(', ')}`, ''] : []),
        `## Status warnings on current lists (${report.status.length})`,
        '',
        ...report.status.map(({ g, s }) => `- ${g.label}: ${s.nameJa} (${s.id}) — ${s.status}: ${s.statusNote}`),
        '',
        `## Missing (${report.missing.length})`,
        '',
        ...report.missing.slice(0, 200).map(({ g, it }) => `- ${g.label}: ${it.name} ${it.url}`),
        '',
        `## No coordinates (${report.noCoords.length})`,
        '',
        ...report.noCoords.map(({ g, it }) => `- ${g.label}: ${it.name} ${it.url}`),
        '',
    ]
    fs.writeFileSync(REPORT, L.join('\n'))
    console.log(`${report.total} shops across ${index.length} genres; ${report.missing.length} missing, ${report.noCoords.length} without coordinates. See data/hyakumeiten-report.md`)
}

if (process.argv[1] && process.argv[1].endsWith("build-hyakumeiten.mjs")) main()
