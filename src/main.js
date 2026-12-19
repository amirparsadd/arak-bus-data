import "./style.css";

const GH_REPO = "https://github.com/amirparsadd/arak-bus-data";
document.getElementById("gh-link").href = GH_REPO;

// Persian/Arabic labels need the RTL text plugin for proper bidi + glyph
// shaping (without it, characters render disconnected & reversed).
maplibregl.setRTLTextPlugin(
  "https://cdn.jsdelivr.net/npm/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js",
  true // lazy: only fetch when RTL text is first encountered
);

const SNAPP_STYLE = "https://tile.snappmaps.ir/styles/snapp-style-v4.2.0/style.json";
// OSM raster style (fallback basemap; Snapp's own site renders their vector style
// via MapLibre — we do the same, so their tiles work exactly like their site)
const OSM_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256, maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [
    {id: "osm", type: "raster", source: "osm"},
  ],
};

const map = new maplibregl.Map({
  container: "map",
  style: SNAPP_STYLE,
  center: [49.69, 34.095],
  zoom: 11,
  attributionControl: {compact: true},
});
map.addControl(new maplibregl.NavigationControl({showCompass: false}), "bottom-left");

const WALK_M_PER_MIN = 72, RIDE_MIN_PER_STOP = 1.8, TRANSFER_MIN = 5;
const dirFa = {I: "رفت", O: "برگشت"};
const codeByLabel = {};
let DATA = null, loaded = false;

const EMPTY = {type: "FeatureCollection", features: []};

function addDataSources(){
  if (map.getSource("base-routes")) return;
  map.addSource("base-routes", {type: "geojson", data: EMPTY});
  map.addLayer({
    id: "base-routes-line", type: "line", source: "base-routes",
    filter: ["==", ["get", "kind"], "line"],
    layout: {"line-cap": "round", "line-join": "round"},
    paint: {"line-color": ["get", "color"], "line-width": 4, "line-opacity": .8},
  });
  map.addLayer({
    id: "highlight-line", type: "line", source: "highlight",
    filter: ["==", ["get", "kind"], "line"],
    layout: {"line-cap": "round", "line-join": "round"},
    paint: {"line-color": ["get", "color"], "line-width": 7, "line-opacity": .95},
  });
  map.addLayer({
    id: "highlight-stops", type: "circle", source: "highlight",
    filter: ["==", ["get", "kind"], "stop"],
    paint: {
      "circle-radius": 6,
      "circle-color": "#ffffff",
      "circle-stroke-color": ["get", "color"],
      "circle-stroke-width": 2.5,
    },
  });
  map.addLayer({
    id: "result-line", type: "line", source: "result",
    filter: ["==", ["get", "kind"], "line"],
    layout: {"line-cap": "round", "line-join": "round"},
    paint: {
      "line-color": ["get", "color"],
      "line-width": ["case", ["==", ["get", "walk"], true], 4, 8],
      "line-opacity": .95,
      "line-dasharray": ["case", ["==", ["get", "walk"], true], [2, 2.5], [1, 0]],
    },
  });
  map.addLayer({
    id: "result-stops", type: "circle", source: "result",
    filter: ["==", ["get", "kind"], "stop"],
    paint: {
      "circle-radius": ["case", ["==", ["get", "endpoint"], true], 9, 6],
      "circle-color": ["case", ["==", ["get", "endpoint"], true],
        ["match", ["get", "endpointKind"], "from", "#22c55e", "to", "#ef4444", "#ffffff"],
        "#ffffff"],
      "circle-stroke-color": ["case", ["==", ["get", "endpoint"], true],
        ["match", ["get", "endpointKind"], "from", "#064e3b", "#7f1d1d"],
        ["get", "color"]],
      "circle-stroke-width": 3,
    },
  });
}

