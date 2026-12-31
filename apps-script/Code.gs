/**
 * Prediccions 2027 · API sobre Google Sheets
 *
 * Pestanyes que llegeix:
 *   Jugadors   : token | nom | enllaç
 *   Preguntes  : id | tipus (sino|numero|persona|opcions) | categoria | pregunta | ajuda | min | max | pas | unitat | opcions (separades per |)
 *   Respostes  : token | jugador | pregunta | valor | actualitzat   (l'omple l'script)
 *
 * Desplega-ho com a "Aplicació web": Executa com a = Jo, Qui hi té accés = Qualsevol persona.
 */

const DEADLINE = new Date('2027-01-01T23:59:59+01:00');   // després d'això no es pot desar res
const APP_URL = '';   // opcional: l'URL de la web (per generar els enllaços personals)

/* ---------- porta: bloquejat fins que s'obre des de la dashboard ----------
 * L'estat i el PIN es guarden a les propietats de l'script, mai al codi (el repositori és públic).
 * El PIN es veu al full: menú Prediccions > Mostra el PIN de la dashboard.
 */
function props() { return PropertiesService.getScriptProperties(); }
function isOpen() { return props().getProperty('OBERT') === 'si'; }
function waiting() { return !isOpen() && new Date() <= DEADLINE; }
function getPin() {
  let p = props().getProperty('PIN');
  if (!p) { p = String(Math.floor(100000 + Math.random() * 900000)); props().setProperty('PIN', p); }
  return p;
}
function setOpen(pin, open) {
  if (String(pin || '').trim() !== getPin()) { Utilities.sleep(1000); return { ok: false, error: 'pin' }; }
  props().setProperty('OBERT', open === true ? 'si' : 'no');
  return { ok: true, open: open === true };
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'init') return json(init(p.u));
  if (p.action === 'stats') return json(stats());
  if (p.action === 'estat') return json({ ok: true, open: !waiting() });
  return json({ ok: false, error: 'accio' });
}

/* ---------- estadístiques anònimes per a la dashboard ----------
 * Mai retorna qui ha respost què: només recomptes agregats.
 * Els resultats es mostren des de la primera resposta (MIN_RESPOSTES = 1).
 */
const MIN_RESPOSTES = 1;
function stats() {
  const qs = questions();
  const names = players();
  const resp = rows('Respostes');
  const byQ = {}; qs.forEach(q => byQ[q.id] = []);
  const perPlayer = {}; names.forEach(n => perPlayer[n] = 0);
  let last = null;
  resp.forEach(r => {
    const id = String(r.pregunta);
    if (!byQ[id] || r.valor === '' || r.valor === null) return;
    byQ[id].push(r.valor);
    if (perPlayer[r.jugador] !== undefined) perPlayer[r.jugador]++;
    const t = r.actualitzat instanceof Date ? r.actualitzat : null;
    if (t && (!last || t > last)) last = t;
  });
  const out = qs.map(q => {
    const vals = byQ[q.id], n = vals.length;
    const base = { id: q.id, type: q.type, cat: q.cat, text: q.text, unit: q.unit, options: q.options, n: n };
    if (n < MIN_RESPOSTES) return Object.assign(base, { hidden: true });
    if (q.type === 'sino') {
      const si = vals.filter(v => v === 'si').length;
      return Object.assign(base, { si: si, no: n - si });
    }
    if (q.type === 'numero') {
      const xs = vals.map(Number).filter(isFinite).sort((a, b) => a - b);
      const lo = q.min !== null ? q.min : xs[0], hi = q.max !== null ? q.max : xs[xs.length - 1];
      const B = 10, w = (hi - lo) / B || 1, buckets = new Array(B).fill(0);
      xs.forEach(x => buckets[Math.min(B - 1, Math.max(0, Math.floor((x - lo) / w)))]++);
      const med = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
      return Object.assign(base, { median: med, lo: lo, hi: hi, buckets: buckets, values: xs });   // values: només números, sense noms
    }
    const votes = {};
    vals.forEach(v => votes[v] = (votes[v] || 0) + 1);
    return Object.assign(base, { votes: votes });
  });
  return {
    ok: true,
    players: names.map(n => ({ name: n, answered: perPlayer[n] })),
    total: qs.length,
    open: !waiting(),
    questions: waiting() ? [] : out,   // bloquejat: no s'ensenya cap pregunta
    minAnswers: MIN_RESPOSTES,
    lastUpdate: last ? last.toISOString() : null,
    deadline: DEADLINE.toISOString(),
    now: new Date().toISOString()
  };
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'json' }); }
  if (b.action === 'save') return json(save(b.u, b.qid, b.value));
  if (b.action === 'porta') return json(setOpen(b.pin, b.open));
  return json({ ok: false, error: 'accio' });
}

/* ---------- lectura ---------- */
function init(token) {
  const pl = findPlayer(token);
  if (!pl) return { ok: false, error: 'token' };
  if (waiting()) return { ok: true, open: false, player: { name: pl.nom }, deadline: DEADLINE.toISOString(), now: new Date().toISOString() };
  const answers = {};
  rows('Respostes').forEach(r => {
    if (String(r.token) === String(token)) answers[String(r.pregunta)] = r.valor;
  });
  return {
    ok: true,
    open: true,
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
  if (!isOpen()) return { ok: false, error: 'bloquejat' };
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
  if (q.type === 'opcions' && q.options.indexOf(String(value)) < 0) return { ok: false, error: 'valor' };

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
    hint: r.ajuda || '', min: num(r.min), max: num(r.max), step: num(r.pas), unit: r.unitat || '',
    options: String(r.opcions || '').split('|').map(x => x.trim()).filter(Boolean)
  }));
}
function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- menú al full de càlcul ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Prediccions')
    .addItem('Genera tokens i enllaços', 'generaTokens')
    .addItem('Mostra el PIN de la dashboard', 'mostraPin')
    .addToUi();
}
function mostraPin() {
  SpreadsheetApp.getUi().alert('PIN per obrir o bloquejar les prediccions des de la dashboard: ' + getPin());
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
