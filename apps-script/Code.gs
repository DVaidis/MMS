/**
 * Ateliers M&Ms — back-end Google Apps Script
 * Méthodologie, Méta-science & Statistiques (CLLE, UMR 5263)
 *
 * Rôles :
 *  1. GET  : lit les onglets « Accueil », « Séances » et « Ressources » du Google Doc
 *            et les renvoie en HTML simple (le site suit le Doc).
 *  2. GET  : lit le dernier message humain du canal Slack des annonces (annonce du prochain atelier).
 *  3. GET ?lang=en : même contenu, traduit automatiquement (LanguageApp / Google Traduction).
 *  4. POST : reçoit le formulaire « Proposer » du site et le poste dans Slack.
 *
 * Propriétés du script (Paramètres du projet > Propriétés du script) :
 *  SLACK_BOT_TOKEN           jeton « Bot User OAuth Token » de l'application Slack (xoxb-…)  (OBLIGATOIRE)
 *  SLACK_CANAL_ANNONCES      (option) ID du canal des annonces, défaut : C05V9936Q8N
 *  SLACK_CANAL_PROPOSITIONS  (option) ID du canal où poster les propositions, défaut : canal des annonces
 *  SLACK_MARQUEUR            (option) si renseigné (ex. [MMS]), seuls les messages qui le contiennent sont des annonces
 *  SLACK_AUTEURS             (option) IDs Slack (U…) autorisés à publier une annonce, séparés par des virgules
 *  ONGLET_SEANCES            (option) titre exact de l'onglet des séances, défaut : Liste des Séances à Venir et Passées
 *  ONGLET_MATERIEL           (option) titre exact de l'onglet du matériel, défaut : Ressources Générales
 *  ONGLET_ACCUEIL            (option) titre exact de l'onglet d'accueil, défaut : Accueil MMS
 *
 * Masquer du contenu du Doc sur le site :
 *  - un paragraphe, un élément de liste ou une ligne de tableau contenant  #privé  est masqué ;
 *  - tout ce qui est entre une ligne  #début-privé  et une ligne  #fin-privé  est masqué.
 *
 * Licence MIT.
 */

const CFG = {
  DOC_ID: '1u1stTQeg9P_8PMdfRYr-sSpX4llOThFMc5YlP2BwzmM',
  SLACK_CANAL_ANNONCES: 'C05V9936Q8N',
  ONGLET_SEANCES: 'Liste des Séances à Venir et Passées',
  ONGLET_MATERIEL: 'Ressources Générales',
  ONGLET_ACCUEIL: 'Accueil MMS',
  TAB_SEANCES: /s[ée]ances?|programme|saisons?/i,
  TAB_MATERIEL: /mat[ée]riel|ressources?|compl[ée]mentaire/i,
  TAB_ACCUEIL: /accueil|infos?/i,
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

  let posted = false;
  try {
    const canal = prop_('SLACK_CANAL_PROPOSITIONS') || prop_('SLACK_CANAL_ANNONCES') || CFG.SLACK_CANAL_ANNONCES;
    posted = slack_('chat.postMessage', { channel: canal, text: text, unfurl_links: false }, 'post').ok === true;
  } catch (err) { posted = false; }
  if (!posted) {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[M&Ms] Proposition (Slack indisponible) : ' + f.titre, text.replace(/\*/g, ''));
  }
  return out_(JSON.stringify({ ok: true }));
}

/* ---------- assemblage ---------- */