// popups for stop markers (works for both highlight & result layers)
let popup = null;
// tap-to-pick: 1st tap sets origin, 2nd tap sets destination & runs the
// route automatically, next tap starts over with a new origin.
let pickState = "from";
map.on("click", e => {
  if (!DATA) return;
  // On mobile, a tap on the map while the sheet is open should dismiss the sheet
  // (the backdrop usually catches this, but guard here too).
  if (isMobile() && document.body.classList.contains("sheet-open")){
    setSheetOpen(false);
    return;
  }
  // clicking a stop marker shows its popup instead of picking
  const feats = map.queryRenderedFeatures(e.point, {layers: ["result-stops", "highlight-stops"]});
  if (!feats.length){ if (popup) popup.remove(); }
  else {
    const p = feats[0].properties || {};
    if (popup) popup.remove();
    popup = new maplibregl.Popup({maxWidth: "260px"})
      .setLngLat(e.lngLat)
      .setHTML(`<div dir="rtl" style="font-family:Vazirmatn,sans-serif;text-align:right">${p.popup || ""}</div>`)
      .addTo(map);
    return;
  }
  const which = pickState === "from" ? "from" : "to";
  const nearest = nearestStop([e.lngLat.lng, e.lngLat.lat]);
  const el = document.getElementById(which);
  el.value = nearest.label;
  el.dataset.walk = JSON.stringify({lat: e.lngLat.lat, lng: e.lngLat.lng, dist: Math.round(nearest.dist), code: nearest.code});
  const legend = document.getElementById("legend");
  if (which === "from"){
    pickState = "to";
    if (legend) legend.innerHTML = `<b>📍 مبدأ:</b> نزدیک‌ترین ایستگاه «${nearest.station.name}» — حالا مقصد را روی نقشه کلیک کنید.`;
  } else {
    pickState = "from";
    if (legend) legend.innerHTML = `<b>🧭 مسیریابی…</b>`;
    document.querySelector('.tab[data-tab="route"]')?.click();
    doRoute();
    if (isMobile()) setSheetOpen(true);
  }
});
map.on("mouseenter", () => {});
for (const id of ["result-stops", "highlight-stops"])
  map.on("mouseenter", id, () => map.getCanvas().style.cursor = "pointer");
for (const id of ["result-stops", "highlight-stops"])
  map.on("mouseleave", id, () => map.getCanvas().style.cursor = "");

// basemap switcher
let curBasemap = "snapp";
const basemapBtn = document.createElement("button");
basemapBtn.type = "button";
basemapBtn.className = "basemap-switch";
basemapBtn.style.cssText = "background:rgba(20,26,41,.94);border:1px solid #2a3550;border-radius:10px;padding:9px 12px;font:700 12px Vazirmatn,sans-serif;color:#eef2f9;cursor:pointer;min-height:40px;box-shadow:0 6px 18px rgba(0,0,0,.2)";
basemapBtn.textContent = "🗺 نقشه: اسنپ";
basemapBtn.onclick = () => {
  curBasemap = curBasemap === "snapp" ? "osm" : "snapp";
  map.setStyle(curBasemap === "snapp" ? SNAPP_STYLE : OSM_STYLE, {diff: false});
  basemapBtn.textContent = curBasemap === "snapp" ? "🗺 نقشه: اسنپ" : "🗺 نقشه: OSM";
};
const btnContainer = document.createElement("div");
btnContainer.className = "basemap-switch-wrap";
btnContainer.style.cssText = "position:absolute;top:calc(12px + env(safe-area-inset-top));inset-inline-end:12px;z-index:4";
btnContainer.appendChild(basemapBtn);
document.getElementById("map").appendChild(btnContainer);

map.on("style.load", () => {
  // re-register our data sources/layers after every style swap
  if (!map.getSource("highlight")) map.addSource("highlight", {type: "geojson", data: EMPTY});
  if (!map.getSource("result")) map.addSource("result", {type: "geojson", data: EMPTY});
  addDataSources();
  if (loaded){
    if (DATA) redrawBase();
    if (focusedCode) redrawHighlight(focusedCode);
  }
});

