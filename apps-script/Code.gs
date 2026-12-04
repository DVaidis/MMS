/**
 * Ateliers MMS — back-end Google Apps Script
 * Méthodologie, Méta-science & Statistiques (CLLE, UMR 5263)
 *
 * Rôles :
 *  1. GET  : lit les onglets « Séances » et « Matériel complémentaire » du Google Doc
 *            et les renvoie en HTML simple (mise à jour automatique du site).
 *  2. GET  : lit le dernier e-mail reçu dont le sujet contient [MMS] (annonce du prochain atelier).
 *  3. GET ?lang=en : même contenu, traduit automatiquement (LanguageApp / Google Traduction).
 *  4. POST : reçoit le formulaire « Proposer » du site et le poste dans Slack (Incoming Webhook).
 *
 * Propriétés du script (Paramètres du projet > Propriétés du script) :
 *  EXPEDITEURS_AUTORISES  adresses autorisées à publier une annonce, séparées par des virgules (OBLIGATOIRE)
 *  SLACK_WEBHOOK_URL      URL du webhook Slack (sinon : envoi par e-mail au propriétaire du script)
 *  ETIQUETTE_SUJET        (option) étiquette à chercher dans le sujet, défaut : [MMS]
 *  ONGLET_SEANCES         (option) titre exact de l'onglet des séances
 *  ONGLET_MATERIEL        (option) titre exact de l'onglet du matériel complémentaire
 *
 * Masquer du contenu du Doc sur le site :
 *  - un paragraphe, un élément de liste ou une ligne de tableau contenant  #privé  est masqué ;
 *  - tout ce qui est entre une ligne  #début-privé  et une ligne  #fin-privé  est masqué.
 *
 * Licence MIT.
 */

const CFG = {
  DOC_ID: '1u1stTQeg9P_8PMdfRYr-sSpX4llOThFMc5YlP2BwzmM',
  TAB_SEANCES: /s[ée]ances?|programme|saisons?/i,
  TAB_MATERIEL: /mat[ée]riel|ressources?|compl[ée]mentaire/i,
  CACHE_FR_S: 600,        // 10 min : délai max avant qu'une modif du Doc apparaisse
  CACHE_EN_S: 6 * 3600,   // 6 h pour la version traduite (quota de traduction)
  BLOCK_START: /#d[ée]but-priv[ée]/i,
  BLOCK_END: /#fin-priv[ée]/i,
  INLINE_PRIVATE: /(^|[^-\w])#priv[ée](?![\w-])/i,
  MAX_PROPOSALS_PER_HOUR: 20,
  TR_CHUNK: 4000
};

/* ---------- points d'entrée ---------- */

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'onglets') return out_(JSON.stringify(listTabs_()), p.callback);
  const lang = p.lang === 'en' ? 'en' : 'fr';
  const key = 'mms_all_' + lang;
  let body = getLarge_(key);
  if (!body) {
    const data = buildAll_();
    if (lang === 'en') translateAll_(data);
    body = JSON.stringify(data);
    putLarge_(key, body, lang === 'en' ? CFG.CACHE_EN_S : CFG.CACHE_FR_S);
  }
  return out_(body, p.callback);
}

function doPost(e) {
  let d = {};
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { d = (e && e.parameter) || {}; }
  if (d.website) return out_(JSON.stringify({ ok: true }));                   // pot de miel anti-robot
  if (Number(d.t || 0) < 3000) return out_(JSON.stringify({ ok: true }));      // envoyé en moins de 3 s : robot

  const f = {
    type: ({ presenter: 'presenter', papier: 'papier' })[d.type] || 'autre',
    nom: clip_(d.nom, 120), email: clip_(d.email, 160), affiliation: clip_(d.affiliation, 160),
    titre: clip_(d.titre, 300), lien: clip_(d.lien, 500), modalite: clip_(d.modalite, 40),
    periode: clip_(d.periode, 200), message: clip_(d.message, 3000)
  };
  if (!f.nom || !f.titre) return out_(JSON.stringify({ ok: false, error: 'missing' }));

  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('mms_rate') || 0);
  if (n >= CFG.MAX_PROPOSALS_PER_HOUR) return out_(JSON.stringify({ ok: false, error: 'rate' }));
  cache.put('mms_rate', String(n + 1), 3600);

  const labels = { presenter: 'Présenter en atelier', papier: 'Proposer un papier', autre: 'Autre proposition' };
  const lines = [
    '*Nouvelle proposition – Ateliers MMS* (' + labels[f.type] + ')',
    '*Titre :* ' + sl_(f.titre),
    '*De :* ' + sl_(f.nom) + (f.affiliation ? ' (' + sl_(f.affiliation) + ')' : '') + (f.email ? ' – ' + sl_(f.email) : ''),
    f.modalite ? '*Modalité :* ' + sl_(f.modalite) : '',
    f.periode ? '*Période souhaitée :* ' + sl_(f.periode) : '',
    f.lien ? '*Lien :* ' + sl_(f.lien) : '',
    f.message ? '*Message :*\n' + sl_(f.message) : ''
  ].filter(String);
  const text = lines.join('\n');

  const hook = prop_('SLACK_WEBHOOK_URL');
  if (hook) {
    const r = UrlFetchApp.fetch(hook, {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ text: text }), muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[MMS] Proposition (Slack en échec) : ' + f.titre, text.replace(/\*/g, ''));
    }
  } else {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[MMS] Proposition : ' + f.titre, text.replace(/\*/g, ''));
  }
  return out_(JSON.stringify({ ok: true }));
}

