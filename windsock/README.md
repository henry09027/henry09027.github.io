# Windsock

A flight tracker and logbook that runs entirely in the browser. No build step and no server.

- **Flights**: add by number, route or hand. Gates, terminals, baggage belts, delays, connections, aircraft, live position, weather, incoming aircraft and delay outlook.
- **People**: share trips by link and follow other people's.
- **Logbook**: lifetime and yearly statistics, route map, CSV import and export, shareable card.
- **Airports**: live boards, weather and a world delay map.

## Live data

Schedules, gates and delays need an AeroDataBox key from RapidAPI or API.Market. Enter it in Settings. It is stored in that browser only. **Never commit a key to this repository.**

Weather, live aircraft positions and usual routes need no key.

## Limits of a static site

Alerts only arrive while the page is open. There are no Live Activities, Home Screen widgets, watch or car apps, mailbox or TripIt sync.

## Run locally

`python3 -m http.server` in the repository root, then open `/windsock/`.

## Data and licences

Airports: OurAirports (public domain). Airlines: OpenFlights, under the Open Database License, trimmed and corrected in `data/airlines.json`. Map: Natural Earth through world-atlas. Library and font licences are in `licenses/`.
