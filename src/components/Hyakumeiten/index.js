import 'leaflet/dist/leaflet.css'
import '../MapKit/mapPage.scss'
import '../Michelin/index.scss'
import './index.scss'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MapContainer, TileLayer, CircleMarker } from 'react-leaflet'
import ClusterLayer from '../MapKit/ClusterLayer'
import LocateControl from '../MapKit/LocateControl'
import FlyTo from '../MapKit/FlyTo'
import { directionsLinks, distanceKm, formatDistance, locateUser } from '../MapKit/geo'
import { openStatus, zonedNow } from '../Michelin/hours'
import OpeningHours from '../Michelin/OpeningHours'
import config from '../../data/hyakumeiten-genres.json'
import { hyakuIcon, hyakuTitle } from './markers'
import {
    BUDGETS,
    DEFAULT_FILTERS,
    STATUS_LABEL,
    activeFilterCount,
    activeLists,
    filterShops,
    isGone,
    rangeLabel,
    resolveYear,
} from './logic'

const PAGE_SIZE = 40
const NEAREST_COUNT = 10
const JAPAN = { timeLong: 'Japan time', place: 'Japan' }
const JAPAN_BOUNDS = [
    [24.0, 122.9],
    [45.6, 146.0],
]
const TOKYO_BOUNDS = [
    [35.6, 139.6],
    [35.78, 139.85],
]
const GENRES = Object.fromEntries(config.genres.map((g) => [g.key, g]))

function boundsOf(shops) {
    if (!shops.length) return JAPAN_BOUNDS
    let [s, w, n, e] = [90, 180, -90, -180]
    for (const x of shops) {
        s = Math.min(s, x.lat)
        n = Math.max(n, x.lat)
        w = Math.min(w, x.lng)
        e = Math.max(e, x.lng)
    }
    return [
        [s, w],
        [n, e],
    ]
}

// Start on central Tokyo when a good share of the latest list is there; else fit the latest list.
function startBounds(data) {
    const cur = data.shops.filter((s) => s.current)
    const inTokyo = cur.filter((s) => s.lat > TOKYO_BOUNDS[0][0] && s.lat < TOKYO_BOUNDS[1][0] && s.lng > TOKYO_BOUNDS[0][1] && s.lng < TOKYO_BOUNDS[1][1])
    return inTokyo.length >= Math.max(20, cur.length * 0.25) ? TOKYO_BOUNDS : boundsOf(cur)
}

function YearsChip({ s }) {
    return (
        <span className={`hyaku-chip${s.current ? ' is-current' : ''}`} aria-hidden="true">
            {s.years.length}
        </span>
    )
}

