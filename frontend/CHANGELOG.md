# Changelog

All notable changes to the Kharkiv damage dashboard are listed here, newest first.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Design rules (colours, type sizes, components) are documented in [DESIGN.md](DESIGN.md).

## [Unreleased]

## [2.0.0] – 2026-11-30 – Report design

Redesign by Demet Akbaba, building on the first version by Hanzila Bin Younus.
Preview: https://kharkiv-damage-map.netlify.app/

### Added
- **Introduction before the map:** a documentary photo of damaged housing in North Saltivka, a short title and three context blocks ("What happened" and more), so readers without background knowledge understand the situation before they explore the data.
- **Second photo** (rubble clearing, Kyivskyi district) as a visual pause between the introduction and the map, followed by a white gap.
- **Language switch:** English, Ukrainian and German for all texts, including dates and numbers.
- **District names on the map**, which fade out at street level.
- **Map legend** that only explains what is currently shown (layers, display mode, sectors tab). It starts minimised on small screens.
- **Status line** above the map ("Showing N incidents and M UNOSAT buildings in …") with a Reset button, shown only while a filter is active.
- **Sticky top bar** with the logo, a short title and links to the map and "About the data", shown after scrolling past the introduction.
- **"About the data" window** redesigned: "How to read" as three icon cards, one tab per dataset, facts as tiles, and known data gaps in a highlighted note.
- **Footer** with data sources, photo credits, the project and the data download date.
- **Link preview** (title, description, image) for sharing on WhatsApp, Slack, e-mail and social media, plus a favicon.
- **DESIGN.md** documenting the design language, so future changes stay consistent.

### Changed
- **One accent colour (Indigo #3b3f9e)** for buttons, selected states and links, replacing the navy and green interface colours. Colour is reserved for the data.
- **Damage grades (UNOSAT)** use evenly spaced colours, from dark red (destroyed) to pale orange (possible damage), so all four grades can be told apart.
- **Sector colours** checked for colour-blind safety; incidents are shown in neutral grey except on the Sectors tab.
- **District ramp** (low to very high) uses four validated blues.
- **Typography:** one type scale (12–46 px), larger titles, sentence-case headings, no text below 12 px.
- **Key figures** above the map are shown at equal size on an indigo band.
- **Map toolbar** simplified to two lines, without the "Show as" / "On map" labels.
- **Timeline** bars use the data blue instead of the interface colour.

### Fixed
- **Phone layout:** the timeline, year buttons, toolbar and legend no longer overflow on small screens.
- **Accessibility:** labels for all icon buttons and the search field, keyboard focus kept inside the "About the data" window (Esc closes it), and text contrast raised to WCAG AA.

## [1.0.0] – 2026-11-05 – First version

First interactive dashboard by Hanzila Bin Younus: map of civilian-harm incidents and UNOSAT building damage in Kharkiv, district statistics, sector view, timeline and 3D buildings.