function fc(features){ return {type: "FeatureCollection", features}; }
function lineFeat(coords, props){ return {type: "Feature", geometry: {type: "LineString", coordinates: coords}, properties: props}; }
function pointFeat(lng, lat, props){ return {type: "Feature", geometry: {type: "Point", coordinates: [lng, lat]}, properties: props}; }
function fmtFare(v){ return v ? v.toLocaleString("fa-IR") + " ریال" : "—"; }
function fmtMin(m){ m = Math.round(m); return m >= 60 ? `${Math.floor(m/60)} ساعت و ${m%60} دقیقه` : `${m} دقیقه`; }
function distM(a, b){
  const R = 6371000, rad = Math.PI/180;
  const dLat = (b[1]-a[1])*rad, dLng = (b[0]-a[0])*rad, la = a[1]*rad, lb = b[1]*rad;
  const h = Math.sin(dLat/2)**2 + Math.cos(la)*Math.cos(lb)*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}
function shapeCoords(r, dir){ return (r.shape?.[dir === "inbound" ? "I" : "O"] || []); } // [lng,lat,code]

function fitBbox(bbox){
  const mobile = isMobile();
  const sheetOpen = document.body.classList.contains("sheet-open");
  const bottomPad = mobile ? (sheetOpen ? Math.round(window.innerHeight * 0.45) : 120) : 60;
  const topPad = mobile ? 80 : 60;
  map.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], {
    padding: {top: topPad, right: 40, bottom: bottomPad, left: 40},
    duration: 600,
    maxZoom: 15,
  });
}
function bboxOf(coords){ // coords: [[lng,lat],...]
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for (const [x,y] of coords){ if(x<x0)x0=x; if(y<y0)y0=y; if(x>x1)x1=x; if(y>y1)y1=y; }
  return [x0,y0,x1,y1];
}

/* ---------------- data boot ---------------- */
fetch("data/arak-bus-data.json")
  .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
  .then(d => { DATA = d; init(); })
  .catch(e => {
    console.error("failed to load arak-bus-data.json:", e);
    const l = document.getElementById("loading");
    if (l) l.textContent = "خطا در بارگذاری داده‌ها — صفحه را از یک سرور وب باز کنید (npm run dev یا GitHub Pages)، نه مستقیم از فایل.";
  });

let focusedCode = null;

function init(){
  const m = DATA.metadata;
  document.getElementById("meta-sub").textContent = `${m.routeCount} خط (${m.activeRouteCount} فعال) · ${m.stationCount} ایستگاه`;
  document.getElementById("legend").innerHTML =
    `<b>راهنما</b> — <span style="color:#3E9F4C">━</span> مسیر خط · <span style="color:#3b82f6">●</span> ایستگاه<br>برای مسیریابی: اولین کلیک روی نقشه مبدأ، دومین کلیک مقصد می‌شود.`;

  redrawBase();

  const list = document.getElementById("route-list");
  for (const [code, r] of Object.entries(DATA.routes)){
    const div = document.createElement("div");
    div.className = "route-item" + (r.active ? "" : " inactive");
    div.dataset.code = code;
    div.dataset.text = code + " " + r.name;
    div.innerHTML = `<span class="chip" style="background:${r.color}">${code}</span>
      <span>${r.name}</span><small>${r.active ? (r.fare.base||0).toLocaleString("fa-IR") : "بدون داده"}</small>`;
    div.onclick = () => focusRoute(code);
    list.appendChild(div);
  }

  const dl = document.getElementById("stations-list");
  const seen = new Set();
  for (const [code, st] of Object.entries(DATA.stations).sort((a,b) => a[1].name.localeCompare(b[1].name, "fa"))){
    const label = seen.has(st.name) ? `${st.name} (${code})` : st.name;
    seen.add(st.name); codeByLabel[label] = code;
    const o = document.createElement("option"); o.value = label; dl.appendChild(o);
  }

  document.querySelectorAll(".tab").forEach(t => t.onclick = () => {
    document.querySelectorAll(".tab").forEach(x => x.classList.toggle("active", x === t));
    document.getElementById("tab-lines").style.display = t.dataset.tab === "lines" ? "" : "none";
    document.getElementById("tab-route").style.display = t.dataset.tab === "route" ? "" : "none";
    if (isMobile()) setSheetOpen(true);
  });
  if (isMobile()) setSheetOpen(false);

  document.getElementById("search").oninput = e => {
    const q = e.target.value.trim();
    document.querySelectorAll(".route-item").forEach(el =>
      el.style.display = !q || el.dataset.text.includes(q) || el.textContent.includes(q) ? "" : "none");
  };
  document.getElementById("swap").onclick = () => {
    const f = document.getElementById("from"), t = document.getElementById("to");
    [f.value, t.value] = [t.value, f.value]; [f.dataset.walk, t.dataset.walk] = [t.dataset.walk, f.dataset.walk];
  };
  document.getElementById("find").onclick = () => {
    clearHighlight();
    doRoute();
    if (isMobile()) setSheetOpen(true);
  };
  [document.getElementById("from"), document.getElementById("to")].forEach(i =>
    i.addEventListener("keydown", e => { if (e.key === "Enter") doRoute(); }));

  loaded = true;
  const l = document.getElementById("loading"); if (l) l.remove();
}