function ShopDetail({ s, data, distance, now, onBack }) {
    const headingRef = useRef(null)
    useEffect(() => {
        headingRef.current?.focus()
    }, [s.id])
    const links = directionsLinks({ lat: s.lat, lng: s.lng })
    const picks = s.sel
        .map((i) => data.lists[i])
        .map((l, k) => ({ l, isNew: s.newIn.includes(s.sel[k]) }))
        .sort((a, b) => b.l.year - a.l.year)
    return (
        <section className="venue-detail" aria-labelledby="hyaku-detail-title">
            <button type="button" className="text-button" onClick={onBack}>
                ← Back to list
            </button>
            <h2 id="hyaku-detail-title" tabIndex={-1} ref={headingRef}>
                {s.name}
                {s.nameJa && s.nameJa !== s.name && (
                    <span className="mic-name-ja" lang="ja">
                        {' '}
                        {s.nameJa}
                    </span>
                )}
            </h2>
            {s.status && (
                <p className="warning" role="note">
                    ⚠ {s.statusNote || STATUS_LABEL[s.status]}
                </p>
            )}
            <ul className="hyaku-picks" aria-label={`${data.genre.label} Hyakumeiten selections`}>
                {picks.map(({ l, isNew }) => (
                    <li key={`${l.slug}|${l.year}`}>
                        <span className="hyaku-pick-year">{l.year}</span>
                        <span>
                            {data.genre.label} {l.areaLabel}
                            {isNew && <span className="hyaku-new"> first time</span>}
                        </span>
                    </li>
                ))}
            </ul>
            {s.alsoIn.length > 0 && (
                <p className="hyaku-also">
                    Also a pick in:{' '}
                    {s.alsoIn.map((a, i) => (
                        <span key={a.genre}>
                            {i > 0 && ', '}
                            {GENRES[a.genre] ? (
                                <Link to={`/utilities/hyakumeiten/${a.genre}`}>{GENRES[a.genre].label}</Link>
                            ) : (
                                a.genre
                            )}{' '}
                            ({a.year})
                        </span>
                    ))}
                </p>
            )}
            <dl className="mic-facts">
                <dt>Cuisine</dt>
                <dd>{s.cuisine}</dd>
                <dt>Address</dt>
                <dd lang="ja">{s.address}</dd>
                {s.access && (
                    <>
                        <dt>Access</dt>
                        <dd>{s.access}</dd>
                    </>
                )}
                {s.budget && (s.budget.dinner || s.budget.lunch) && (
                    <>
                        <dt>Budget</dt>
                        <dd>
                            {[s.budget.lunch && `Lunch ${rangeLabel(s.budget.lunch)}`, s.budget.dinner && `Dinner ${rangeLabel(s.budget.dinner)}`]
                                .filter(Boolean)
                                .join(' · ')}
                        </dd>
                    </>
                )}
                {s.holiday && (
                    <>
                        <dt>Closed</dt>
                        <dd lang="ja">{s.holiday}</dd>
                    </>
                )}
                {s.opened && (
                    <>
                        <dt>Opened</dt>
                        <dd>{s.opened}</dd>
                    </>
                )}
                {distance != null && (
                    <>
                        <dt>Distance</dt>
                        <dd>{formatDistance(distance)}</dd>
                    </>
                )}
            </dl>
            {s.week || !s.hoursNote ? (
                <OpeningHours r={{ ...s, hoursSource: s.url, hoursNote: null }} now={now} city={JAPAN} />
            ) : (
                <section className="mic-hours" aria-labelledby="hyaku-hours-title">
                    <h3 id="hyaku-hours-title">Opening hours</h3>
                    <p className="mic-muted">As written on Tabelog (Japanese):</p>
                </section>
            )}
            {s.hoursFree && s.week && (
                <p className="mic-muted">
                    Read from the shop's own wording on Tabelog. "From" means no closing time is given, often "until sold
                    out". The original text is below.
                </p>
            )}
            {s.hoursNote && (
                <p className="mic-muted hyaku-hours-note" lang="ja">
                    {s.hoursNote}
                </p>
            )}
            <div className="directions">
                <a className="flat-btn" href={links.google} target="_blank" rel="noreferrer">
                    Directions (Google Maps)
                </a>
                <a className="flat-btn" href={links.apple} target="_blank" rel="noreferrer">
                    Directions (Apple Maps)
                </a>
                <a className="flat-btn" href={googlePlaceUrl(s)} target="_blank" rel="noreferrer">
                    Hours on Google Maps
                </a>
            </div>
            <p className="mic-search">
                <a href={s.url} target="_blank" rel="noreferrer">
                    Ratings, reviews, photos and reservations on Tabelog ↗
                </a>
            </p>
        </section>
    )
}

// Google Maps search for the shop itself, which opens its place card with Google's current hours.
const googlePlaceUrl = (s) =>
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.nameJa} ${s.address}`)}`

function ShopRow({ s, data, lists, distance, now, selected, onSelect }) {
    const status = openStatus(s.week, now)
    const inView = s.sel.filter((i) => lists.has(i)).map((i) => data.lists[i])
    const isNew = s.newIn.some((i) => lists.has(i))
    return (
        <li>
            <button
                type="button"
                className={`venue-row${selected ? ' is-selected' : ''}`}
                onClick={() => onSelect(s.id, 'list')}
                aria-current={selected ? 'true' : undefined}
            >
                <YearsChip s={s} />
                <span className="row-main">
                    <span className="row-name">{s.name}</span>
                    <span className="row-where">
                        {s.cuisine}
                        {inView.length > 0 && ` · ${[...new Set(inView.map((l) => l.areaLabel))].join(', ')}`}
                        {isNew && ' · first-time pick'}
                    </span>
                    <span className="row-meta">
                        {s.prefecture}
                        {s.city && ` ${s.city}`}
                        {distance != null && <> · {formatDistance(distance)}</>}
                        {s.status ? (
                            <>
                                {' · '}
                                <span className={`row-status${isGone(s) ? ' is-closed' : ''}`}>{STATUS_LABEL[s.status]}</span>
                            </>
                        ) : (
                            status.state !== 'unknown' && (
                                <>
                                    {' · '}
                                    <span className={`row-status is-${status.state}`}>{status.state === 'open' ? 'Open now' : 'Closed now'}</span>
                                </>
                            )
                        )}
                    </span>
                </span>
            </button>
        </li>
    )
}

// Keyed by genre so moving between genre maps starts fresh.
export default function Hyakumeiten() {
    const { genre } = useParams()
    return <HyakumeitenMap key={genre} genreKey={genre} />
}

