# Kharkiv Recovery Dashboard — Design Language

Extracted with /map-design on 26 Nov 2026 from `src/App.jsx` and `src/index.css`
(report version, http://localhost:5177) and applied to the code the same day.
The accent was changed to Indigo the same day, after a live comparison of 20 colours on the real page.

## Visual Theme
Calm, sober, documentary report-map.
A white report page with one solid indigo band and two documentary photos (intro + bridge); colour belongs to the
data (district ramp, damage grades), the interface stays neutral. Influences: news
data-graphics and humanitarian reports (ACLED, Our World in Data), not a "control room" dashboard.

## Color Palette
### Neutrals (Tailwind slate)
| Token | Value | Role |
|---|---|---|
| surface | #ffffff | page, cards, floating panels |
| surface-subtle | #f8fafc (slate-50) | toolbar background |
| surface-tray | #f1f5f9 (slate-100) | segmented trays, selected list rows |
| border | #e2e8f0 (slate-200) | dividers, tray outlines |
| border-strong | #cbd5e1 (slate-300) | control outlines, chart baselines |
| text-primary | #0f172a (slate-900) | values, names, headings |
| text-secondary | #475569 (slate-600) | paragraphs, inactive controls |
| text-muted | #64748b (slate-500) | labels, captions — the lightest grey allowed for text |
| non-text-muted | #94a3b8 (slate-400) | icons, decorative graphics only — never text |

### Brand / Primary
| Token | Value | Role |
|---|---|---|
| accent | #3b3f9e (Indigo) | selected states, primary buttons, links, the band — defined once as `--accent` in `src/index.css` |
| accent-hover | #2e317c | hover / pressed of accent (`--accent-hover`) |
| on-accent-secondary | #e0e1f5 | secondary text on the band (6.8:1) |
| accent-tint | #ecedf8 | hover of white buttons on the band |
| highlight | #fbbf24 | KHARKIV RECOVERY tag, logo "+" (max 2 uses per screen) |
| hero-overlay | #0b1f33 at 65% | darkening over the intro photo |
| retired | #08519c (old accent, 26 Nov 2026), #00364e, #002233, #004b6b, #0b2545 | do not use as interface colour; #08519c-family blues belong to the district data ramp only |

### Data colours (map + charts) — never used for interface chrome
| Role | Values |
|---|---|
| District ramp, Low → Very high (dataviz-validated) | #86b6ef · #5598e7 · #2a78d6 · #184f95 |
| UNOSAT damage grades, Destroyed → Possible | #7f0f1e · #d0331c · #f28c28 · #fde3b8 — evenly spaced lightness (adjacent ΔE 19–22); dots keep a dark outline so the pale step stays visible. Used for map dots, 3D buildings, legend and list |
| UNOSAT identity text | rose-600 #e11d48 / rose-700 #be123c |
| Incident clusters | #2b2d31 |
| Timeline bars (incidents per month) | data blue #2a78d6, hover #184f95 — never the interface accent |
| Sector categories | housing #008300 · education/health/aid #6250d6 · economy #e87ba4 · other #9ca3af (dataviz all-pairs check passed) — incidents are neutral #5b6472 except on the Sectors tab |

Text on a data-coloured fill picks white or #0f172a by measured contrast (`textColorOn`).

## Typography
**Family:** Inter (Google Fonts), weights 400 / 600 / 700.
**Scale:** 8 steps, ratio ~1.15–1.3.

| Token | Size | Role | Line height |
|---|---|---|---|
| caption | 12px | badges, credits, axis labels, legend items | 1.3 |
| label | 13px | controls, toolbar, tabs, small headings | 1.3 |
| body | 15px | paragraphs, list names, panels | 1.6 |
| lead | 17px | hero introduction paragraph | 1.6 |
| heading-sm | 19px | section headings ("What happened") | 1.3 |
| heading-md | 26px | band heading ("Interactive map") | 1.2 |
| figure | 40px | key figures | 1.0 |
| display | 46px | hero title | 1.1 |

Headings in Sentence case. No text below 12px. No ALL-CAPS headings (the KHARKIV RECOVERY tag is the one exception).

## Components
| Component | Level | Purpose | Variants / states |
|---|---|---|---|
| Button | primitive | actions | primary-on-light, primary-on-dark, outline, text-link |
| Segmented tray | primitive | pick one of N (views, show-as, tabs, years) | default / selected (accent fill or white pill) |
| Toggle switch | primitive | layer on/off | on (accent text) / off (muted) |
| Badge | primitive | district level / tag | data-ramp fill / highlight tag |
| Icon button | primitive | close / clear | always has aria-label, target ≥ 24px |
| Key figure | component | headline number + label | on the blue band, all three equal size |
| Ranked bar row | component | district value | default / hover / selected |
| Floating map panel | component | legend, district details, incident details | one style: white, 12px radius, shadow-lg |
| Dialog (About the data) | component | data documentation | indigo header; 'how to read' as 3 icon cards; one dataset per tab; facts as tiles; known gaps in an amber note; Esc / focus trap |
| Map toolbar | pattern | views + basemap / show-as + on-map switches | 2 lines, wraps to 3 |
| Sticky top bar | component | logo, short title, Map + About links after scrolling past the hero | hidden / shown |
| Map status line | component | "Showing N incidents and M UNOSAT buildings in … · year" + Reset, above the map toolbar | shown only while a filter is active (district, year, sector, grade, search) |
| Map legend | component | explains only what is on the map now (layers, display mode, Sectors tab); bottom-left, 240px | open / minimised (minimised below 1100px) |
| District labels | map layer | district names at district centres, dark text + white halo, fade out at street zoom | EN/DE short name, UA Ukrainian name |
| Footer | component | data sources, photo credits, project, data download date | — |
| Report page | template | photo intro → context → bridge photo → band → list + map → timeline → footer | — |

## Layout
**Grid:** full-width fluid; side padding 24px (40px from 1024px); list column ~420px + flexible map column.
**Base unit:** 4px.
**Spacing scale:** xs 4 · sm 8 · md 12 · lg 16 · xl 24 · 2xl 32 · 3xl 40. Half-steps only inside controls.
**Radius:** sm 4px (chart bar ends) · md 8px (buttons, inputs, tray items) · lg 12px (trays, toolbar, panels, map, dialog) · full (badges, tags).

## Depth
| Level | Shadow | Used for |
|---|---|---|
| 0 | none | page, band, lists, toolbar |
| 1 | shadow-sm | selected pill inside a tray |
| 2 | shadow-lg | floating map panels (legend, details) |
| 3 | shadow-2xl | dialog, dropdown menu |
No glass / backdrop-blur effects.

## Do's and Don'ts
### Do
- Use the accent (Indigo #3b3f9e, via `var(--accent)`) for every selected state, primary action and link.
- Keep interface colours neutral slate; let colour belong to the data.
- Put choices in the segmented-tray style.
- Label every key number in plain words and date every dataset.
- Credit every photo (author, source, licence) on the image.

### Don't
- Don't hard-code the accent hex or add a second accent; blues are reserved for the district map.
- Don't use text below 12px, or grey lighter than #64748b for text.
- Don't use gradients or glass/blur effects.
- Don't write headings in ALL CAPS.
- Don't make one key figure larger than the others (equal sizes by decision).

## Responsive
Columns stack below ~1000px (list above map); the toolbar wraps to 3 lines; key figures stack on phones.
The map legend starts minimised below 1100px.

## Agent Prompt Guide
- One accent colour: Indigo #3b3f9e through `var(--accent)`; never hard-code it, never add another accent. Blue is the district data colour, not interface.
- Type sizes only from the 8-step scale (12/13/15/17/19/26/40/46); Sentence case headings.
- Interface colours are neutral slate; data colours come only from the validated ramps.
- 4px spacing base; radii 4 / 8 / 12 / full only; shadows only for floating elements.
- Every icon-only control has an aria-label; every photo has alt text and a visible credit.
