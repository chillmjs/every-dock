# Every Dock

Track every Citi Bike dock you've visited, see your progress by neighborhood, and plan real bike routes to the docks you haven't hit yet.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Leaflet + MapLibre GL (OpenFreeMap)

## Features
- **Map of all ~2,500 docks.** Visited docks are blue. Tap any dock for live bikes and open docks, then start a route there or get directions.
- **Clear the cluster (default).** Picks which docks and the order to get the most docks per minute: goes for tight clusters, never skips a dock that's on the way. On 72 real routes it's 5–13% faster per dock than closest-first, and never slower. **Closest first** is still there.
- **Best places to ride next.** The densest pockets of docks you haven't done, anywhere in the system, with the subway stop to take there. One tap plans the ride and ends you by a train.
- **Route planner.** Orders stops with a local search plus random restarts on real bike travel times (fetched in tiles past 100 points). Benchmarked on 120 real routes in 20 neighborhoods: 4–7% shorter than the first version and never worse.
- **Route basics.** Pick a start (GPS, search, or tap the map), choose any number of stops (1–100), and optionally limit it to one neighborhood.
  1. It gets real bike travel times on the street network (OSRM, bike profile).
  2. It picks which docks to hit. **Clear the area** (the default) takes the N unvisited docks closest to you by bike, so no gaps are left behind. **Fastest per dock** searches for the fewest riding minutes per dock (multi-start greedy plus swaps). Then it finds the provably shortest order for up to 12 stops (Held-Karp), using 2-opt/or-opt for longer trips.
  3. It gives turn-by-turn directions for every leg.
- **Ride mode.** A "Next stop" card with a big Navigate button (Google Maps bike directions) and Got it ✓ to tick docks off as you go. Turn on live GPS and the map follows you, counts down the distance, and buzzes when you reach a dock.
- **In-app navigation.** Turn-by-turn through every stop like Google Maps or Waze: a next-turn banner with a live countdown, spoken directions, auto re-routing when you miss a turn, an arrival prompt at each dock, and the screen stays on. Add `?sim` to the URL to watch it drive a route by itself.
- **Plan by time.** "I have 45 minutes" fits in as many new docks as possible, including the ride home if it's a loop.
- **Smarter starts and finishes.** Jump to the nearest dock with an e-bike or a classic right now (preferring one you haven't visited, since undocking counts), and end near any train stop (subway, PATH, LIRR, Metro-North, Hudson-Bergen Light Rail) or near home. Start from any address, not just a dock.
- **No ferries.** The public bike router treats NYC Ferry lines as paths. Every route is checked for ferry legs and re-planned across a bridge or kept on your side of the water.
- **Neighborhood campaigns.** "Finish it" splits everything left in an area into a few balanced rides with a checklist.
- **New-dock alerts.** Docks that show up after you started are purple, with a "New docks only" filter.
- **Areas.** Completion for all 117 neighborhoods plus Jersey City and Hoboken, with a heatmap view on the map. Plan a route inside any area.
- **Stats.** Hours, miles, money, your e-bike share, streaks, a weekday × hour heatmap, new docks per month, your pace to 100%, top routes and docks.
- **Share card.** A story-size image of your count and your map, ready for Instagram.
- **Works offline.** A service worker keeps the app, your route, the last dock data and the map tiles you've seen available underground or on a bridge.
- **Sync.** A bookmarklet you run on account.citibikenyc.com pulls new rides into the app. It only adds rides, and rides stay in your browser.
- **Light / dark / system theme.** Toggle it from the map buttons.
- **Mobile first.** A bottom sheet with three heights on phones and a side panel on desktop. Add it to your home screen and it runs as a standalone app.

## Structure
```
app/
  layout.tsx            fonts, metadata, viewport
  page.tsx              renders <App />
  manifest.ts           PWA manifest
  api/stations/route.ts proxies Citi Bike GBFS (edge-cached 30s)
  globals.css
components/
  App.tsx               state, data loading, sync handshake
  MapView.tsx           Leaflet map (client-only)
  Sheet.tsx             draggable bottom sheet / desktop side panel
  RidePanel.tsx         planner + route + turn-by-turn
  AreasPanel.tsx        neighborhood progress
  StatsPanel.tsx        stats
  SyncPanel.tsx         bookmarklet + import
  DockCard.tsx, Hud.tsx
lib/
  stations.ts           GBFS loading, neighborhood assignment, progress
  planner.ts            OSRM table/route, stop selection (greedy + 2-opt + or-opt + swaps), Google Maps links
  directions.ts         turn-by-turn text
  stats.ts, visited.ts, sync.ts, storage.ts, geo.ts, format.ts, types.ts
public/data/
  basemap.json, hoods.json   borough + neighborhood shapes (NYC Open Data, simplified)
  visited.json               docks visited as of Nov 28, 2026 (names + first date only)
  stats.json                 aggregate stats snapshot (no places)
  docks-fallback.json        dock list used if the live feed is down
```

## Develop
```bash
npm install
npm run dev
```

## Deploy
Import the repo on vercel.com/new (framework detected as Next.js, no settings needed). Pushes to `main` deploy automatically.

## Data & credits
- Docks: Citi Bike GBFS feed
- Routing: OSRM bike profile on the FOSSGIS server (routing.openstreetmap.de), on OpenStreetMap data. It's free on a fair-use basis.
- Basemap: OpenFreeMap vector tiles (Positron / Dark), © OpenMapTiles © OpenStreetMap contributors. No API key
- Neighborhood boundaries: NYC Open Data via click_that_hood
- Subway stations: MTA via NY Open Data. Other rail stations: OpenStreetMap
- Address search: NYC Planning GeoSearch and Photon (OpenStreetMap)

## Privacy
Your synced rides live only in your browser's localStorage. `public/data/visited.json` is public once deployed. Turn on Vercel Deployment Protection if you want the site private.
