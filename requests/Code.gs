/**
 * Saves requests written in the Maple Chase viewer as rows ("tickets") in the Google Sheet this script belongs to.
 * It lives in that sheet (Extensions > Apps Script) and is deployed as a web app; this file is the reference copy.
 * It then signals Claude's scheduled task to start on the new ticket. The signal carries no request text. The task's address and token are kept in
 * this script's own settings (Project Settings > Script Properties: FIRE_URL and FIRE_TOKEN), never in this file. Without them it only saves.
 * The line below limits its Google permission to that one sheet, plus calling an outside address for the signal.
 * @OnlyCurrentDoc
 */
const HEAD = ["Ticket", "Received", "From", "Request", "Screen", "Status", "Result", "ID"];
const PER_DAY = 40, MAX_OPEN = 200;  // anyone with the map's link can write here, so a flood stops at these counts
const SIGNAL_GAP = 36e5, SIGNALS_PER_DAY = 6;   // at most one signal an hour and six a day; the nightly run picks up the rest

function doPost(e) {
  let saved = null, signal = false;
  let r; try { r = JSON.parse(e.postData.contents); } catch (err) { return answer({ ok: false, why: "bad" }); }
  const id = String(r.id || ""), text = tidy(r.text, 1000), from = tidy(r.from, 40), screen = tidy(r.screen, 60);
  if (!/^[a-z0-9]{8,40}$/.test(id) || text.length < 3) return answer({ ok: false, why: "bad" });
  const lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) return answer({ ok: false, why: "busy" });
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (!sheet.getLastRow()) sheet.appendRow(HEAD);
    const rows = sheet.getDataRange().getValues().slice(1), same = rows.find(v => v[7] === id);
    if (same) return answer({ ok: true, ticket: same[0] });  // the same request sent twice, after a lost answer
    const dayAgo = Date.now() - 864e5;
    if (rows.filter(v => v[1] instanceof Date && v[1].getTime() > dayAgo).length >= PER_DAY || rows.filter(v => v[5] === "New").length >= MAX_OPEN) return answer({ ok: false, why: "full" });
    const ticket = rows.reduce((m, v) => Math.max(m, Number(v[0]) || 0), 0) + 1;
    sheet.appendRow([ticket, new Date(), plain(from), plain(text), plain(screen), "New", "", id]);
    SpreadsheetApp.flush(); saved = ticket;
    try { signal = maySignal(); } catch (err) { console.error("signal limits: " + err); }
  } finally { lock.releaseLock(); }
  if (signal) sendSignal();
  return answer({ ok: true, ticket: saved });
}

// true when the limits allow another signal, which it also counts. Called while the lock is held.
function maySignal() {
  const p = PropertiesService.getScriptProperties(); if (!p.getProperty("FIRE_URL") || !p.getProperty("FIRE_TOKEN")) return false;
  const now = Date.now(), sent = JSON.parse(p.getProperty("SIGNALS") || "[]").filter(t => t > now - 864e5);
  if (sent.length >= SIGNALS_PER_DAY || sent.some(t => t > now - SIGNAL_GAP)) return false;
  sent.push(now); p.setProperty("SIGNALS", JSON.stringify(sent)); return true;
}

// a failed signal never loses a request: it is already saved, and the nightly run finds it
function sendSignal() {
  const p = PropertiesService.getScriptProperties();
  try {
    const r = UrlFetchApp.fetch(p.getProperty("FIRE_URL"), { method: "post", contentType: "application/json", muteHttpExceptions: true, payload: JSON.stringify({ text: "A new request was saved." }),
      headers: { Authorization: "Bearer " + p.getProperty("FIRE_TOKEN"), "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01" } });
    if (r.getResponseCode() >= 300) console.error("signal refused: " + r.getResponseCode());
  } catch (err) { console.error("signal failed: " + err); }
}

function doGet() { return answer({ ok: true }); }
function tidy(v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max); }
// the leading apostrophe makes the sheet keep it as text, so a request can't become a formula
function plain(t) { return t ? "'" + t : ""; }
function answer(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
