// Live weather for the map: fetches the readings, puts them in plain units, and works out where the sun is.
// viewer.js draws with them. Everything is free and needs no key or account:
//   open-meteo.com      current conditions, recent snowfall and a snow-depth fallback (weather models, adjusted to the property's height)
//   NOAA NOHRSC         snow depth, from the national snow analysis (1 km squares, updated through the day)
//   weather.gov         the National Weather Service forecast for this spot, for conditions when Open-Meteo doesn't answer
// Only the coordinates below are sent, rounded to about half a mile. Nothing about the visitor is.
const Weather = (() => {
  const LAT = 43.13, LON = -72.70, ELEV = 477;  // the house, in metres above sea level
  const STALE = 3 * 3600e3, KEY = "mc-weather";
  // WMO weather codes: [highest code in the group, look, strength 0 to 1, words]
  const CODES = { 0: ["sun", 0, "Clear"], 1: ["sun", 0, "Mostly clear"], 2: ["partly", 0, "Partly cloudy"], 3: ["cloud", 0, "Cloudy"], 45: ["fog", 0.7, "Fog"], 48: ["fog", 0.8, "Freezing fog"],
    51: ["rain", 0.15, "Light drizzle"], 53: ["rain", 0.25, "Drizzle"], 55: ["rain", 0.35, "Heavy drizzle"], 56: ["rain", 0.2, "Freezing drizzle"], 57: ["rain", 0.35, "Freezing drizzle"],
    61: ["rain", 0.35, "Light rain"], 63: ["rain", 0.65, "Rain"], 65: ["rain", 1, "Heavy rain"], 66: ["rain", 0.4, "Freezing rain"], 67: ["rain", 0.8, "Heavy freezing rain"],
    71: ["snow", 0.35, "Light snow"], 73: ["snow", 0.65, "Snow"], 75: ["snow", 1, "Heavy snow"], 77: ["snow", 0.3, "Snow grains"], 80: ["rain", 0.4, "Light showers"], 81: ["rain", 0.65, "Showers"],
    82: ["rain", 1, "Heavy showers"], 85: ["snow", 0.45, "Snow showers"], 86: ["snow", 0.9, "Heavy snow showers"], 95: ["storm", 0.8, "Thunderstorm"], 96: ["storm", 0.9, "Thunderstorm with hail"], 99: ["storm", 1, "Thunderstorm with hail"] };
  const look = code => { const c = CODES[code] || CODES[3]; return { kind: c[0], strength: c[1], words: c[2] }; };
  const num = v => typeof v === "number" && isFinite(v) ? v : null;
  async function json(url) { const stop = new AbortController(), t = setTimeout(() => stop.abort(), 12000);
    try { const r = await fetch(url, { signal: stop.signal, cache: "no-store" }); if (!r.ok) throw new Error(r.status); return await r.json(); } finally { clearTimeout(t); } }

  async function conditions() {
    const j = await json(`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&elevation=${ELEV}&timeformat=unixtime&timezone=America%2FNew_York&past_days=2&forecast_days=1` +
      "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,is_day&hourly=snowfall,snow_depth"), c = j.current, h = j.hourly, now = Date.now() / 1000;
    if (num(c.temperature_2m) === null) throw new Error("no reading");
    const sum = hours => { let s = 0; h.time.forEach((t, q) => { if (t <= now + 1800 && t > now - hours * 3600) s += num(h.snowfall[q]) || 0; }); return s / 2.54; };
    const since = t0 => { let s = 0; h.time.forEach((t, q) => { if (t <= now + 1800 && t > t0 / 1000) s += num(h.snowfall[q]) || 0; }); return s / 2.54; };
    let model = null; h.time.forEach((t, q) => { if (t <= now + 1800 && num(h.snow_depth[q]) !== null) model = h.snow_depth[q] * 39.37; });
    const F = v => v * 9 / 5 + 32, mph = v => num(v) === null ? null : v / 1.609344;
    return { at: c.time * 1000, code: c.weather_code, temp: F(c.temperature_2m), feels: num(c.apparent_temperature) === null ? null : F(c.apparent_temperature), humid: num(c.relative_humidity_2m), cloud: (num(c.cloud_cover) || 0) / 100,
      wind: mph(c.wind_speed_10m), gust: mph(c.wind_gusts_10m), from: num(c.wind_direction_10m), new24: sum(24), new48: sum(48), model, since, feed: "open-meteo" };
  }
  // the National Weather Service forecast grid: each figure is a list of [start/length, value], and the one covering this moment is used
  async function backup() {
    const p = (await json("https://api.weather.gov/gridpoints/ALY/104,91")).properties, now = Date.now();
    const at = k => { for (const v of (p[k] || { values: [] }).values) { const [a, d] = v.validTime.split("/"), m = d.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/), t = Date.parse(a); if (now >= t && now < t + ((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600e3) return v.value; } return null; };
    const temp = num(at("temperature")); if (temp === null) throw new Error("no reading"); const F = v => v * 9 / 5 + 32, mph = v => num(v) === null ? null : v / 1.609344, cloud = (num(at("skyCover")) || 0) / 100, feels = num(at("apparentTemperature"));
    let code = cloud < 0.12 ? 0 : cloud < 0.3 ? 1 : cloud < 0.7 ? 2 : 3;
    for (const w of at("weather") || []) { if (!w.weather || !/^(definite|likely|occasional|numerous|widespread|areas|periods|frequent|intermittent)$/.test(w.coverage || "definite")) continue; const n = /heavy/.test(w.intensity) ? 2 : /moderate/.test(w.intensity) ? 1 : 0;
      const c = /thunder/.test(w.weather) ? 95 : /snow_showers/.test(w.weather) ? [85, 85, 86][n] : /snow/.test(w.weather) ? [71, 73, 75][n] : /freezing_rain|sleet/.test(w.weather) ? [66, 66, 67][n] : /freezing_drizzle/.test(w.weather) ? 56 : /drizzle/.test(w.weather) ? [51, 53, 55][n] : /rain_showers/.test(w.weather) ? [80, 81, 82][n] : /rain/.test(w.weather) ? [61, 63, 65][n] : /fog/.test(w.weather) ? 45 : 0; code = Math.max(code, c); }
    return { at: now, code, temp: F(temp), feels: feels === null ? null : F(feels), humid: num(at("relativeHumidity")), cloud, wind: mph(at("windSpeed")), gust: mph(at("windGust")), from: num(at("windDirection")), new24: null, new48: null, model: null, feed: "nws" };
  }
  // NOAA's answer is the depth in metres at the point (layer 3) and the time the analysis is for, in UTC (layer 2)
  async function noaaSnow() {
    const j = await json("https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/identify?f=json&geometryType=esriGeometryPoint&sr=4326&tolerance=1&imageDisplay=400,400,96&returnGeometry=false&layers=all:2,3" +
      `&geometry=${LON},${LAT}&mapExtent=${LON - 0.05},${LAT - 0.05},${LON + 0.05},${LAT + 0.05}`);
    const by = id => ((j.results || []).find(r => r.layerId === id) || { attributes: {} }).attributes, m = parseFloat(by(3)["Service Pixel Value"]), d = /^(\d+)\/(\d+)\/(\d+) (\d+):(\d+):\d+ ([AP])M$/.exec(by(2).idp_validtime || "");
    if (!(m >= 0 && m < 20) || !d) return null; const at = Date.UTC(+d[3], d[1] - 1, +d[2], d[4] % 12 + (d[6] === "P" ? 12 : 0), +d[5]); return Date.now() - at < 48 * 3600e3 ? { inches: m * 39.37, at } : null;
  }

  const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } };
  // the last readings saved here, if they are under 3 hours old: shown at once while new ones load, and used without a connection
  function last() { const o = kept(); return o && Date.now() - o.at < STALE ? finish(o) : null; }
  // the newest readings. NOAA can take ten seconds or more, so show() gets the conditions as soon as they arrive, with the snow depth last known, and load() ends with both
  async function load(show) {
    const snow = noaaSnow().catch(() => null), old = kept(); let r;
    try { r = await conditions().catch(backup); } catch (e) { return last(); }
    const since = r.since; delete r.since; const lay = n => { if (n) { r.noaa = n; n.added = since ? since(n.at) : n.added || 0; } try { localStorage.setItem(KEY, JSON.stringify(r)); } catch (e) {} return finish(r); };  // added: snow that fell after NOAA's analysis
    const known = old && old.noaa && Date.now() - old.noaa.at < 36 * 3600e3 ? old.noaa : null, first = lay(known); if (show) show(first); return lay(await snow || known);
  }
  function finish(r) { return { ...r, ...look(r.code), depth: r.noaa ? r.noaa.inches + (r.noaa.added || 0) : r.model, source: r.noaa ? "noaa" : r.model === null ? null : "model" }; }

  // ?weather=snow&depth=14&hour=13 shows a made-up sample, labelled as one, to see what other weather looks like
  function sample() {
    const q = new URLSearchParams(location.search), k = q.get("weather"); if (!k) return null;
    const code = { sun: 0, partly: 2, cloud: 3, fog: 45, drizzle: 53, rain: 63, downpour: 65, snow: 73, blizzard: 75, storm: 95 }[k]; if (code === undefined) return null;
    const d = Math.max(0, Math.min(120, parseFloat(q.get("depth")) || 0)), cold = d > 0 || k === "snow" || k === "blizzard", hour = q.has("hour") ? parseFloat(q.get("hour")) : 13, at = new Date(); at.setUTCHours(0, 0, 0, 0);
    const winter = cold ? at : new Date(Date.UTC(at.getUTCFullYear(), 6, 10));
    return finish({ sample: true, at: winter.getTime() + (hour + (cold ? 5 : 4)) * 3600e3, code, temp: cold ? 24 : 68, feels: cold ? 15 : 68, humid: 70, cloud: { 0: 0.05, 2: 0.45 }[code] ?? 1, wind: 7, gust: 14, from: 300, new24: cold && code > 70 ? 4 : 0, new48: cold && code > 70 ? 6 : 0, model: d, feed: "sample" });
  }

  // where the sun is: compass bearing and height above the horizon, in radians (good to about a quarter of a degree)
  function sunAt(ms) {
    const R = Math.PI / 180, d = ms / 86400000 - 10957.5, g = (357.529 + 0.98560028 * d) * R, q = 280.459 + 0.98564736 * d, l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R, e = 23.439 * R;
    const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l)), ha = (((18.697374558 + 24.06570982441908 * d) * 15 + LON) * R) - ra, la = LAT * R;
    return { up: Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)), bearing: Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha)) };
  }
  return { load, last, sample, sunAt, STALE };
})();
