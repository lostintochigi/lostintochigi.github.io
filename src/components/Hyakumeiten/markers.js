import L from 'leaflet'

// Circle labelled with how many years the shop has been a Hyakumeiten pick in this genre.
// Orange = on the latest list; grey = only on earlier lists. Text + colour, not colour alone.
export function hyakuIcon(s, selected) {
    const size = selected ? 40 : s.current ? 30 : 26
    const ring = selected ? '#ffffff' : '#052409'
    const label = String(s.years.length)
    const fill = s.current ? '#e65100' : '#6b7d73'
    return L.divIcon({
        className: `map-marker${selected ? ' is-selected' : ''}${s.status === 'closed' || s.status === 'unconfirmed' ? ' is-closed' : ''}`,
        html: `<svg viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true">
            <circle cx="20" cy="20" r="18" fill="${fill}" stroke="${ring}" stroke-width="3"/>
            <text x="20" y="25.5" text-anchor="middle" font-size="${label.length > 1 ? 15 : 17}" font-weight="700" fill="#ffffff" font-family="Arial, sans-serif">${label}</text>
        </svg>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
    })
}

export function hyakuTitle(s) {
    return `${s.name}, selected ${s.years.length} year${s.years.length === 1 ? '' : 's'}${s.current ? ', on the latest list' : ''}`
}