function HyakumeitenMap({ genreKey }) {
    const genre = GENRES[genreKey]
    const [data, setData] = useState(null)
    const [error, setError] = useState(null)
    const [filters, setFilters] = useState(DEFAULT_FILTERS)
    const [filtersOpen, setFiltersOpen] = useState(false)
    const [selectedId, setSelectedId] = useState(null)
    const [focusRequest, setFocusRequest] = useState(null)
    const [shown, setShown] = useState(PAGE_SIZE)
    const [userLoc, setUserLoc] = useState(null)
    const [geoStatus, setGeoStatus] = useState({ state: 'idle', message: '' })
    const [flyTarget, setFlyTarget] = useState(null)
    const [now, setNow] = useState(() => zonedNow('Asia/Tokyo'))
    const sideRef = useRef(null)

    useEffect(() => {
        const t = setInterval(() => setNow(zonedNow('Asia/Tokyo')), 60 * 1000)
        return () => clearInterval(t)
    }, [])

    useEffect(() => {
        if (!genre) return undefined
        document.title = `Tabelog ${genre.label} Hyakumeiten Map · Animesh Harsh`
        fetch(`${process.env.PUBLIC_URL}/data/hyakumeiten/${genre.key}.json`)
            .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`)
                return r.json()
            })
            .then(setData)
            .catch((e) => setError(e.message))
        return () => {
            document.title = 'Animesh Harsh'
        }
    }, [genre])

    const shops = useMemo(() => (data ? data.shops : []), [data])
    const byId = useMemo(() => new Map(shops.map((s) => [s.id, s])), [shops])
    const lists = useMemo(() => (data ? activeLists(data, filters) : new Set()), [data, filters])
    const year = data ? resolveYear(filters, data) : null

    // Areas offered for the chosen year.
    const areas = useMemo(() => {
        if (!data) return []
        const seen = new Map()
        data.lists.forEach((l) => {
            if ((year == null || l.year === year) && !seen.has(l.area)) seen.set(l.area, l.areaLabel)
        })
        return [...seen.entries()]
    }, [data, year])

    const filtered = useMemo(() => {
        if (!data) return []
        const list = filterShops(data, filters, now)
        if (!userLoc) return list
        return list
            .map((s) => ({ s, d: distanceKm(userLoc, s) }))
            .sort((a, b) => a.d - b.d)
            .map((x) => x.s)
    }, [data, filters, userLoc, now])

    const visibleIds = useMemo(() => filtered.map((s) => s.id), [filtered])
    const nearest = useMemo(
        () => (userLoc ? filtered.slice(0, NEAREST_COUNT).map((s) => ({ s, d: distanceKm(userLoc, s) })) : []),
        [filtered, userLoc]
    )
    const start = useMemo(() => (data ? startBounds(data) : null), [data])

    useEffect(() => setShown(PAGE_SIZE), [filters])

    const setFilter = (key) => (e) => {
        const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value
        setFilters((f) => {
            const next = { ...f, [key]: value }
            // Drop an area that the newly chosen year doesn't have.
            if (key === 'year' && next.area && data) {
                const y = resolveYear(next, data)
                if (!data.lists.some((l) => (y == null || l.year === y) && l.area === next.area)) next.area = ''
            }
            return next
        })
    }

    const select = useCallback((id, source) => {
        setSelectedId(id)
        if (source === 'list') setFocusRequest({ id, t: Date.now() })
        if (source === 'map' && window.matchMedia('(max-width: 899px)').matches) {
            setTimeout(() => sideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
        }
    }, [])

    const locate = () =>
        locateUser(
            (status) => {
                setGeoStatus({ state: status.state, message: status.message })
                if (status.loc) {
                    setUserLoc(status.loc)
                    setFlyTarget({ ...status.loc, zoom: 13, t: Date.now() })
                }
            },
            { bounds: JAPAN_BOUNDS, name: 'Japan' }
        )

    if (!genre) {
        return (
            <div className="map-page michelin-page hyaku-page">
                <header className="fp-header">
                    <Link to="/utilities" className="back-link">
                        ← Utilities
                    </Link>
                    <h1>No such Hyakumeiten map</h1>
                </header>
            </div>
        )
    }

    const selected = selectedId ? byId.get(selectedId) : null
    const nFilters = activeFilterCount(filters)
    const fitParts = [filters.year === 'latest' ? '' : filters.year, filters.area, filters.prefecture, filters.firstOnly, filters.budget, filters.search.trim().toLowerCase()]
    const fitKey = fitParts.some(Boolean) ? fitParts.join('|') : ''
    const yearLists = data ? data.lists.filter((l) => year == null || l.year === year) : []

    return (
        <div className="map-page michelin-page hyaku-page">
            <header className="fp-header">
                <Link to="/utilities" className="back-link">
                    ← Utilities
                </Link>
                <h1>
                    Tabelog {genre.label} Hyakumeiten{data?.genre.labelJa && <span className="mic-name-ja" lang="ja"> {data.genre.labelJa} 百名店</span>}
                </h1>
                <p className="fp-sub">
                    Tabelog's yearly top-100 {genre.about}
                    {data && (
                        <>
                            , {data.years.length > 1 ? `${data.years.length} editions, ${data.years[data.years.length - 1]}–${data.latestYear}` : `the ${data.latestYear} edition`}.
                            <span className="mic-counts"> {shops.length} shops.</span>
                        </>
                    )}
                </p>
            </header>

            <div className="fp-layout">
                <aside className="fp-side" ref={sideRef}>
                    <div className="fp-controls">
                        <label htmlFor="hyaku-search" className="visually-hidden">
                            Search by shop, cuisine or area
                        </label>
                        <input
                            id="hyaku-search"
                            type="search"
                            placeholder="Search shop, cuisine or area"
                            value={filters.search}
                            onChange={setFilter('search')}
                            autoComplete="off"
                        />
                        <div className="hyaku-pickers">
                            <label className="select hyaku-picker">
                                Year
                                <select value={filters.year} onChange={setFilter('year')}>
                                    <option value="latest">Latest ({data?.latestYear || '…'})</option>
                                    {(data?.years || []).slice(1).map((y) => (
                                        <option key={y} value={String(y)}>
                                            {y}
                                        </option>
                                    ))}
                                    <option value="all">All years</option>
                                </select>
                            </label>
                            <label className="select hyaku-picker">
                                List
                                <select value={filters.area} onChange={setFilter('area')}>
                                    <option value="">{areas.length > 1 ? 'All lists' : areas[0]?.[1] || 'All'}</option>
                                    {areas.length > 1 &&
                                        areas.map(([k, label]) => (
                                            <option key={k} value={k}>
                                                {label}
                                            </option>
                                        ))}
                                </select>
                            </label>
                        </div>
                        <div className="control-row">
                            <button type="button" className="flat-btn" onClick={locate} disabled={geoStatus.state === 'loading'}>
                                {geoStatus.state === 'loading' ? 'Locating…' : '◎ Near me'}
                            </button>
                            <button
                                type="button"
                                className="flat-btn filters-toggle"
                                aria-expanded={filtersOpen}
                                aria-controls="hyaku-filters"
                                onClick={() => setFiltersOpen((o) => !o)}
                            >
                                Filters{nFilters - (filters.area ? 1 : 0) > 0 ? ` (${nFilters - (filters.area ? 1 : 0)})` : ''}
                            </button>
                        </div>
                        {geoStatus.message && (
                            <p className={`geo-msg ${geoStatus.state === 'error' ? 'is-error' : ''}`} role="status">
                                {geoStatus.message}
                            </p>
                        )}

                        <fieldset id="hyaku-filters" className={`fp-filters${filtersOpen ? ' is-open' : ''}`}>
                            <legend className="visually-hidden">Filters</legend>
                            <label className="select">
                                Prefecture
                                <select value={filters.prefecture} onChange={setFilter('prefecture')}>
                                    <option value="">All prefectures</option>
                                    {(data?.prefectures || []).map((p) => (
                                        <option key={p.name} value={p.name}>
                                            {p.name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="select">
                                Budget (cheapest meal)
                                <select value={filters.budget} onChange={setFilter('budget')}>
                                    <option value="">Any budget</option>
                                    {BUDGETS.map((b) => (
                                        <option key={b.value} value={b.value}>
                                            {b.label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className="check">
                                <input type="checkbox" checked={filters.firstOnly} onChange={setFilter('firstOnly')} />
                                First-time picks only
                            </label>
                            <label className="check">
                                <input type="checkbox" checked={filters.openNow} onChange={setFilter('openNow')} />
                                Open now <span className="count">(Japan time, {now.label})</span>
                            </label>
                            <label className="check">
                                <input type="checkbox" checked={filters.hideClosed} onChange={setFilter('hideClosed')} />
                                Hide shops reported closed
                            </label>
                            {nFilters > 0 && (
                                <button
                                    type="button"
                                    className="text-button"
                                    onClick={() => setFilters((f) => ({ ...DEFAULT_FILTERS, search: f.search, year: f.year }))}
                                >
                                    Reset filters
                                </button>
                            )}
                        </fieldset>
                    </div>

                    {selected ? (
                        <ShopDetail
                            s={selected}
                            data={data}
                            distance={userLoc ? distanceKm(userLoc, selected) : null}
                            now={now}
                            onBack={() => setSelectedId(null)}
                        />
                    ) : (
                        <>
                            {nearest.length > 0 && (
                                <section className="nearest" aria-labelledby="hyaku-nearest-title">
                                    <h2 id="hyaku-nearest-title">Nearest to you</h2>
                                    <ol>
                                        {nearest.map(({ s, d }) => (
                                            <li key={s.id}>
                                                <button type="button" className="nearest-row" onClick={() => select(s.id, 'list')}>
                                                    <span className="row-name">{s.name}</span>
                                                    <span className="distance">{formatDistance(d)}</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ol>
                                </section>
                            )}

                            <section className="results" aria-labelledby="hyaku-results-title">
                                <h2 id="hyaku-results-title" className="results-count" aria-live="polite">
                                    {error
                                        ? "Couldn't load the shops."
                                        : !data
                                        ? 'Loading shops…'
                                        : `${filtered.length} shop${filtered.length === 1 ? '' : 's'}${year ? ` · ${year}` : ' · all years'}${userLoc ? ', nearest first' : ''}`}
                                </h2>
                                <ul className="venue-list">
                                    {filtered.slice(0, shown).map((s) => (
                                        <ShopRow
                                            key={s.id}
                                            s={s}
                                            data={data}
                                            lists={lists}
                                            distance={userLoc ? distanceKm(userLoc, s) : null}
                                            now={now}
                                            selected={s.id === selectedId}
                                            onSelect={select}
                                        />
                                    ))}
                                </ul>
                                {filtered.length > shown && (
                                    <button type="button" className="flat-btn show-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
                                        Show more ({filtered.length - shown} left)
                                    </button>
                                )}
                            </section>
                        </>
                    )}

                    <footer className="fp-footer">
                        <p>
                            Selections are from the Tabelog Hyakumeiten (食べログ 百名店) award pages
                            {yearLists.length > 0 && (
                                <>
                                    {' '}
                                    (
                                    {yearLists.slice(0, 8).map((l, i) => (
                                        <span key={`${l.slug}${l.year}`}>
                                            {i > 0 && ', '}
                                            <a href={l.url} target="_blank" rel="noreferrer">
                                                {l.areaLabel} {l.year}
                                            </a>
                                        </span>
                                    ))}
                                    {yearLists.length > 8 && ', …'})
                                </>
                            )}
                            . Shop details (address, map position, hours, budget) come from each shop's Tabelog page; ratings,
                            reviews and photos are on Tabelog itself.
                        </p>
                        <p>
                            Numbers on the markers count the years a shop has been selected in this genre. Older editions include
                            shops that may have closed or moved since, so check before you go.
                        </p>
                        <p>An independent fan project, not affiliated with Tabelog or Kakaku.com.</p>
                    </footer>
                </aside>

                <div className="fp-map" role="region" aria-label={`Map of Tabelog ${genre.label} Hyakumeiten shops`}>
                    {start ? (
                        <MapContainer bounds={start} scrollWheelZoom className="fp-leaflet" minZoom={5}>
                            <TileLayer
                                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                            />
                            <ClusterLayer
                                items={shops}
                                visibleIds={visibleIds}
                                selectedId={selectedId}
                                onSelect={select}
                                focusRequest={focusRequest}
                                fitKey={fitKey}
                                defaultBounds={start}
                                iconFor={hyakuIcon}
                                titleFor={hyakuTitle}
                                maxClusterRadius={40}
                            />
                            {userLoc && (
                                <CircleMarker
                                    center={[userLoc.lat, userLoc.lng]}
                                    radius={8}
                                    pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#1e88e5', fillOpacity: 1 }}
                                />
                            )}
                            <FlyTo target={flyTarget} />
                            <LocateControl onLocate={locate} busy={geoStatus.state === 'loading'} />
                        </MapContainer>
                    ) : (
                        <p className="hyaku-map-loading">{error ? "Couldn't load the map data." : 'Loading map…'}</p>
                    )}
                    <div className="map-legend" aria-hidden="true">
                        <span>
                            <span className="hyaku-chip is-current">3</span> On the latest list
                        </span>
                        <span>
                            <span className="hyaku-chip">2</span> Earlier lists only
                        </span>
                        <span>Number = years selected</span>
                    </div>
                </div>
            </div>
        </div>
    )
}
