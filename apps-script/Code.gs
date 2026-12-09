/**
 * Prediccions 2027 · API sobre Google Sheets
 *
 * Pestanyes que llegeix:
 *   Jugadors   : token | nom | enllaç
 *   Preguntes  : id | tipus (sino|numero|persona) | categoria | pregunta | ajuda | min | max | pas | unitat
 *   Respostes  : token | jugador | pregunta | valor | actualitzat   (l'omple l'script)
 *
 * Desplega-ho com a "Aplicació web": Executa com a = Jo, Qui hi té accés = Qualsevol persona.
 */

const DEADLINE = new Date('2027-01-01T23:59:59+01:00');   // després d'això no es pot desar res
const APP_URL = '';   // opcional: l'URL de la web (per generar els enllaços personals)

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'init') return json(init(p.u));
  return json({ ok: false, error: 'accio' });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'json' }); }
  if (b.action === 'save') return json(save(b.u, b.qid, b.value));
  return json({ ok: false, error: 'accio' });
}

/* ---------- lectura ---------- */
function init(token) {
  const pl = findPlayer(token);
  if (!pl) return { ok: false, error: 'token' };
  const answers = {};
  rows('Respostes').forEach(r => {
    if (String(r.token) === String(token)) answers[String(r.pregunta)] = r.valor;
  });
  return {
    ok: true,
    player: { name: pl.nom },
    players: players().map(n => ({ name: n })),
    questions: questions(),
    answers: answers,            // només les d'aquest jugador
    deadline: DEADLINE.toISOString(),
    now: new Date().toISOString()
  };
}

/* ---------- escriptura ---------- */
function save(token, qid, value) {
  if (new Date() > DEADLINE) return { ok: false, error: 'tancat' };
  const pl = findPlayer(token);
  if (!pl) return { ok: false, error: 'token' };
  const q = questions().find(x => x.id === String(qid));
  if (!q) return { ok: false, error: 'pregunta' };

  // valida el valor segons el tipus
  if (q.type === 'sino' && value !== 'si' && value !== 'no') return { ok: false, error: 'valor' };
  if (q.type === 'numero') {
    value = Number(value);
    if (!isFinite(value)) return { ok: false, error: 'valor' };
    if (q.min !== null && value < q.min) return { ok: false, error: 'valor' };
    if (q.max !== null && value > q.max) return { ok: false, error: 'valor' };
  }
  if (q.type === 'persona' && players().indexOf(String(value)) < 0) return { ok: false, error: 'valor' };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = sheet('Respostes');
    const data = sh.getDataRange().getValues();
    const stamp = new Date();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(token) && String(data[i][2]) === String(qid)) {
        sh.getRange(i + 1, 4, 1, 2).setValues([[value, stamp]]);
        return { ok: true };
      }
    }
    sh.appendRow([token, pl.nom, String(qid), value, stamp]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- ajudes ---------- */
function sheet(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Falta la pestanya ' + name);
  return sh;
}
function rows(name) {
  const v = sheet(name).getDataRange().getValues();
  const head = v.shift().map(h => String(h).trim().toLowerCase());
  return v.filter(r => r.join('') !== '').map(r => {
    const o = {}; head.forEach((h, i) => o[h] = r[i]); return o;
  });
}
function num(x) { return x === '' || x === null || x === undefined ? null : Number(x); }
function findPlayer(token) {
  if (!token) return null;
  return rows('Jugadors').find(r => String(r.token) === String(token) && r.nom) || null;
}
function players() { return rows('Jugadors').filter(r => r.nom).map(r => String(r.nom)); }
function questions() {
  return rows('Preguntes').filter(r => r.id !== '' && r.pregunta).map(r => ({
    id: String(r.id), type: String(r.tipus).trim(), cat: r.categoria || '', text: r.pregunta,
    hint: r.ajuda || '', min: num(r.min), max: num(r.max), step: num(r.pas), unit: r.unitat || ''
  }));
}
function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- menú al full de càlcul ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Prediccions')
    .addItem('Genera tokens i enllaços', 'generaTokens')
    .addToUi();
}
function generaTokens() {
  const sh = sheet('Jugadors');
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (!data[i][1]) continue;                       // sense nom
    let t = String(data[i][0] || '');
    if (!t) { t = Utilities.getUuid().replace(/-/g, '').slice(0, 10); sh.getRange(i + 1, 1).setValue(t); }
    if (APP_URL) sh.getRange(i + 1, 3).setValue(APP_URL + (APP_URL.indexOf('?') < 0 ? '?' : '&') + 'u=' + t);
  }
  SpreadsheetApp.getUi().alert('Fet! Cada jugador té el seu token' + (APP_URL ? ' i enllaç.' : '. Posa APP_URL a l\'script per generar també els enllaços.'));
}
