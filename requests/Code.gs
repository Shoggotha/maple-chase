/**
 * Saves requests written in the Maple Chase viewer as rows ("tickets") in the Google Sheet this script belongs to.
 * It lives in that sheet (Extensions > Apps Script) and is deployed as a web app; this file is the reference copy.
 * The line below limits its Google permission to that one sheet. It never sends any saved request back out.
 * @OnlyCurrentDoc
 */
const HEAD = ["Ticket", "Received", "From", "Request", "Screen", "Status", "Result", "ID"];
const PER_DAY = 40, MAX_OPEN = 200;  // anyone with the map's link can write here, so a flood stops at these counts

function doPost(e) {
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
    SpreadsheetApp.flush();
    return answer({ ok: true, ticket });
  } finally { lock.releaseLock(); }
}

function doGet() { return answer({ ok: true }); }
function tidy(v, max) { return String(v == null ? "" : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max); }
// the leading apostrophe makes the sheet keep it as text, so a request can't become a formula
function plain(t) { return t ? "'" + t : ""; }
function answer(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