function redrawBase(){
  if (!map.getSource("base-routes")) return;
  const feats = [];
  for (const [code, r] of Object.entries(DATA.routes)){
    if (!r.active) continue;
    for (const dir of ["I", "O"]){
      const coords = (r.shape?.[dir] || []).map(p => [p[0], p[1]]);
      if (coords.length >= 2)
        feats.push(lineFeat(coords, {kind: "line", color: r.color,
          popup: `<b>خط ${code}: ${r.name}</b><br>کرایه: ${fmtFare(r.fare.base)}`}));
    }
  }
  map.getSource("base-routes").setData(fc(feats));
  const mobile = isMobile();
  map.fitBounds(bboxOf(feats.flatMap(f => f.geometry.coordinates)), {
    padding: mobile ? {top: 70, right: 24, bottom: 110, left: 24} : 30,
    duration: 0,
  });
}

function redrawHighlight(code){
  if (!map.getSource("highlight")) return;
  const r = DATA.routes[code];
  const feats = [];
  const coords = [];
  for (const dir of ["I", "O"]){
    const c = (r.shape?.[dir] || []).map(p => [p[0], p[1]]);
    if (c.length >= 2){
      feats.push(lineFeat(c, {kind: "line", color: r.color, popup: `${r.name} (${dirFa[dir] || dir})`}));
      coords.push(...c);
    }
  }
  for (const label of ["inbound","outbound"])
    for (const scode of (r[label]?.stops || [])){
      const st = DATA.stations[scode];
      if (!st) continue;
      coords.push([st.longitude, st.latitude]);
      feats.push(pointFeat(st.longitude, st.latitude, {kind: "stop", color: r.color,
        popup: `<b>${st.name}</b><br>خط ${code} — ${r.name}<br>کرایه: ${fmtFare(r.fare.base)}`}));
    }
  map.getSource("highlight").setData(fc(feats));
  if (coords.length) fitBbox(bboxOf(coords));
  document.getElementById("legend").innerHTML =
    `<b style="color:${r.color}">■</b> <b>خط ${code}: ${r.name}</b><br>
     کرایه: ${fmtFare(r.fare.base)} · رفت: ${(r.inbound?.stops || []).length} ایستگاه · برگشت: ${(r.outbound?.stops || []).length} ایستگاه` +
    (r.inbound?.firstBus ? `<br>سرویس: ${r.inbound.firstBus} تا ${r.inbound.lastBus}` : "") +
    (r.note ? `<br><span style="color:var(--warn)">⚠ ${r.note}</span>` : "");
  if (isMobile()) setSheetOpen(false);
}

function nearestStop(ll){
  let best = null, bestD = Infinity, bestCode = null;
  for (const [code, st] of Object.entries(DATA.stations)){
    if (st.latitude == null) continue;
    const d = distM(ll, [st.longitude, st.latitude]);
    if (d < bestD){ bestD = d; best = st; bestCode = code; }
  }
  let label = best.name;
  for (const [l, c] of Object.entries(codeByLabel)) if (c === bestCode){ label = l; break; }
  return {code: bestCode, label, dist: bestD, station: best};
}

