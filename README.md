# Every Dock

Track every Citi Bike dock you've visited, see your progress by neighborhood, and plan real bike routes to the docks you haven't hit yet.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Leaflet + MapLibre GL (OpenFreeMap)

## Features
- **Map of all ~2,500 docks.** Visited docks are blue. Tap any dock for live bikes and open docks, then start a route there or get directions.
- **Route planner.** Pick a start (GPS, search, or tap the map), choose any number of stops (1–100), and optionally limit it to one neighborhood.
  1. It gets real bike travel times on the street network (OSRM, bike profile).
  2. It picks which docks to hit. **Clear the area** (the default) takes the N unvisited docks closest to you by bike, so no gaps are left behind. **Fastest per dock** searches for the fewest riding minutes per dock (multi-start greedy plus swaps). Then it finds the provably shortest order for up to 12 stops (Held-Karp), using 2-opt/or-opt for longer trips.
  3. It gives turn-by-turn directions for every leg.
- **Ride mode.** A "Next stop" card with a big Navigate button (Google Maps bike directions) and Got it ✓ to tick docks off as you go.
- **Areas.** Completion for all 117 neighborhoods plus Jersey City and Hoboken, with a heatmap view on the map. Plan a route inside any area.
- **Stats.** Hours, miles, money, your e-bike share, streaks, a weekday × hour heatmap, new docks per month, your pace to 100%, top routes and docks.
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

## Privacy
Your synced rides live only in your browser's localStorage. `public/data/visited.json` is public once deployed. Turn on Vercel Deployment Protection if you want the site private.
