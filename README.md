# 🚌 arak-bus-data

Graph-shaped, human-readable data for the **Arak (اراک) city bus network** — 33 routes, 687 stops, fares and route geometry — scraped from the Mahata app backend (`profile.arak.ir`), with an interactive map + journey planner.

**🌐 Live map (GitHub Pages):** built from this repo with `npm run build` → `dist/`

## Run locally

```bash
npm install
npm run dev        # → http://localhost:5173
npm run build      # → dist/ (deploy this to GitHub Pages)
```

## Structure

```
index.html            Vite entry page
src/main.js           Map, routing (Dijkstra), UI
src/style.css         Styles
public/data/arak-bus-data.json   ← the dataset (single file)
data/arak-bus-data.json          source copy of the dataset
LICENSE.md            ODbL (database license)
```

## Data shape

```jsonc
{
  "metadata": { "city": "اراک", "routeCount": 33, "stationCount": 687, ... },
  "routes": {
    "101": {
      "name": "امیرالمومنین",
      "color": "#E63329",
      "fare": { "base": 63000, ... },        // Rial
      "inbound":  { "stops": ["10004", ...], "firstBus": "06:00", "lastBus": "23:59" },
      "outbound": { "stops": [...] },
      "shape": { "I": [[lng,lat,stopCode],...], "O": [...] },
      "metadata": { "id": 381 }
    }
  },
  "stations": {
    "10950": {
      "name": "بیمارستان امیرالمومنین",
      "latitude": 34.082, "longitude": 49.642,
      "lines": ["101"],
      "relations": ["10951"],                // adjacent stop codes
      "metadata": { "busStopId": 4449 }
    }
  }
}
```

**Note:** stations are keyed by stop **code** — stop names are *not* unique across the network (168 names belong to multiple physical stops, e.g. opposite sides of a street).

## Website features

- All routes drawn on the map at load, colored per line family
- Route browser with search, fares, service hours
- **Journey planner** — pick origin/destination by station name *or click anywhere on the map* (nearest stop + walking leg is computed); Dijkstra over the stop graph with ≤200 m walk connections between stops, transfer handling, per-route fare (each route billed once), estimated travel time
- Basemap: **Snapp Maps vector tiles rendered with MapLibre GL** (the same engine and style as Snapp's own map viewer — full detail everywhere in Iran, Persian labels). OpenStreetMap available from the switch button in the map corner. (Snapp's raster PNG endpoint is Tehran-only — don't use it.)
- Links to this repo and feedback via [@amirparsab90](https://t.me/amirparsab90) on Telegram

## Provenance

Data was scraped from the Mahata (مهتا) app backend by reverse-engineering the Android app (`com.arayeh.arak`); see the scraper in the companion repo (`arak_bus_scraper.py`). The app exposes exactly 33 lines / 687 unique stops via its public endpoint — that is the full public dataset as far as the app is concerned.

## Feedback

Issues and PRs are welcome, or ping [@amirparsab90](https://t.me/amirparsab90) on Telegram.

## License

Database & data: [ODbL](LICENSE.md) (same as tehran-metro-data). Website code: MIT.

## Inspired by tehran-metro-data

This project wouldn't exist without [mostafa-kheibary/tehran-metro-data](https://github.com/mostafa-kheibary/tehran-metro-data) — the Tehran metro station dataset that first packaged an Iranian transit network as a single, graph-shaped, human-readable JSON file. The `stations`/`routes` layout here, stop codes as keys with `relations` to neighbors, and the ODbL licensing choice all follow its lead — applied to a different city and a different mode: buses in Arak instead of metros in Tehran.