/* ---------- assemblage ---------- */

function buildAll_() {
  const res = { ok: true, generated: new Date().toISOString(), lang: 'fr', annonce: null, seances: null, materiel: null, errors: [] };
  try { res.annonce = readAnnonce_(); } catch (err) { res.errors.push('annonce: ' + err.message); }
  try {
    const tabs = flatTabs_(DocumentApp.openById(CFG.DOC_ID));
    const s = pickTab_(tabs, 'ONGLET_SEANCES', CFG.TAB_SEANCES, null);
    const m = pickTab_(tabs, 'ONGLET_MATERIEL', CFG.TAB_MATERIEL, s);
    if (s) res.seances = { titre: s.getTitle(), blocks: bodyToBlocks_(s.asDocumentTab().getBody()) };
    if (m) res.materiel = { titre: m.getTitle(), blocks: bodyToBlocks_(m.asDocumentTab().getBody()) };
    if (!s || !m) res.errors.push('onglet introuvable ; onglets du Doc : ' + tabs.map(function (t) { return t.getTitle(); }).join(' | '));
  } catch (err) { res.errors.push('doc: ' + err.message); }
  ['seances', 'materiel'].forEach(function (k) {
    if (res[k]) { res[k].html = res[k].blocks.join('\n'); delete res[k].blocks; }
  });
  return res;
}

function flatTabs_(doc) {
  const out = [];
  (function walk(ts) { ts.forEach(function (t) { out.push(t); walk(t.getChildTabs()); }); })(doc.getTabs());
  return out;
}

function pickTab_(tabs, propName, regex, exclude) {
  const exact = prop_(propName);
  if (exact) return tabs.filter(function (t) { return t.getTitle() === exact; })[0] || null;
  return tabs.filter(function (t) { return t !== exclude && regex.test(t.getTitle()); })[0] || null;
}

function listTabs_() {
  return flatTabs_(DocumentApp.openById(CFG.DOC_ID)).map(function (t) { return t.getTitle(); });
}

/* ---------- annonce par e-mail ---------- */