function buildAll_() {
  const res = { ok: true, generated: new Date().toISOString(), lang: 'fr', annonce: null, accueil: null, seances: null, materiel: null, errors: [] };
  try { res.annonce = readAnnonce_(); } catch (err) { res.errors.push('annonce: ' + err.message); }
  try {
    const tabs = flatTabs_(DocumentApp.openById(CFG.DOC_ID));
    const s = pickTab_(tabs, 'ONGLET_SEANCES', CFG.TAB_SEANCES, null);
    const m = pickTab_(tabs, 'ONGLET_MATERIEL', CFG.TAB_MATERIEL, s);
    const a = pickTab_(tabs, 'ONGLET_ACCUEIL', CFG.TAB_ACCUEIL, null);
    if (a && a !== s && a !== m) res.accueil = { titre: a.getTitle(), blocks: bodyToBlocks_(a.asDocumentTab().getBody()) };
    if (s) res.seances = { titre: s.getTitle(), blocks: bodyToBlocks_(s.asDocumentTab().getBody()) };
    if (m) res.materiel = { titre: m.getTitle(), blocks: bodyToBlocks_(m.asDocumentTab().getBody()) };
    if (!s || !m) res.errors.push('onglet introuvable ; onglets du Doc : ' + tabs.map(function (t) { return t.getTitle(); }).join(' | '));
  } catch (err) { res.errors.push('doc: ' + err.message); }
  ['accueil', 'seances', 'materiel'].forEach(function (k) {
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
  // 1) titre exact (propriété du script, sinon valeur par défaut), comparé sans tenir compte de la casse ni des espaces
  const want = String(prop_(propName) || CFG[propName] || '').trim().toLowerCase();
  const exact = tabs.filter(function (t) { return t.getTitle().trim().toLowerCase() === want; })[0];
  if (exact) return exact;
  // 2) sinon, premier onglet dont le titre correspond au motif (si l'onglet a été renommé)
  return tabs.filter(function (t) { return t !== exclude && regex.test(t.getTitle()); })[0] || null;
}

function listTabs_() {
  return flatTabs_(DocumentApp.openById(CFG.DOC_ID)).map(function (t) { return t.getTitle(); });
}

/* ---------- annonce depuis Slack ---------- */

function readAnnonce_() {
  const canal = prop_('SLACK_CANAL_ANNONCES') || CFG.SLACK_CANAL_ANNONCES;
  const marker = (prop_('SLACK_MARQUEUR') || '').trim();
  const authors = (prop_('SLACK_AUTEURS') || '').split(/[\s,;]+/).filter(String);
  const r = slack_('conversations.history', { channel: canal, limit: 15 }, 'get');
  if (!r.ok) throw new Error('Slack : ' + r.error);
  const msg = (r.messages || []).filter(function (m) {
    if (m.subtype || m.bot_id || !m.text) return false;                       // ni robot, ni message système
    if (marker && m.text.toLowerCase().indexOf(marker.toLowerCase()) === -1) return false;
    if (authors.length && authors.indexOf(m.user) === -1) return false;
    return true;
  })[0];                                                                        // l'API renvoie du plus récent au plus ancien
  if (!msg) return null;
  const txt = slackToText_(msg.text, marker);
  if (/^\s*(retirer|annuler|vide|stop)\s*$/i.test(txt)) return null;          // message « retirer » : vide le bandeau
  const lines = txt.split('\n');
  const titre = lines.shift().replace(/^[\s*_~#>]+|[\s*_~]+$/g, '').trim();
  return { titre: titre, texte: lines.join('\n').replace(/^\s+/, '').trim().slice(0, 5000), date: new Date(Number(msg.ts) * 1000).toISOString() };
}

function slackToText_(t, marker) {
  t = String(t || '');
  if (marker) t = t.split(marker).join('');
  t = t.replace(/<(https?:[^|>]+)\|([^>]+)>/g, '[$2]($1)')
       .replace(/<(https?:[^>]+)>/g, '$1')
       .replace(/<mailto:([^|>]+)(\|[^>]+)?>/g, '$1')
       .replace(/<@([UW][A-Z0-9]+)(\|[^>]+)?>/g, function (m, id) { return '@' + userName_(id); })
       .replace(/<#C[A-Z0-9]+\|([^>]*)>/g, '#$1')
       .replace(/<![^>]+>/g, '')
       .replace(/:[a-z][a-z0-9_+\-]*:/g, '')
       .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function userName_(id) {
  try {
    const r = slack_('users.info', { user: id }, 'get');
    return (r.ok && r.user && (r.user.profile.display_name || r.user.real_name)) || 'membre';
  } catch (err) { return 'membre'; }
}

function slack_(method, params, verb) {
  const token = prop_('SLACK_BOT_TOKEN');
  if (!token) throw new Error('SLACK_BOT_TOKEN non défini');
  const opt = { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true };
  let url = 'https://slack.com/api/' + method;
  if (verb === 'post') {
    opt.method = 'post'; opt.contentType = 'application/json; charset=utf-8'; opt.payload = JSON.stringify(params);
  } else {
    url += '?' + Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  }
  return JSON.parse(UrlFetchApp.fetch(url, opt).getContentText());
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
      d.annonce.texte = trKeepLinks_(d.annonce.texte);
    }
    ['accueil', 'seances', 'materiel'].forEach(function (k) {
      if (!d[k]) return;
      d[k].titre = tr_(d[k].titre, 'text');
      d[k].html = trHtml_(d[k].html);
    });
  } catch (err) {
    d.errors.push('traduction: ' + err.message);
    d.translateFailed = true;
  }
}

function trKeepLinks_(s) {
  const urls = [];
  const masked = String(s || '').replace(/https?:\/\/[^\s)\]]+/g, function (u) { urls.push(u); return 'URL' + (urls.length - 1) + 'X'; });
  return tr_(masked, 'text').replace(/URL(\d+)X/g, function (m, i) { return urls[Number(i)] || m; });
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
  Logger.log('Canal annonces : ' + (prop_('SLACK_CANAL_ANNONCES') || CFG.SLACK_CANAL_ANNONCES));
  const d = buildAll_();
  Logger.log('Annonce : ' + JSON.stringify(d.annonce));
  Logger.log('Accueil : ' + (d.accueil ? d.accueil.titre + ' – ' + d.accueil.html.length + ' car.' : 'introuvable'));
  Logger.log('Séances : ' + (d.seances ? d.seances.titre + ' – ' + d.seances.html.length + ' car.' : 'introuvable'));
  Logger.log('Matériel : ' + (d.materiel ? d.materiel.titre + ' – ' + d.materiel.html.length + ' car.' : 'introuvable'));
  Logger.log('Erreurs : ' + JSON.stringify(d.errors));
}