/* ---- graph: ride edges + short walk edges ---- */
let GRAPH = null;
function buildGraph(){
  if (GRAPH) return GRAPH;
  const adj = new Map();
  const add = (a, e) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(e); };
  for (const [code, r] of Object.entries(DATA.routes)){
    if (!r.active) continue;
    for (const dir of ["inbound", "outbound"]){
      const seq = r[dir]?.stops || [];
      for (let i = 0; i + 1 < seq.length; i++){
        add(seq[i],   {to: seq[i+1], kind: "ride", route: code, dir});
        add(seq[i+1], {to: seq[i],   kind: "ride", route: code, dir});
      }
    }
  }
  const stops = Object.entries(DATA.stations).filter(([,s]) => s.latitude != null);
  for (let i = 0; i < stops.length; i++){
    const [ca, a] = stops[i];
    for (let j = i + 1; j < stops.length; j++){
      const [cb, b] = stops[j];
      if (distM([a.longitude, a.latitude], [b.longitude, b.latitude]) <= 200){
        add(ca, {to: cb, kind: "walk"}); add(cb, {to: ca, kind: "walk"});
      }
    }
  }
  GRAPH = adj;
  return adj;
}
function walkMinutes(a, b){
  const A = DATA.stations[a], B = DATA.stations[b];
  return distM([A.longitude, A.latitude], [B.longitude, B.latitude]) / WALK_M_PER_MIN;
}

