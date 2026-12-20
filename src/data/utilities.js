// Vibe-coded utilities shown on the /utilities page.
//
// To add one, append an object to this array:
//   name        – card title
//   description – one or two sentences on what it does
//   url         – where it lives. Either:
//                   • a React page in this app: '/utilities/<slug>' (opens in the same tab)
//                   • a self-hosted tool: put it in public/tools/<slug>/index.html
//                     and use '/tools/<slug>/'
//                   • any external link (GitHub repo, Vercel app, etc.)
//   tags        – optional list of short labels
//   date        – optional, e.g. '2026-11'
//   group       – optional heading; cards with the same group are shown together after the ungrouped ones
//
// Example:
//   {
//     name: 'JSON Formatter',
//     description: 'Paste messy JSON, get it pretty-printed and validated.',
//     url: '/tools/json-formatter/',
//     tags: ['dev', 'json'],
//     date: '2026-11',
//   },

import hyakumeitenGenres from './hyakumeiten-genres.json'
import hyakumeitenIndex from './hyakumeiten-index.json'

// One card per Tabelog Hyakumeiten genre (written by scripts/build-hyakumeiten.mjs).
const hyakumeiten = hyakumeitenGenres.genres
    .map((g) => ({ g, i: hyakumeitenIndex.find((x) => x.key === g.key) }))
    .filter(({ i }) => i && i.count > 0)
    .map(({ g, i }) => ({
        name: `${g.label} Hyakumeiten`,
        description: `Tabelog's top-100 ${g.about} (${i.areas.join(', ')}), ${
            i.editions > 1 ? `every edition from ${i.firstYear} to ${i.latestYear}` : `${i.latestYear} edition`
        }, on a map. ${i.count.toLocaleString('en-US')} shops; filter by year, area, budget and open now.`,
        url: `/utilities/hyakumeiten/${g.key}`,
        tags: ['japan', 'map', 'food'],
        date: '2026-12',
        group: 'Tabelog Hyakumeiten maps (食べログ 百名店)',
    }))

const utilities = [
    {
        name: 'HK Water Fountains',
        description:
            'Map of 1,000+ drinking fountains in Hong Kong parks, pools, beaches and sports centres. Filter by open now, cold water and district, or find the nearest one.',
        url: '/utilities/hk-water-fountains',
        tags: ['hong kong', 'map', 'open data'],
        date: '2026-11',
    },
    {
        name: 'HK Michelin Map',
        description:
            "Every Hong Kong restaurant with MICHELIN stars or a Bib Gourmand in the 2026 guide, on one map. Filter by stars, cuisine and district, or find what's near you.",
        url: '/utilities/hk-michelin',
        tags: ['hong kong', 'map', 'food'],
        date: '2026-11',
    },
    {
        name: 'Tokyo Michelin Map',
        description:
            "Every Tokyo restaurant with MICHELIN stars or a Bib Gourmand, with descriptions and opening hours. Filter by stars, cuisine, ward and open now, or find what's near you.",
        url: '/utilities/tokyo-michelin',
        tags: ['tokyo', 'map', 'food'],
        date: '2026-11',
    },
    {
        name: 'TRY Ramen Map',
        description:
            'Award-winning ramen shops from the TRY Ramen Awards (Tokyo Ramen of the Year), several editions on one map. Filter by edition, category, style and open now.',
        url: '/utilities/tokyo-ramen',
        tags: ['tokyo', 'map', 'ramen'],
        date: '2026-11',
    },
    ...hyakumeiten,
]

export default utilities