function readAnnonce_() {
  const allowed = (prop_('EXPEDITEURS_AUTORISES') || '').toLowerCase().split(/[\s,;]+/).filter(String);
  if (!allowed.length) throw new Error('EXPEDITEURS_AUTORISES non défini');
  const tag = prop_('ETIQUETTE_SUJET') || '[MMS]';
  const word = tag.replace(/[\[\]()"]/g, ' ').trim();
  const threads = GmailApp.search('subject:(' + word + ') -in:spam -in:trash newer_than:180d', 0, 30);
  let best = null;
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      if (m.getSubject().toLowerCase().indexOf(tag.toLowerCase()) === -1) return;
      const raw = m.getFrom(); const mm = raw.match(/<([^>]+)>/);
      const from = (mm ? mm[1] : raw).trim().toLowerCase();
      if (allowed.indexOf(from) === -1) return;
      if (!best || m.getDate() > best.getDate()) best = m;
    });
  });
  if (!best) return null;
  const titre = best.getSubject().split(tag).join(' ').replace(/^\s*((re|tr|fw|fwd)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim();
  if (/^(retirer|annuler|vide|stop)$/i.test(titre)) return null;   // sujet « [MMS] retirer » : vide le bandeau
  return { titre: titre, texte: cleanBody_(best.getPlainBody()), date: best.getDate().toISOString() };
}

function cleanBody_(t) {
  t = String(t || '').replace(/\r\n?/g, '\n');
  [/^-- ?$/m, /^Le .{5,160} a écrit ?:\s*$/m, /^On .{5,160} wrote:\s*$/m, /^-{2,}\s*(Message d'origine|Original Message)/mi, /^_{5,}\s*$/m]
    .forEach(function (r) { const i = t.search(r); if (i > 0) t = t.slice(0, i); });
  t = t.split('\n').filter(function (l) { return !/^>/.test(l); }).join('\n');
  return t.replace(/\n{3,}/g, '\n\n').trim().slice(0, 5000);
}

/* ---------- Doc -> HTML ---------- */

function bodyToBlocks_(body) {
  const T = DocumentApp.ElementType;
  const blocks = [];
  let priv = false, list = null;
  const flush = function () { if (list) { blocks.push('<' + list.tag + '>' + list.items.join('') + '</' + list.tag + '>'); list = null; } };
  for (let i = 0; i < body.getNumChildren(); i++) {
    const el = body.getChild(i), type = el.getType();
    const txt = (el.getText ? el.getText() : '') || '';
    if (CFG.BLOCK_START.test(txt)) { flush(); priv = true; continue; }
    if (CFG.BLOCK_END.test(txt)) { priv = false; continue; }
    if (priv) continue;

    if (type === T.LIST_ITEM) {
      if (CFG.INLINE_PRIVATE.test(txt)) continue;
      const li = el.asListItem();
      const id = li.getListId();
      if (!list || list.id !== id) { flush(); list = { id: id, tag: isOrdered_(li) ? 'ol' : 'ul', items: [] }; }
      const inner = inline_(li);
      if (inner.trim()) list.items.push('<li class="lv' + Math.min(li.getNestingLevel(), 4) + '">' + inner + '</li>');
      continue;
    }
    flush();
    if (type === T.PARAGRAPH) {
      if (CFG.INLINE_PRIVATE.test(txt)) continue;
      const p = el.asParagraph();
      const inner = inline_(p);
      if (!inner.trim()) continue;
      const H = DocumentApp.ParagraphHeading;
      const h = p.getHeading();
      if (h === H.TITLE || h === H.HEADING1) blocks.push('<h2>' + inner + '</h2>');
      else if (h === H.HEADING2) blocks.push('<h3>' + inner + '</h3>');
      else if (h === H.HEADING3) blocks.push('<h4>' + inner + '</h4>');
      else if (h === H.HEADING4 || h === H.HEADING5 || h === H.HEADING6) blocks.push('<h5>' + inner + '</h5>');
      else if (h === H.SUBTITLE) blocks.push('<p class="sub">' + inner + '</p>');
      else blocks.push('<p>' + inner + '</p>');
    } else if (type === T.TABLE) {
      blocks.push(table_(el.asTable()));
    } else if (type === T.HORIZONTAL_RULE) {
      blocks.push('<hr>');
    }
  }
  flush();
  return blocks;
}

function isOrdered_(li) {
  const G = DocumentApp.GlyphType;
  const g = li.getGlyphType();
  return g === G.NUMBER || g === G.LATIN_LOWER || g === G.LATIN_UPPER || g === G.ROMAN_LOWER || g === G.ROMAN_UPPER;
}

function table_(tb) {
  const rows = [];
  for (let r = 0; r < tb.getNumRows(); r++) {
    const row = tb.getRow(r);
    if (CFG.INLINE_PRIVATE.test(row.getText())) continue;
    const head = r === 0 && tb.getNumRows() > 1 && isBoldRow_(row);
    const cells = [];
    for (let c = 0; c < row.getNumCells(); c++) {
      const cell = row.getCell(c);
      const tag = head ? 'th' : 'td';
      const bg = safeHex_(cell.getBackgroundColor());
      const parts = [];
      for (let k = 0; k < cell.getNumChildren(); k++) {
        const ch = cell.getChild(k);
        const ty = ch.getType();
        if (ty === DocumentApp.ElementType.PARAGRAPH || ty === DocumentApp.ElementType.LIST_ITEM) {
          const s = inline_(ch);
          if (s.trim()) parts.push((ty === DocumentApp.ElementType.LIST_ITEM ? '• ' : '') + s);
        }
      }
      cells.push('<' + tag + (bg && bg !== '#ffffff' ? ' style="background:' + bg + '"' : '') + '>' + parts.join('<br>') + '</' + tag + '>');
    }
    rows.push('<tr>' + cells.join('') + '</tr>');
  }
  return rows.length ? '<table>' + rows.join('') + '</table>' : '';
}

function isBoldRow_(row) {
  for (let c = 0; c < row.getNumCells(); c++) {
    const t = row.getCell(c).editAsText();
    const s = t.getText();
    if (s.trim() && !t.isBold(0)) return false;
  }
  return true;
}

function inline_(container) {
  const T = DocumentApp.ElementType;
  let html = '';
  for (let i = 0; i < container.getNumChildren(); i++) {
    const ch = container.getChild(i), ty = ch.getType();
    try {
      if (ty === T.TEXT) html += richText_(ch.asText());
      else if (ty === T.RICH_LINK) { const u = ch.getUrl(); html += safeUrl_(u) ? '<a href="' + esc_(u) + '">' + esc_(ch.getTitle() || u) + '</a>' : ''; }
      else if (ty === T.DATE) html += esc_(ch.getDisplayText());
      else if (ty === T.PERSON) html += esc_(ch.getName() || '');
    } catch (err) { /* élément non pris en charge : ignoré */ }
  }
  return html;
}

function richText_(t) {
  const s = t.getText();
  if (!s) return '';
  const idx = t.getTextAttributeIndices();
  let html = '';
  for (let k = 0; k < idx.length; k++) {
    const a = idx[k], b = k + 1 < idx.length ? idx[k + 1] : s.length;
    let seg = esc_(s.substring(a, b)).replace(/[\r\n\u000b]/g, '<br>');
    if (!seg) continue;
    if (t.isStrikethrough(a)) seg = '<s>' + seg + '</s>';
    if (t.isItalic(a)) seg = '<em>' + seg + '</em>';
    if (t.isBold(a)) seg = '<strong>' + seg + '</strong>';
    const bg = safeHex_(t.getBackgroundColor(a));
    if (bg && bg !== '#ffffff') seg = '<mark style="background:' + bg + '">' + seg + '</mark>';
    const url = t.getLinkUrl(a);
    if (safeUrl_(url)) seg = '<a href="' + esc_(url) + '">' + seg + '</a>';
    html += seg;
  }
  return html;
}

/* ---------- traduction (EN) ---------- */

function translateAll_(d) {
  d.lang = 'en';
  try {
    if (d.annonce) {
      d.annonce.titre = tr_(d.annonce.titre, 'text');
      d.annonce.texte = tr_(d.annonce.texte, 'text');
    }
    ['seances', 'materiel'].forEach(function (k) {
      if (!d[k]) return;
      d[k].titre = tr_(d[k].titre, 'text');
      d[k].html = trHtml_(d[k].html);
    });
  } catch (err) {
    d.errors.push('traduction: ' + err.message);
    d.translateFailed = true;
  }
}

function tr_(s, type) {
  if (!s || !s.trim()) return s;
  return LanguageApp.translate(s, 'fr', 'en', { contentType: type });
}

function trHtml_(html) {
  // découpe aux frontières de blocs / lignes / éléments de liste pour rester sous la limite par appel
  const pieces = html.split(/(?<=<\/(?:p|h2|h3|h4|h5|tr|li|table|ul|ol)>)/);
  const out = []; let buf = '';
  pieces.forEach(function (p) {
    if (buf.length + p.length > CFG.TR_CHUNK && buf) { out.push(tr_(buf, 'html')); buf = ''; }
    buf += p;
  });
  if (buf) out.push(tr_(buf, 'html'));
  return out.join('');
}

/* ---------- utilitaires ---------- */

function out_(json, callback) {
  if (callback && /^[A-Za-z_$][\w$]{0,40}$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function esc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function sl_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function clip_(s, n) { return String(s == null ? '' : s).trim().slice(0, n); }
function safeHex_(c) { return c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null; }
function safeUrl_(u) { return !!u && /^(https?:|mailto:)/i.test(u); }

function putLarge_(key, str, ttl) {
  const c = CacheService.getScriptCache(), size = 90000, n = Math.ceil(str.length / size), obj = {};
  for (let i = 0; i < n; i++) obj[key + '_' + i] = str.substr(i * size, size);
  obj[key + '_n'] = String(n);
  try { c.putAll(obj, ttl); } catch (err) { /* cache plein : on sert sans cache */ }
}
function getLarge_(key) {
  const c = CacheService.getScriptCache(), n = Number(c.get(key + '_n') || 0);
  if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  const got = c.getAll(keys);
  for (let i = 0; i < n; i++) if (got[keys[i]] == null) return null;
  return keys.map(function (k) { return got[k]; }).join('');
}

/* ---------- à lancer à la main depuis l'éditeur ---------- */

/** Vide le cache : le site affiche immédiatement la dernière version du Doc et de l'annonce. */
function viderCache() {
  const c = CacheService.getScriptCache(), keys = [];
  ['mms_all_fr', 'mms_all_en'].forEach(function (k) { keys.push(k + '_n'); });
  c.removeAll(keys);
}

/** Test : affiche dans le journal les onglets trouvés, l'annonce et la taille du HTML produit. */
function tester() {
  Logger.log('Onglets : ' + listTabs_().join(' | '));
  const d = buildAll_();
  Logger.log('Annonce : ' + JSON.stringify(d.annonce));
  Logger.log('Séances : ' + (d.seances ? d.seances.titre + ' – ' + d.seances.html.length + ' car.' : 'introuvable'));
  Logger.log('Matériel : ' + (d.materiel ? d.materiel.titre + ' – ' + d.materiel.html.length + ' car.' : 'introuvable'));
  Logger.log('Erreurs : ' + JSON.stringify(d.errors));
}