function doRoute(){
  const fEl = document.getElementById("from"), tEl = document.getElementById("to");
  const fromCode = codeByLabel[fEl.value.trim()] || fEl.value.trim();
  const toCode = codeByLabel[tEl.value.trim()] || tEl.value.trim();
  const fromWalk = fEl.dataset.walk ? JSON.parse(fEl.dataset.walk) : null;
  const toWalk = tEl.dataset.walk ? JSON.parse(tEl.dataset.walk) : null;
  const box = document.getElementById("route-result");
  if (!DATA.stations[fromCode]){ box.innerHTML = `<div class="hint" style="color:var(--warn)">ایستگاه مبدأ پیدا نشد.</div>`; return; }
  if (!DATA.stations[toCode]){ box.innerHTML = `<div class="hint" style="color:var(--warn)">ایستگاه مقصد پیدا نشد.</div>`; return; }
  if (fromCode === toCode){ box.innerHTML = `<div class="hint">مبدأ و مقصد یکسان هستند.</div>`; return; }

  const adj = buildGraph();
  // state-space Dijkstra: track the route currently boarded so transfers are
  // penalized (wait + board). Without it the optimizer zigzags across lines
  // and invents absurd multi-route journeys with inflated fares.
  const key = (n, r) => `${n}|${r ?? ""}`;
  const dist = new Map(), prev = new Map();
  dist.set(key(fromCode, null), 0);
  const pq = [[0, fromCode, null]]; // [minutes, node, boarded route (null = on foot)]
  while (pq.length){
    pq.sort((a, b) => a[0] - b[0]);
    const [c, node, cur] = pq.shift();
    const k = key(node, cur);
    if (c > (dist.get(k) ?? Infinity)) continue;
    if (node === toCode) break;
    for (const e of adj.get(node) || []){
      const nr = e.kind === "ride" ? e.route : null;
      const nc = c + (e.kind === "ride"
        ? RIDE_MIN_PER_STOP + (cur === e.route ? 0 : TRANSFER_MIN)
        : walkMinutes(node, e.to));
      const nk = key(e.to, nr);
      if (nc < (dist.get(nk) ?? Infinity)){
        dist.set(nk, nc);
        prev.set(nk, {pk: k, from: node, to: e.to, kind: e.kind, route: e.route, dir: e.dir});
        pq.push([nc, e.to, nr]);
      }
    }
  }
  let bestK = null, bestD = Infinity;
  for (const [k, d] of dist){
    const n = k.slice(0, k.indexOf("|"));
    if (n === toCode && d < bestD){ bestD = d; bestK = k; }
  }
  if (!bestK){ box.innerHTML = `<div class="hint" style="color:var(--err)">مسیری بین این دو ایستگاه یافت نشد.</div>`; return; }
  const path = [];
  for (let k = bestK; k !== key(fromCode, null); k = prev.get(k).pk){
    const p = prev.get(k);
    path.unshift({from: p.from, to: p.to, kind: p.kind, route: p.route, dir: p.dir});
  }
  const legs = [];
  for (const s of path){
    const last = legs[legs.length - 1];
    if (last && last.kind === "ride" && s.kind === "ride" && last.route === s.route && last.dir === s.dir) last.stops.push(s.to);
    else legs.push({kind: s.kind, route: s.route, dir: s.dir, stops: [s.from, s.to]});
  }
  let totalMin = bestD;
  if (fromWalk) totalMin += fromWalk.dist / WALK_M_PER_MIN;
  if (toWalk) totalMin += toWalk.dist / WALK_M_PER_MIN;
  // fare: each distinct route billed once
  const usedRoutes = [...new Set(legs.filter(l => l.kind === "ride").map(l => l.route))];
  const totalFare = usedRoutes.reduce((a, c) => a + (DATA.routes[c].fare.base || 0), 0);

  let html = "";
  if (fromWalk) html += walkStep(`${fmtMin(fromWalk.dist/WALK_M_PER_MIN)} پیاده تا «${DATA.stations[fromCode].name}» (${fromWalk.dist} متر)`);
  const fareShown = new Set(); // each route is billed once per journey
  html += legs.map(l => {
    if (l.kind === "walk") return walkStep(`پیاده از «${DATA.stations[l.stops[0]].name}» تا «${DATA.stations[l.stops[1]].name}» (${fmtMin(walkMinutes(l.stops[0], l.stops[1]))})`);
    const r = DATA.routes[l.route];
    const onboard = DATA.stations[l.stops[0]].name, off = DATA.stations[l.stops[l.stops.length-1]].name;
    const firstRide = !fareShown.has(l.route);
    fareShown.add(l.route);
    return `<div class="step"><span class="chip" style="background:${r.color}">${l.route}</span>
      <div><b>${r.name}</b><br>سوار در «${onboard}» — ${l.stops.length - 1} ایستگاه تا «${off}»${dirFa[l.dir] ? ` (${dirFa[l.dir]})` : ""}
      ${firstRide ? `<br><small style="color:var(--muted)">کرایه: ${fmtFare(r.fare.base)}</small>` : ""}</div></div>`;
  }).join("");
  if (toWalk) html += walkStep(`${fmtMin(toWalk.dist/WALK_M_PER_MIN)} پیاده از «${DATA.stations[toCode].name}» تا مقصد (${toWalk.dist} متر)`);
  html += `<div class="total">زمان تقریبی: <b>${fmtMin(totalMin)}</b> · <b>${usedRoutes.length}</b> خط${usedRoutes.length > 1 ? " (جابه‌جایی)" : ""} · جمع کرایه: <b>${totalFare.toLocaleString("fa-IR")} ریال</b></div>`;
  box.innerHTML = html;

  // ---- draw result ----
  if (!map.getSource("result")) return;
  const feats = [];
  const coords = [];
  if (fromWalk){
    feats.push(pointFeat(fromWalk.lng, fromWalk.lat, {kind: "stop", endpoint: true, endpointKind: "from", popup: "<b>مبدأ</b>"}));
    feats.push(lineFeat([[fromWalk.lng, fromWalk.lat], [DATA.stations[fromCode].longitude, DATA.stations[fromCode].latitude]],
      {kind: "line", walk: true, color: "#22c55e"}));
    coords.push([fromWalk.lng, fromWalk.lat]);
  }
  for (const l of legs){
    if (l.kind === "walk"){
      const A = DATA.stations[l.stops[0]], B = DATA.stations[l.stops[1]];
      feats.push(lineFeat([[A.longitude, A.latitude], [B.longitude, B.latitude]], {kind: "line", walk: true, color: "#22c55e"}));
      coords.push([A.longitude, A.latitude], [B.longitude, B.latitude]);
      continue;
    }
    const r = DATA.routes[l.route];
    // slice the ridden segment of the shape using stop codes
    let seg = null;
    for (const dir of [l.dir, l.dir === "inbound" ? "outbound" : "inbound"]){
      const full = shapeCoords(r, dir);
      const i0 = full.findIndex(p => String(p[2]) === String(l.stops[0]));
      const i1 = full.findIndex(p => String(p[2]) === String(l.stops[l.stops.length-1]));
      if (i0 >= 0 && i1 > i0){ seg = full.slice(i0, i1 + 1).map(p => [p[0], p[1]]); break; }
      if (i1 >= 0 && i0 > i1){ seg = full.slice(i1, i0 + 1).reverse().map(p => [p[0], p[1]]); break; }
    }
    if (seg && seg.length >= 2){
      feats.push(lineFeat(seg, {kind: "line", color: r.color, popup: `خط ${l.route} — ${r.name}`}));
      coords.push(...seg);
    } else {
      const cs = l.stops.map(c => DATA.stations[c]).filter(s => s);
      for (let i = 0; i + 1 < cs.length; i++){
        feats.push(lineFeat([[cs[i].longitude, cs[i].latitude],[cs[i+1].longitude, cs[i+1].latitude]], {kind: "line", color: r.color}));
        coords.push([cs[i].longitude, cs[i].latitude]);
      }
    }
    const first = DATA.stations[l.stops[0]], lastS = DATA.stations[l.stops[l.stops.length-1]];
    feats.push(pointFeat(first.longitude, first.latitude, {kind: "stop", color: r.color, popup: `<b>${first.name}</b><br>سوار خط ${l.route} — ${r.name}`}));
    feats.push(pointFeat(lastS.longitude, lastS.latitude, {kind: "stop", color: r.color, popup: `<b>${lastS.name}</b><br>پیاده از خط ${l.route} — ${r.name}`}));
  }
  if (toWalk){
    feats.push(pointFeat(toWalk.lng, toWalk.lat, {kind: "stop", endpoint: true, endpointKind: "to", popup: "<b>مقصد</b>"}));
    feats.push(lineFeat([[DATA.stations[toCode].longitude, DATA.stations[toCode].latitude], [toWalk.lng, toWalk.lat]],
      {kind: "line", walk: true, color: "#22c55e"}));
    coords.push([toWalk.lng, toWalk.lat]);
  }
  map.getSource("result").setData(fc(feats));
  if (coords.length) fitBbox(bboxOf(coords));
}
function walkStep(text){ return `<div class="step"><span>🚶</span><div>${text}</div></div>`; }

