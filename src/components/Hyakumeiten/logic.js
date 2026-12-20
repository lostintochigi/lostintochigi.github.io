// Pure filtering helpers for the Tabelog Hyakumeiten maps.
// Data shape: scripts/build-hyakumeiten.mjs. Each shop has `sel` (indexes into data.lists,
// one per list-year it was selected in) and `newIn` (the list-years where it was a first-time pick).

import { isOpenNow } from '../Michelin/hours'

export const DEFAULT_FILTERS = {
    year: 'latest', // 'latest' | 'all' | '2024' ...
    area: '', // list area key, e.g. TOKYO
    prefecture: '',
    openNow: false,
    firstOnly: false,
    budget: '', // max lower bound in yen
    hideClosed: true,
    search: '',
}

export const BUDGETS = [
    { value: '1000', label: 'Under ¥1,000' },
    { value: '3000', label: 'Under ¥3,000' },
    { value: '5000', label: 'Under ¥5,000' },
    { value: '10000', label: 'Under ¥10,000' },
    { value: '20000', label: 'Under ¥20,000' },
]

export const resolveYear = (f, data) => (f.year === 'latest' ? data.latestYear : f.year === 'all' ? null : Number(f.year))

// List indexes that count under the year/area filters.
export function activeLists(data, f) {
    const y = resolveYear(f, data)
    const set = new Set()
    data.lists.forEach((l, i) => {
        if ((y == null || l.year === y) && (!f.area || l.area === f.area)) set.add(i)
    })
    return set
}

const cheapest = (b) => {
    if (!b) return null
    const xs = [b.lunch, b.dinner].filter(Boolean).map((r) => r[0])
    return xs.length ? Math.min(...xs) : null
}

export const isGone = (s) => s.status === 'closed' || s.status === 'unconfirmed'

export function filterShops(data, f, now) {
    const lists = activeLists(data, f)
    const q = f.search.trim().toLowerCase()
    return data.shops.filter((s) => {
        if (!s.sel.some((i) => lists.has(i))) return false
        if (f.firstOnly && !s.newIn.some((i) => lists.has(i))) return false
        if (f.prefecture && s.prefecture !== f.prefecture) return false
        if (f.hideClosed && isGone(s)) return false
        if (f.openNow && !isOpenNow(s.week, now)) return false
        if (f.budget) {
            const c = cheapest(s.budget)
            if (c == null || c >= Number(f.budget)) return false
        }
        if (q) {
            const hay = `${s.name} ${s.nameJa} ${s.cuisine} ${s.cuisineJa} ${s.prefecture} ${s.city} ${s.address} ${s.access || ''}`.toLowerCase()
            if (!hay.includes(q)) return false
        }
        return true
    })
}

export function activeFilterCount(f) {
    return ['area', 'prefecture', 'openNow', 'firstOnly', 'budget'].filter((k) => f[k]).length + (f.hideClosed ? 0 : 1)
}

const yen = (n) => `¥${n.toLocaleString('en-US')}`
export function rangeLabel(r) {
    if (!r) return null
    if (!r[0]) return `under ${yen(r[1] + 1)}`
    if (r[1] == null) return `${yen(r[0])}+`
    return `${yen(r[0])}–${yen(r[1] + 1)}`
}

// "2026, 2025, 2023–2019"
export function yearsLabel(years) {
    const out = []
    let run = []
    for (const y of years) {
        if (run.length && run[run.length - 1] - 1 !== y) {
            out.push(run)
            run = []
        }
        run.push(y)
    }
    if (run.length) out.push(run)
    return out.map((r) => (r.length > 2 ? `${r[0]}–${r[r.length - 1]}` : r.join(', '))).join(', ')
}

export const STATUS_LABEL = {
    closed: 'Reported closed',
    unconfirmed: 'Status unconfirmed',
    paused: 'Temporarily closed',
    moved: 'Moved',
}