function clearResult(){
  if (map.getSource("result")) map.getSource("result").setData(EMPTY);
  document.getElementById("route-result").innerHTML = "";
}
function clearHighlight(){
  if (map.getSource("highlight")) map.getSource("highlight").setData(EMPTY);
  focusedCode = null;
  document.querySelectorAll(".route-item").forEach(el => el.classList.remove("active"));
}

function focusRoute(code){
  clearResult(); clearHighlight();
  focusedCode = code;
  redrawHighlight(code);
}

function isMobile(){ return window.innerWidth <= 860; }
function setSheetOpen(open){
  document.body.classList.toggle("sheet-open", open);
  const btn = document.getElementById("menu-btn");
  if (btn) btn.setAttribute("aria-expanded", String(open));
  const label = document.getElementById("sheet-grip-label");
  if (label) label.textContent = open ? "🚌 اتوبوس اراک — بستن پنل" : "🚌 اتوبوس اراک — باز کردن منو";
}
function toggleSheet(){ setSheetOpen(!document.body.classList.contains("sheet-open")); }

document.getElementById("menu-btn").onclick = () => setSheetOpen(true);
document.getElementById("sheet-grip").onclick = (e) => {
  if (e.target.closest("#sheet-close")) { setSheetOpen(false); return; }
  toggleSheet();
};
document.getElementById("sheet-grip").onkeydown = (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSheet(); }
};
document.getElementById("sheet-close").onclick = (e) => { e.stopPropagation(); setSheetOpen(false); };
document.getElementById("sheet-backdrop").onclick = () => setSheetOpen(false);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setSheetOpen(false); });

// debug/testing handle
window.__arak = {get map(){ return map; }, get DATA(){ return DATA; }};
