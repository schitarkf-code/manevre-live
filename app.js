/* Manevre Live — frontend (GitHub Pages)
 * Mod CONDUCERE: ?k=<token> (read-only, refresh la 60 s)
 * Mod DISPECER: autentificare username + PIN (refresh la 20 s + imediat după fiecare acțiune)
 * Forțare ecran de login pe un dispozitiv care are deja linkul conducerii: adaugă #login la adresă.
 */
(function () {
  'use strict';

  const C = window.ML_CONFIG || {};
  /** Trebuie să fie identică cu <meta name="ml-versiune"> din index.html și cu ?v= de la fișiere. */
  const VERSIUNE = '2026-12-21.2';
  const $ = function (id) { return document.getElementById(id); };

  const ST_ET = {
    DISPONIBIL: 'Disponibil', ALOCAT: 'Alocat (T0)', IN_MANEVRA: 'În manevră', FORMARE_CONVOI: 'Formare convoi',
    MUTARE_MACARA: 'Mutare macara', DEFECTIUNE: 'Defecțiune', ALIMENTARE: 'Alimentare', VOIAJ_CANAL: 'Voiaj canal', NEOPERATIV: 'Neoperativ'
  };
  const ST_INDISP = ['DEFECTIUNE', 'VOIAJ_CANAL', 'NEOPERATIV'];
  const CAT_ET = { ACTIV: 'Activ', PASIV: 'Pasiv', NEPROG: 'Neprogramat' };
  const CANAL_ET = { TELEFON: 'Telefonic', EMAIL: 'Email', WHATSAPP: 'WhatsApp' };
  const MAN_ET = {
    PLANIFICAT: 'În listă', SOLICITAT: 'Solicitată', TRANSMIS: 'Transmisă cdt.', IN_CURS: 'Plecat spre barjă',
    CUPLAT: 'Cuplat', IN_TRANSPORT: 'În transport', FINALIZAT: 'Finalizată', ANULAT: 'Anulată'
  };

  const S = {
    mod: null, k: null, s: null, user: null,
    snap: null, cfg: null, offset: 0,
    ultimaOk: 0, eroareRetea: false, pollTimer: null, tickCount: 0, inFlight: false
  };

  /* ================= Utilitare ================= */

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function acum() { return Date.now() + S.offset; }
  const fmtOra = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtData = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', day: '2-digit', month: '2-digit', year: 'numeric' });
  function hhmm(t) { return t ? fmtOra.format(new Date(t)) : '—'; }
  function durata(ms) {
    if (ms === null || ms === undefined || isNaN(ms)) return '—';
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  }
  function cron(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(x).padStart(2, '0');
  }
  function pl(n, sing, plur) { return n === 1 ? sing : plur; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* stocare indisponibilă */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* stocare indisponibilă */ } }
  function dtLocalInMs(v) { if (!v) return null; const t = new Date(v).getTime(); return isNaN(t) ? null : t; }
  function msInDtLocal(t) {
    if (!t) return '';
    const d = new Date(t);
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function numeNava(id) {
    if (String(id).indexOf('T:') === 0) {
      const x = S.snap && (S.snap.terti || []).find(function (y) { return 'T:' + y.id === id; });
      return x ? 'TERȚ ' + x.firma + (x.nava ? ' – ' + x.nava : '') : 'TERȚ';
    }
    const n = S.snap && S.snap.nave.find(function (x) { return x.id === id; });
    return n ? n.nume : id;
  }
  function manevra(id) { return S.snap && S.snap.manevre.find(function (m) { return m.id === id; }); }

  function toast(msg, tip) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast ' + (tip || '');
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, tip === 'err' ? 6000 : 3000);
  }

  /* ================= API ================= */

  async function apiGet(params) {
    const q = new URLSearchParams(params);
    const t0 = Date.now();
    const r = await fetch(C.API + '?' + q.toString(), { cache: 'no-store', redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const t1 = Date.now();
    if (j.serverTime) S.offset = j.serverTime - Math.round((t0 + t1) / 2);
    return j;
  }

  async function apiPost(a, d) {
    // text/plain implicit → fără cerere preflight CORS
    const r = await fetch(C.API, { method: 'POST', body: JSON.stringify({ a: a, s: S.s, d: d }), redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!j.ok) {
      if (j.cod === 'AUTH') { iesire(j.eroare); }
      const e = new Error(j.eroare || 'Eroare necunoscută');
      e.cod = j.cod;
      throw e;
    }
    return j;
  }

  async function actiune(a, d, mesajOk) {
    const j = await apiPost(a, d);
    toast(mesajOk || 'Salvat.', 'ok');
    await incarca(false);
    return j;
  }

  /* ================= Ciclul de date ================= */

  async function incarca(cuCfg) {
    if (S.inFlight && !cuCfg) return;
    S.inFlight = true;
    try {
      const p = { a: 'snap' };
      if (S.mod === 'DISP') p.s = S.s; else p.k = S.k;
      if (cuCfg) p.cfg = '1';
      else if (S.snap) p.v = S.snap.v;
      const j = await apiGet(p);
      if (!j.ok) {
        if (j.cod === 'AUTH') {
          if (S.mod === 'DISP') iesire('Sesiune expirată. Autentifică-te din nou.');
          else afiseazaLinkInvalid();
          return;
        }
        throw new Error(j.eroare || 'Eroare server');
      }
      S.ultimaOk = Date.now();
      S.eroareRetea = false;
      if (j.cfg) S.cfg = j.cfg;
      if (j.u !== 0) { S.snap = j; randeaza(); }
      stareConexiune();
    } catch (e) {
      S.eroareRetea = true;
      stareConexiune();
      console.error(e);
    } finally {
      S.inFlight = false;
    }
  }

  function programeaza() {
    clearTimeout(S.pollTimer);
    const sec = S.mod === 'DISP' ? (C.POLL_DISP_SEC || 20) : (C.POLL_VIEW_SEC || 60);
    S.pollTimer = setTimeout(async function () {
      if (document.visibilityState === 'visible') await incarca(false);
      programeaza();
    }, sec * 1000);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && S.mod) { incarca(false); programeaza(); }
  });

  function stareConexiune() {
    const live = $('live');
    const sec = S.mod === 'DISP' ? (C.POLL_DISP_SEC || 20) : (C.POLL_VIEW_SEC || 60);
    const vechime = S.ultimaOk ? (Date.now() - S.ultimaOk) / 1000 : Infinity;
    const problema = S.eroareRetea || vechime > sec * 3;
    live.className = 'live ' + (problema ? 'err' : 'ok');
    $('liveTxt').textContent = S.ultimaOk ? 'actualizat ' + hhmm(S.ultimaOk + S.offset) : 'conectare…';
    const off = $('offline');
    if (problema && S.ultimaOk) {
      off.textContent = 'Conexiune pierdută — ultima actualizare la ' + hhmm(S.ultimaOk + S.offset) + '. Datele afișate pot fi depășite.';
      off.hidden = false;
    } else if (problema) {
      off.textContent = 'Nu se poate contacta serverul. Se reîncearcă automat.';
      off.hidden = false;
    } else off.hidden = true;
  }

  /* ================= Manevre: stări, borne, durate ================= */

  const RANG = { ANULAT: -1, PLANIFICAT: 0, SOLICITAT: 1, TRANSMIS: 2, IN_CURS: 3, CUPLAT: 4, IN_TRANSPORT: 5, FINALIZAT: 6 };
  const ST_OCUPA = ['TRANSMIS', 'IN_CURS', 'CUPLAT', 'IN_TRANSPORT'];
  const ST_DESCHISE = ['PLANIFICAT', 'SOLICITAT', 'TRANSMIS', 'IN_CURS', 'CUPLAT', 'IN_TRANSPORT'];
  const BORNE = ['tSolicitare', 't0', 't1', 't2', 't3', 't4'];
  const BORNA_CAMP = { tSolicitare: 'T_Solicitare', t0: 'T0', t1: 'T1', t2: 'T2', t3: 'T3', t4: 'T4' };
  const BORNA_ET = {
    tSolicitare: 'Ora solicitării', t0: 'T0 · transmis comandantului', t1: 'T1 · plecat spre execuție',
    t2: 'T2 · ajuns la barjă și cuplat', t3: 'T3 · plecat cu barja din dană', t4: 'T4 · ajuns la destinație'
  };
  const BORNA_SCURT = { tSolicitare: 'Sol.', t0: 'T0', t1: 'T1', t2: 'T2', t3: 'T3', t4: 'T4' };
  const PAS_BUTON = { tSolicitare: 'Solicitată', t0: 'T0 Transmis', t1: 'T1 Plecat', t2: 'T2 Cuplat', t3: 'T3 Plecat cu barja', t4: 'T4 Ajuns' };
  /** Borna care trebuie completată înaintea fiecăreia (T2 și T3 se pot sări: T4 cere doar T1). */
  const BORNA_NECESARA = { t0: 'tSolicitare', t1: 't0', t2: 't1', t3: 't2', t4: 't1' };
  /** Intervalele afișate în fereastra manevrei și în registru. */
  const INTERVALE = [
    { de: 'tSolicitare', la: 't0', et: 'Atribuire (Sol.→T0)' },
    { de: 't0', la: 't1', et: 'Reacție comandant (T0→T1)' },
    { de: 't1', la: 't2', et: 'Deplasare + cuplare (T1→T2)' },
    { de: 't2', la: 't3', et: 'Scoatere din dană (T2→T3)' },
    { de: 't3', la: 't4', et: 'Transport (T3→T4)' }
  ];

  function pasUrmator(m) {
    return { PLANIFICAT: 'tSolicitare', SOLICITAT: 't0', TRANSMIS: 't1', IN_CURS: 't2', CUPLAT: 't3', IN_TRANSPORT: 't4' }[m.status] || null;
  }
  /** Ultima bornă completată (de la ea curge faza curentă). */
  function ultimaBorna(m) {
    for (let i = BORNE.length - 1; i >= 0; i--) if (m[BORNE[i]]) return BORNE[i];
    return null;
  }
  function subDeschisa(m) { return (m.submanevre || []).find(function (s) { return !s.stop; }) || null; }
  function tipSub(cod) { return (S.cfg && S.cfg.tipuriSub && S.cfg.tipuriSub[cod]) || cod; }
  function textSub(s) { return tipSub(s.tip) + (s.barja ? ' ' + s.barja : ''); }
  function asteptareNava(id) { return ((S.snap && S.snap.asteptari) || []).find(function (a) { return a.navaId === id && !a.sfarsit; }) || null; }
  function motivAsteptareText(a) {
    if (!a || !a.cod) return '';
    return (a.motivText || a.cod) + (a.text ? ' – ' + a.text : '');
  }
  function motiveAsteptare() { return (S.cfg ? S.cfg.motive : []).filter(function (m) { return m.etapa === 'ASTEPTARE'; }); }
  function codAltul() { return (S.cfg && S.cfg.codAsteptareAltul) || 'AST_ALTUL'; }
  function manevraDeschisa(m) { return ST_DESCHISE.indexOf(m.status) >= 0; }
  /** Executarea (T1→T4) față de estimat. */
  function executie(m) { return m.t1 && m.t4 ? m.t4 - m.t1 : null; }

  /* ================= Analiză („DE CE?”) ================= */

  function analiza() {
    const sn = S.snap, t = acum();
    const inTura = sn.nave.filter(function (n) { return n.activTura; });
    const indisp = inTura.filter(function (n) { return ST_INDISP.indexOf(n.status) >= 0; });
    const capac = inTura.filter(function (n) { return ST_INDISP.indexOf(n.status) < 0; });
    const libere = capac.filter(function (n) { return n.status === 'DISPONIBIL'; });
    const ocupate = capac.filter(function (n) { return n.status !== 'DISPONIBIL'; });
    const coada = sn.manevre.filter(function (m) { return m.status === 'SOLICITAT'; })
      .sort(function (a, b) { return a.tSolicitare - b.tSolicitare; });
    const planificate = sn.manevre.filter(function (m) { return m.status === 'PLANIFICAT'; });
    const inAsteptare = libere.map(function (n) { return { n: n, a: asteptareNava(n.id) }; }).filter(function (x) { return x.a; });

    const linii = [];
    const vazute = {};
    let urmatoareaLibera = null;
    ocupate.forEach(function (n) {
      if (n.manevraId) {
        if (vazute[n.manevraId]) return;
        vazute[n.manevraId] = true;
        const m = manevra(n.manevraId);
        const grup = ocupate.filter(function (x) { return x.manevraId === n.manevraId; });
        const nume = grup.map(function (x) { return x.nume; }).join(', ');
        let s = (m ? m.tipText + ' ' + traseu(m) + (m.convoi ? ' (cv. ' + m.convoi + ')' : '') : ST_ET[n.status]);
        s += grup.length > 1 ? ' blochează ' + grup.length + ' nave (' + nume + ')' : ' – ' + nume;
        if (m) s += ', ' + MAN_ET[m.status].toLowerCase() + ' din ' + hhmm(m[ultimaBorna(m)]);
        const sub = m ? subDeschisa(m) : null;
        if (sub) s += '; submanevră: ' + textSub(sub) + ' din ' + hhmm(sub.start);
        if (n.tStart && n.durataEst && n.status !== 'ALOCAT') {
          const sf = n.tStart + n.durataEst * 60000;
          s += sf > t ? ', liber estimat ' + hhmm(sf) : ', depășit cu ' + durata(t - sf);
          if (sf > t && (!urmatoareaLibera || sf < urmatoareaLibera)) urmatoareaLibera = sf;
        }
        linii.push(s);
      } else {
        let s = n.nume + ' – ' + (ST_ET[n.status] || n.status).toLowerCase() + (n.nota ? ' (' + n.nota + ')' : '');
        if (n.tStart && n.durataEst) {
          const sf = n.tStart + n.durataEst * 60000;
          s += sf > t ? ', liber estimat ' + hhmm(sf) : '';
          if (sf > t && (!urmatoareaLibera || sf < urmatoareaLibera)) urmatoareaLibera = sf;
        }
        linii.push(s);
      }
    });
    inAsteptare.forEach(function (x) {
      linii.push(x.n.nume + ' – liberă' + (x.n.locatie ? ' la ' + x.n.locatie : '') + ', în așteptare de ' + durata(t - x.a.start) +
        (x.a.cod ? ': ' + motivAsteptareText(x.a) : ' (motiv nedeclarat)'));
    });
    indisp.forEach(function (n) {
      linii.push(n.nume + ' – ' + ST_ET[n.status].toLowerCase() + (n.nota ? ' (' + n.nota + ')' : '') + ', scoasă din capacitatea turei');
    });
    liniiTerti().forEach(function (l) { linii.push(l); });
    if (coada.length) {
      const v = coada[0];
      const neprog = coada.filter(function (m) { return m.categorie === 'NEPROG'; }).length;
      linii.push(coada.length + ' ' + pl(coada.length, 'solicitare', 'solicitări') + ' fără navă transmisă' +
        (neprog ? ' (' + neprog + ' ' + pl(neprog, 'neprogramată', 'neprogramate') + ')' : '') +
        ', cea mai veche: ' + durata(t - v.tSolicitare) + ' (' + v.tipText + ' ' + traseu(v) + (v.solicitant ? ' – ' + v.solicitant : '') + ')');
    }
    if (planificate.length) linii.push(planificate.length + ' ' + pl(planificate.length, 'manevră anticipată', 'manevre anticipate') + ' în listă, încă nesolicitate');

    let nivel, principal;
    if (!capac.length) {
      nivel = 'rosu'; principal = 'Nicio navă de manevră operativă în tură.';
    } else if (!libere.length) {
      nivel = 'rosu';
      principal = 'Flotă ocupată ' + ocupate.length + '/' + capac.length + '.' + (urmatoareaLibera ? ' Următoarea navă liberă estimat la ' + hhmm(urmatoareaLibera) + '.' : '');
    } else if (coada.length) {
      nivel = 'galben';
      principal = libere.length + ' ' + pl(libere.length, 'navă disponibilă', 'nave disponibile') + ', ' +
        coada.length + ' ' + pl(coada.length, 'solicitare', 'solicitări') + ' fără navă transmisă.';
    } else {
      nivel = 'verde';
      principal = 'Flotă: ' + libere.length + '/' + capac.length + ' disponibile. Fără solicitări în așteptare.';
    }
    return { nivel: nivel, principal: principal, linii: linii, inTura: inTura, capac: capac, libere: libere, ocupate: ocupate, indisp: indisp, coada: coada, planificate: planificate, inAsteptare: inAsteptare };
  }

  /* ================= Randare ================= */

  function randeaza() {
    const sn = S.snap;
    $('tura').textContent = 'Tura ' + (sn.tura.cod === 'Z' ? 'ZI' : 'NOAPTE') + ' · ' + hhmm(sn.tura.start) + '–' + hhmm(sn.tura.end) + ' · ' + fmtData.format(new Date(sn.tura.start));
    randeazaRezumat();
    randeazaFlota();
    randeazaLinie();
    randeazaManevre();
    randeazaTabel();
    $('subsol').textContent = 'Versiune date ' + sn.v + ' · orele sunt înregistrate de server · ' +
      (S.mod === 'DISP' ? 'mod dispecer: ' + (S.user ? S.user.nume : '') : 'vizualizare read-only, actualizare automată la ' + (C.POLL_VIEW_SEC || 60) + ' s');
    tick();
  }

  function randeazaRezumat() {
    const a = analiza(), sn = S.snap, t = acum();
    $('dece').className = 'dece ' + a.nivel;
    $('dece').innerHTML = '<div class="principal">' + esc(a.principal) + '</div>' +
      (a.linii.length ? '<ul>' + a.linii.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '');

    const k = sn.kpi;
    const nImp = a.inTura.filter(function (n) { return n.tip === 'IMP'; }).length;
    const nRem = a.inTura.filter(function (n) { return n.tip === 'REM'; }).length;
    const ceaMaiVeche = a.coada.length ? t - a.coada[0].tSolicitare : null;
    const inCurs = sn.manevre.filter(function (m) { return ST_OCUPA.indexOf(m.status) >= 0; }).length;
    const anulate = sn.manevre.filter(function (m) { return m.status === 'ANULAT'; }).length;
    const astMax = a.inAsteptare.reduce(function (mx, x) { return Math.max(mx, t - x.a.start); }, 0);
    const faraMotiv = a.inAsteptare.filter(function (x) { return !x.a.cod; }).length;
    const prag = function (min) { return min * 60000; };

    const kpis = [
      {
        et: 'Nave ocupate', val: a.ocupate.length + '/' + a.capac.length,
        det: a.libere.length + ' ' + pl(a.libere.length, 'disponibilă', 'disponibile') + (a.indisp.length ? ' · ' + a.indisp.length + ' ' + pl(a.indisp.length, 'indisponibilă', 'indisponibile') : '') + ' · tură: ' + nImp + ' IMP' + (nRem ? ' + ' + nRem + ' REM' : ''),
        cls: !a.capac.length || !a.libere.length ? 'rosu' : 'verde'
      },
      {
        et: 'Coadă solicitări', val: String(a.coada.length),
        det: (ceaMaiVeche !== null ? 'cea mai veche: ' + durata(ceaMaiVeche) : 'fără solicitări neatribuite') + (a.planificate.length ? ' · ' + a.planificate.length + ' în listă' : ''),
        cls: ceaMaiVeche !== null && ceaMaiVeche > prag(C.PRAG_COADA_MIN || 60) ? 'rosu' : (a.coada.length ? 'galben' : 'verde')
      },
      {
        et: 'Așteptare medie front', val: k.asteptareMedieMin === null ? '—' : durata(k.asteptareMedieMin * 60000),
        det: 'solicitare → T1, manevre plecate în tură',
        cls: k.asteptareMedieMin === null ? '' : (k.asteptareMedieMin > (C.PRAG_ASTEPTARE_MIN || 60) ? 'rosu' : 'verde')
      },
      {
        et: 'Nave libere în așteptare', val: String(a.inAsteptare.length),
        det: a.inAsteptare.length ? 'cea mai lungă: ' + durata(astMax) + (faraMotiv ? ' · ' + faraMotiv + ' fără motiv' : '') : 'după T4, până la următorul T0',
        cls: faraMotiv ? 'galben' : (a.inAsteptare.length && a.coada.length ? 'galben' : '')
      },
      {
        et: 'Manevre finalizate', val: String(k.manevreFinalizate),
        det: inCurs + ' în execuție' + (anulate ? ' · ' + anulate + ' ' + pl(anulate, 'anulată', 'anulate') : ''), cls: ''
      }
    ];
    $('kpis').innerHTML = kpis.map(function (x) {
      return '<div class="kpi ' + x.cls + '"><div class="et">' + esc(x.et) + '</div><div class="val">' + esc(x.val) + '</div><div class="det">' + esc(x.det) + '</div></div>';
    }).join('');
    $('capFlota').textContent = a.inTura.length + ' nave planificate în tură · ' + a.libere.length + ' ' + pl(a.libere.length, 'disponibilă', 'disponibile');
  }

  /** Butonul pasului următor (aceeași formă în listă și pe carduri). */
  function butonPas(m) {
    const p = pasUrmator(m);
    if (!p) return '';
    const cls = p === 'tSolicitare' ? '' : p === 't4' ? 'mov' : p === 't0' ? 'verde' : 'primar';
    return '<button class="btn mic ' + cls + '" data-act="pas" data-pas="' + p + '" data-id="' + esc(m.id) + '">' + esc(PAS_BUTON[p]) + '</button>';
  }
  function butonSub(m) {
    if (['IN_CURS', 'CUPLAT', 'IN_TRANSPORT'].indexOf(m.status) < 0) return '';
    const s = subDeschisa(m);
    return '<button class="btn mic ' + (s ? 'galben' : 'ghost') + '" data-act="sub" data-id="' + esc(m.id) + '" title="' +
      (s ? 'Încheie submanevra și reia manevra principală' : 'Barja e blocată: deschide o submanevră (mutare / ancorare / asistență)') + '">' +
      (s ? '⏹ Reia manevra' : '⤷ Submanevră') + '</button>';
  }

  function randeazaFlota() {
    const disp = S.mod === 'DISP';
    $('flota').innerHTML = S.snap.nave.map(function (n) {
      const m = n.manevraId ? manevra(n.manevraId) : null;
      const ast = !m && n.status === 'DISPONIBIL' ? asteptareNava(n.id) : null;
      let ce = '', cronHtml = '', act = '', badge = ST_ET[n.status] || n.status, cls = n.status;
      if (m) {
        const sub = subDeschisa(m);
        const ub = ultimaBorna(m);
        ce = '<div class="ce"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m)) + (m.operator ? ' – ' + esc(m.operator) : '') +
          (m.convoi ? ' · cv. ' + esc(m.convoi) : '') + (m.barje ? '<br><span class="mut">' + esc(m.barje) + '</span>' : '') +
          '<br><span class="faza">' + esc(MAN_ET[m.status]) + ' · ' + esc(BORNA_SCURT[ub]) + ' ' + hhmm(m[ub]) + '</span>' +
          (sub ? '<br><span class="sub-act">⤷ submanevră: ' + esc(textSub(sub)) + ' din ' + hhmm(sub.start) + '</span>' : '') + '</div>';
        let est;
        if (n.status === 'ALOCAT') est = 'transmis la ' + hhmm(m.t0) + ' · așteaptă plecarea';
        else if (n.durataEst) est = 'est. ' + durata(n.durataEst * 60000) + ' · liber ~' + hhmm(n.tStart + n.durataEst * 60000);
        else est = 'din ' + hhmm(n.tStart);
        cronHtml = '<div class="cron"><span class="t" data-t0="' + (n.tStart || m[ub]) + '"></span><span class="est">' + esc(est) + '</span></div>' +
          (n.durataEst && n.status !== 'ALOCAT' ? '<div class="bara"><i data-bar-start="' + n.tStart + '" data-bar-dur="' + n.durataEst + '"></i></div>' : '');
        if (disp) act = butonPas(m) + butonSub(m) + '<button class="btn mic ghost" data-act="edit" data-id="' + esc(m.id) + '" title="Detaliile manevrei">✏️</button>';
      } else if (ast) {
        cls = 'ASTEPTARE';
        badge = 'În așteptare';
        ce = '<div class="ce">' + (n.locatie ? '<span class="mut">Ultima poziție: ' + esc(n.locatie) + '</span><br>' : '') +
          (ast.cod ? '<span class="motiv-ast">⏸ ' + esc(motivAsteptareText(ast)) + '</span>' : '<span class="motiv-ast lipsa">⏸ motivul așteptării nedeclarat</span>') + '</div>';
        cronHtml = '<div class="cron"><span class="t" data-t0="' + ast.start + '"></span><span class="est">liberă din ' + hhmm(ast.start) + '</span></div>';
        if (disp) act = '<button class="btn mic" data-act="motivAst" data-nava="' + esc(n.id) + '">Motiv așteptare</button>';
      } else {
        if (n.nota) ce = '<div class="ce">' + esc(n.nota) + '</div>';
        else if (n.locatie && n.status === 'DISPONIBIL') ce = '<div class="ce mut">Ultima poziție: ' + esc(n.locatie) + '</div>';
        if (n.tStart && n.status !== 'DISPONIBIL') {
          const est = n.durataEst ? 'est. ' + durata(n.durataEst * 60000) + ' · liber ~' + hhmm(n.tStart + n.durataEst * 60000) : 'din ' + hhmm(n.tStart);
          cronHtml = '<div class="cron"><span class="t" data-t0="' + n.tStart + '"></span><span class="est">' + esc(est) + '</span></div>';
        } else if (n.status === 'DISPONIBIL' && n.tStart) {
          cronHtml = '<div class="cron"><span class="est">liberă din ' + hhmm(n.tStart) + '</span></div>';
        }
        if (disp && n.status === 'DISPONIBIL') act = '<button class="btn mic" data-act="motivAst" data-nava="' + esc(n.id) + '">Motiv așteptare</button>';
      }
      if (disp && !n.manevraId) act += '<button class="btn mic ghost" data-act="statusNava" data-nava="' + esc(n.id) + '">Schimbă status</button>';
      const cdt = '<div class="cdt">Cdt. <b>' + esc(n.comandant || '—') + '</b>' +
        (disp ? ' <button type="button" class="btn-link" data-act="cart" data-nava="' + esc(n.id) + '">schimb cart</button>' : '') + '</div>';
      return '<article class="nava st-' + esc(cls) + (n.activTura ? '' : ' off') + '" data-nava-card="' + esc(n.id) + '" data-status="' + esc(cls) + '"' +
        (ast && !ast.cod ? ' data-fara-motiv="1"' : '') + '>' +
        '<div class="cap"><div><div class="nume">' + esc(n.nume) + '</div><div class="prop">' + esc(n.tip + (n.proprietar ? ' · ' + n.proprietar : '')) + (n.activTura ? '' : ' · în afara turei') + '</div></div>' +
        '<span class="badge st-' + esc(cls) + '">' + esc(badge) + '</span></div>' +
        cdt + ce + cronHtml + (act ? '<div class="actiuni">' + act + '</div>' : '') + '</article>';
    }).join('') + (S.snap.terti || []).filter(function (x) { return x.status === 'ACCEPTAT' || x.status === 'ACTIV'; }).map(cardTert).join('');
  }

  /** Ordinea listei: întâi cele în execuție (cele mai avansate sus), apoi solicitările (cele mai vechi sus), apoi lista anticipată. */
  function ordineLista(a, b) {
    const ga = a.status === 'PLANIFICAT' ? 2 : a.status === 'SOLICITAT' ? 1 : 0;
    const gb = b.status === 'PLANIFICAT' ? 2 : b.status === 'SOLICITAT' ? 1 : 0;
    if (ga !== gb) return ga - gb;
    if (ga === 0) return (RANG[b.status] - RANG[a.status]) || (a.t0 - b.t0);
    if (ga === 1) return (a.prioritate - b.prioritate) || (a.tSolicitare - b.tSolicitare);
    return (a.prioritate - b.prioritate) || (a.creatLa - b.creatLa);
  }

  function celBorne(m) {
    return '<div class="borne">' + BORNE.slice(1).map(function (b) {
      return '<span class="' + (m[b] ? 'b-ok' : (pasUrmator(m) === b ? 'b-urm' : 'b-gol')) + '" title="' + esc(BORNA_ET[b]) + '">' +
        BORNA_SCURT[b] + ' ' + (m[b] ? hhmm(m[b]) : '··') + '</span>';
    }).join('') + '</div>';
  }

  function randeazaManevre() {
    const disp = S.mod === 'DISP';
    const pr = S.snap.prioritati || {};
    const lista = S.snap.manevre.filter(manevraDeschisa).sort(ordineLista);
    const nr = function (st) { return lista.filter(function (m) { return st.indexOf(m.status) >= 0; }).length; };
    $('capManevre').textContent = nr(ST_OCUPA) + ' în execuție · ' + nr(['SOLICITAT']) + ' solicitate · ' + nr(['PLANIFICAT']) + ' în listă (anticipate)';
    $('listaManevre').innerHTML = lista.length ? lista.map(function (m) {
      const ub = ultimaBorna(m);
      const sub = subDeschisa(m);
      const pragCoada = m.status === 'SOLICITAT' ? ' data-prag="' + (C.PRAG_COADA_MIN || 60) + '"' : '';
      const sol = m.tSolicitare
        ? '<b>' + hhmm(m.tSolicitare) + '</b> · ' + esc(CANAL_ET[m.canal] || m.canal) + '<br><span class="mut">' + esc(m.solicitant) + '</span>' +
          (m.interogari.length ? ' <span class="nr-int" title="Interogări: ' + esc(m.interogari.map(function (x) { return hhmm(x.t) + ' ' + x.cine; }).join('; ')) + '">❔' + m.interogari.length + '</span>' : '')
        : '<span class="mut">anticipată · ' + esc(m.sursaLista || 'manual') + '</span>';
      const exec = m.nave.length
        ? esc(m.nave.map(numeNava).join(', ')) + ((m.comandanti || []).length ? '<br><span class="mut">Cdt. ' + esc(textComandanti(m, S.snap)) + '</span>' : '')
        : '<span class="mut">—</span>';
      return '<div class="man-rand s-' + esc(m.status) + '" data-man="' + esc(m.id) + '">' +
        '<div class="mr-st"><span class="chip-st s-' + esc(m.status) + '">' + esc(MAN_ET[m.status]) + '</span>' +
          (ub && m.status !== 'PLANIFICAT' ? '<span class="varsta" data-t0="' + m[ub] + '"' + pragCoada + '></span>' : '') + '</div>' +
        '<div class="mr-man"><span class="prio p' + m.prioritate + '" title="' + esc(pr[m.prioritate] || '') + '">P' + m.prioritate + '</span> <b>' + esc(m.tipText) + '</b>' +
          (m.convoi ? ' · cv. ' + esc(m.convoi) : '') + (m.impingatorLinie ? ' · ' + esc(m.impingatorLinie) : '') +
          '<br>' + esc([m.barje, m.marfa].filter(Boolean).join(' · ') || '—') +
          (sub ? '<br><span class="sub-act">⤷ ' + esc(textSub(sub)) + ' din ' + hhmm(sub.start) + '</span>' : '') + '</div>' +
        '<div class="mr-tr">' + esc(traseu(m) || '—') + (m.operator ? '<br><span class="mut">' + esc(m.operator) + '</span>' : '') + '</div>' +
        '<div class="mr-sol">' + sol + '</div>' +
        '<div class="mr-ex">' + exec + '</div>' +
        '<div class="mr-bo">' + celBorne(m) + '</div>' +
        (disp ? '<div class="mr-act">' + butonPas(m) + butonSub(m) +
          '<button class="btn mic ghost" data-act="edit" data-id="' + esc(m.id) + '" title="Detaliile manevrei">✏️</button>' +
          '<button class="btn mic ghost rosu-t" data-act="cancel" data-id="' + esc(m.id) + '" title="' + (m.status === 'PLANIFICAT' ? 'Scoate din listă' : 'Anulează') + '">✖</button></div>'
          : '<div class="mr-act"><button class="btn mic ghost" data-act="vezi" data-id="' + esc(m.id) + '" title="Detaliile manevrei">ⓘ</button></div>') +
        '</div>';
    }).join('') : '<div class="gol">Nicio manevră în listă.' + (disp ? ' Apasă „Manevre” ca să adaugi manevrele anticipate ale turei.' : '') + '</div>';
  }

  /** Actualizare la fiecare secundă, fără re-randare (nu strică click-urile sau formularele). */
  function tick() {
    const t = acum();
    $('ceas').textContent = fmtOra.format(new Date(t));
    if (!S.snap) return;
    document.querySelectorAll('[data-t0]').forEach(function (el) {
      const t0 = Number(el.dataset.t0);
      el.textContent = cron(t - t0);
      if (el.dataset.prag) el.classList.toggle('rosu', t - t0 > Number(el.dataset.prag) * 60000);
    });
    document.querySelectorAll('[data-dur0]').forEach(function (el) {
      const v = t - Number(el.dataset.dur0);
      el.textContent = '▶ ' + durata(v);
      const p = Number(el.dataset.pragMs);
      el.parentElement.classList.toggle('rosu', !!p && v > p);
    });
    document.querySelectorAll('[data-nava-card]').forEach(function (card) {
      const bar = card.querySelector('[data-bar-start]');
      let galben = false, depasit = false;
      if (bar) {
        const r = (t - Number(bar.dataset.barStart)) / (Number(bar.dataset.barDur) * 60000);
        bar.style.width = Math.min(100, Math.max(2, r * 100)) + '%';
        depasit = r >= 1; galben = !depasit && r >= 0.8;
      }
      if (card.dataset.faraMotiv) galben = true;
      card.classList.toggle('galben', galben);
      card.classList.toggle('depasit', depasit);
    });
    S.tickCount++;
    if (S.tickCount % 15 === 0) { randeazaRezumat(); stareConexiune(); }
  }

  /* ================= Modal ================= */

  let modalSubmit = null;

  function deschideModal(titlu, corp, butoane, onSubmit) {
    $('modal').classList.remove('mare');
    $('modalTitlu').textContent = titlu;
    $('modalCorp').innerHTML = corp;
    $('modalSubsol').innerHTML = butoane.map(function (b, i) {
      return '<button type="button" class="btn ' + (b.cls || '') + '" data-btn="' + i + '">' + esc(b.text) + '</button>';
    }).join('');
    modalSubmit = function (i) { return butoane[i].fn ? butoane[i].fn(new FormData($('modalForm'))) : inchideModal(); };
    const dlg = $('modal');
    if (!dlg.open) dlg.showModal();
    const primul = dlg.querySelector('.modal-corp input:not([type=hidden]):not([type=radio]):not([type=checkbox]), .modal-corp select, .modal-corp textarea');
    if (primul && window.matchMedia('(pointer:fine)').matches) primul.focus();
    S.modalOnSubmit = onSubmit;
  }

  function inchideModal() { const dlg = $('modal'); if (dlg.open) dlg.close(); }

  $('modal').addEventListener('click', async function (e) {
    if (e.target.closest('[data-close]')) { inchideModal(); return; }
    const b = e.target.closest('[data-btn]');
    if (!b || b.disabled) return;
    const toate = $('modalSubsol').querySelectorAll('button');
    toate.forEach(function (x) { x.disabled = true; });
    try {
      await modalSubmit(Number(b.dataset.btn));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      toate.forEach(function (x) { x.disabled = false; });
    }
  });
  $('modalForm').addEventListener('submit', function (e) { e.preventDefault(); });

  function optiuni(lista, selectat, gol) {
    return (gol !== undefined ? '<option value="">' + esc(gol) + '</option>' : '') + lista.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (String(o.v) === String(selectat) ? ' selected' : '') + '>' + esc(o.t) + '</option>';
    }).join('');
  }
  function optPrioritati(sel) {
    const p = (S.cfg && S.cfg.prioritati) || S.snap.prioritati || {};
    return optiuni(Object.keys(p).map(function (k) { return { v: k, t: k + ' – ' + p[k] }; }), sel);
  }
  function optTipuri(sel) {
    return optiuni((S.cfg ? S.cfg.tipuri : []).map(function (t) { return { v: t.cod, t: t.denumire + ' (' + t.durata + ' min)' }; }), sel);
  }
  function segmentCategorii(sel) {
    return '<div class="segment">' + ['ACTIV', 'PASIV', 'NEPROG'].map(function (c) {
      return '<label><input type="radio" name="categorie" value="' + c + '"' + (c === sel ? ' checked' : '') + '><span>' + CAT_ET[c] + '</span></label>';
    }).join('') + '</div>';
  }
  function datalist(id, camp) {
    const vals = Array.from(new Set(S.snap.manevre.map(function (m) { return m[camp]; }).filter(Boolean))).sort();
    return '<datalist id="' + id + '">' + vals.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') + '</datalist>';
  }
  const LEGENDA = '<p class="mut mic legenda">* câmp obligatoriu</p>';

  /* ---------- Dane și operatori (NomenclatorMarfa, prin Situația dispecer) ---------- */

  /** „D80”, „d 80” și „80” sunt aceeași dană. */
  function cheiDana(v) {
    const k = String(v || '').replace(/\s+/g, '').toUpperCase();
    if (!k) return [];
    if (/^D\d+$/.test(k)) return [k, k.substring(1)];
    if (/^\d+$/.test(k)) return [k, 'D' + k];
    return [k];
  }
  function aceeasiDana(a, b) {
    const ka = cheiDana(a), kb = cheiDana(b);
    return ka.some(function (k) { return kb.indexOf(k) >= 0; });
  }
  function operatorPentruDana(dana) {
    const nom = S.sit && S.sit.nomenclator;
    if (!nom || !dana) return '';
    const g = nom.dane.find(function (x) { return aceeasiDana(x.dana, dana); });
    return g ? g.operator : '';
  }
  function listaOperatori(extra) {
    const m = {};
    const add = function (v) { v = String(v || '').trim(); if (v && !m[v.toUpperCase()]) m[v.toUpperCase()] = v; };
    ((S.sit && S.sit.nomenclator && S.sit.nomenclator.operatori) || []).forEach(add);
    S.snap.manevre.forEach(function (x) { add(x.operator); });
    add(extra);
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return a.localeCompare(b, 'ro'); });
  }
  function htmlOperator(nume, val) {
    return '<select name="' + nume + '" data-operator>' + optiuni(listaOperatori(val).map(function (o) { return { v: o, t: o }; }), val, '—') +
      '<option value="__ALT__">Alt operator (scrie)…</option></select>';
  }
  /** Reface opțiunile unui câmp operator păstrând valoarea (după încărcarea nomenclatorului). */
  function reumpleOperator(el) {
    if (!el || el.tagName !== 'SELECT') return;
    const v = el.value === '__ALT__' ? '' : el.value;
    const auto = el.dataset.auto;
    el.innerHTML = optiuni(listaOperatori(v).map(function (o) { return { v: o, t: o }; }), v, '—') + '<option value="__ALT__">Alt operator (scrie)…</option>';
    el.value = v;
    el.dataset.auto = auto || '';
  }
  /** „Alt operator…” transformă lista într-un câmp de text liber (cazurile rare de închiriere). */
  function legaOperator(el) {
    if (!el) return;
    el.addEventListener('change', function () {
      if (el.value !== '__ALT__') return;
      const inp = document.createElement('input');
      inp.name = el.name; inp.maxLength = 60; inp.placeholder = 'Numele operatorului';
      el.replaceWith(inp);
      inp.focus();
    });
  }
  function seteazaOperator(el, op) {
    if (!el || !op) return;
    if (el.tagName === 'SELECT' && !Array.from(el.options).some(function (o) { return o.value === op; })) {
      el.insertBefore(new Option(op, op), el.lastElementChild);
    }
    auto(el, op);
  }
  function datalistDane(id) {
    const vals = {};
    ((S.sit && S.sit.nomenclator && S.sit.nomenclator.dane) || []).forEach(function (x) { vals[x.dana] = x.operator; });
    S.snap.manevre.forEach(function (m) { if (m.dana && vals[m.dana] === undefined) vals[m.dana] = m.operator || ''; });
    return '<datalist id="' + id + '">' + Object.keys(vals).sort().map(function (v) {
      return '<option value="' + esc(v) + '"' + (vals[v] ? ' label="' + esc(vals[v]) + '"' : '') + '>';
    }).join('') + '</datalist>';
  }

  /**
   * Câmp „auto”: completat de aplicație, recalculat la fiecare selecție.
   * Odată modificat de dispecer, nu mai este suprascris.
   */
  function auto(el, val) {
    if (!el) return;
    if (!el.value || el.dataset.auto === '1') { el.value = val || ''; el.dataset.auto = val ? '1' : ''; }
  }
  function urmaresteManual(f, nume) {
    nume.forEach(function (n) {
      const el = f.elements[n];
      if (!el) return;
      // aplicația nu declanșează niciodată input/change pe aceste câmpuri → orice astfel de eveniment e al dispecerului
      el.addEventListener('input', function () { el.dataset.auto = ''; });
      el.addEventListener('change', function () { el.dataset.auto = ''; });
    });
  }

  /* ---------- Ora evenimentului (T0–T3) ---------- */

  function pragFaraMotivMin() { return (S.cfg && S.cfg.corectieFaraMotivMin) || 30; }
  function hhmmLocal(t) { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

  /**
   * Ora reală a evenimentului: implicit acum, modificabilă de dispecer (înregistrarea vine adesea după eveniment).
   * Până la pragul din backend (30 min) nu cere motiv; peste prag cere motiv și apare marcajul „corectat”.
   * `ancora` = ora pasului anterior (ex. T2 pentru T3): ziua orei introduse se alege față de ea și de acum,
   * deci trecerea peste miezul nopții e tratată corect.
   */
  function blocOra(eticheta, ancora, ancoraEt) {
    const acumHM = hhmmLocal(acum());
    return '<div class="grid2 ora-bloc"><label>' + esc(eticheta) + '<input type="time" name="ora" step="60" value="' + acumHM + '" data-implicit="' + acumHM + '"' +
      (ancora ? ' data-ancora="' + ancora + '" data-ancora-et="' + esc(ancoraEt || 'pasului anterior') + '"' : '') + '></label>' +
      '<label data-ora-motiv hidden>Motivul înregistrării târzii *<input name="motivCor" maxlength="200" placeholder="ex. anunț primit pe stație, introdus ulterior"></label></div>' +
      '<p class="mut mic" data-ora-info>Lasă ora curentă dacă evenimentul are loc acum; altfel pune ora reală (până la ' + pragFaraMotivMin() + ' min în urmă fără motiv).</p>';
  }
  function ziOraScurt(t) {
    const d = new Date(t), azi = new Date(acum());
    const ieri = new Date(acum()); ieri.setDate(ieri.getDate() - 1);
    const zi = d.toDateString() === azi.toDateString() ? 'azi' : d.toDateString() === ieri.toDateString() ? 'ieri' : fmtData.format(d);
    return hhmm(t) + ' (' + zi + ')';
  }
  /**
   * null = ora implicită (serverul pune ora exactă); {t} = ora aleasă; {eroare} = oră imposibilă.
   * Dintre ieri / azi / mâine la ora HH:MM se alege cea mai recentă care nu e în viitor
   * și nu e înaintea pasului anterior.
   */
  function timpDinOra(f) {
    const el = f.elements.ora;
    if (!el || !el.value || el.value === el.dataset.implicit) return null;
    const p = el.value.split(':').map(Number);
    const now = acum();
    const anc = Number(el.dataset.ancora) || null;
    const ancMin = anc ? anc - (anc % 60000) : null;       // același minut cu pasul anterior e valid
    const cand = [-1, 0, 1].map(function (dz) {
      const d = new Date(now);
      d.setDate(d.getDate() + dz);
      d.setHours(p[0], p[1], 0, 0);
      return d.getTime();
    });
    const valide = cand.filter(function (t) { return t <= now + 60000 && (!ancMin || t >= ancMin); });
    if (!valide.length) {
      // interpretarea cea mai apropiată de acum decide mesajul: varianta viitoare mai apropiată → „în viitor”
      const trecut = Math.max.apply(null, cand.filter(function (t) { return t <= now + 60000; }));
      const viitor = Math.min.apply(null, cand.filter(function (t) { return t > now + 60000; }));
      if (viitor - now < now - trecut) return { eroare: 'Ora ' + el.value + ' este în viitor.' };
      return { eroare: 'Ora ' + el.value + ' este înaintea ' + el.dataset.ancoraEt + ' (' + ziOraScurt(anc) + ').' };
    }
    let t = Math.max.apply(null, valide);
    if (anc && t < anc) t = anc;                            // același minut: nu înaintea pasului anterior
    return { t: t };
  }
  function legaOra(f) {
    const el = f.elements.ora;
    if (!el) return;
    const upd = function () {
      const r = timpDinOra(f);
      const info = f.querySelector('[data-ora-info]');
      const peste = !!(r && r.t !== undefined && acum() - r.t > pragFaraMotivMin() * 60000);
      f.querySelector('[data-ora-motiv]').hidden = !peste;
      info.classList.toggle('eroare', !!(r && r.eroare));
      if (r && r.eroare) info.textContent = r.eroare;
      else if (r) info.textContent = 'Ora aleasă: ' + ziOraScurt(r.t) + ', acum ' + durata(acum() - r.t) + (peste ? ' — peste ' + pragFaraMotivMin() + ' min: motivul e obligatoriu.' : '.');
    };
    el.addEventListener('input', upd);
    el.addEventListener('change', upd);
  }
  function citesteOra(f) {
    const r = timpDinOra(f);
    if (r === null) return {};
    if (r.eroare) throw new Error(r.eroare);
    if (acum() - r.t > pragFaraMotivMin() * 60000) {
      const motiv = String(f.elements.motivCor.value || '').trim();
      if (!motiv) throw new Error('Ora e cu peste ' + pragFaraMotivMin() + ' min în urmă: completează motivul.');
      return { t: r.t, motivCorectie: motiv };
    }
    return { t: r.t };
  }

  /* ---------- Motive de întârziere: multiple, cu minute și notă ---------- */

  const MOTIVE_TITLU = {
    ATRIBUIRE: 'Motive întârziere atribuire <span class="mut">(de ce manevra nu a putut începe la timp — se pot alege mai multe)</span>',
    DURATA: 'Motive durată manevră <span class="mut">(de ce a durat mult manevrarea — se pot alege mai multe)</span>'
  };
  function motiveEtapa(etapa) {
    return (S.cfg ? S.cfg.motive : []).filter(function (m) { return (m.etapa || 'ATRIBUIRE') === etapa; });
  }
  function blocMotive(etapa) {
    return '<div class="motive" data-motive-bloc="' + etapa + '"><div class="eticheta">' + MOTIVE_TITLU[etapa] + '</div>' +
      '<div class="chips">' + motiveEtapa(etapa).map(function (m) {
        return '<label class="chip" title="' + esc(m.imputabil) + '"><input type="checkbox" data-motiv="' + esc(m.cod) + '"><span>' + esc(m.text) + '</span></label>';
      }).join('') + '</div><div class="motive-sel" data-motive-sel></div></div>';
  }
  /**
   * Leagă un bloc de motive (identificat prin container); întoarce funcția care citește lista [{cod, min, nota}].
   * Fiecare motiv ales are buton de ștergere; bifa din listă funcționează la fel în ambele sensuri.
   */
  function legaMotive(bloc, existente) {
    const stare = new Map();
    (existente || []).forEach(function (x) { stare.set(x.cod, { min: x.min === null || x.min === undefined ? '' : x.min, nota: x.nota || '' }); });
    const zona = bloc.querySelector('[data-motive-sel]');
    const text = function (cod) { const m = (S.cfg.motive || []).find(function (x) { return x.cod === cod; }); return m ? m.text : cod; };
    const bife = function () { bloc.querySelectorAll('[data-motiv]').forEach(function (cb) { cb.checked = stare.has(cb.dataset.motiv); }); };
    function salveaza() {
      zona.querySelectorAll('[data-cod]').forEach(function (r) {
        stare.set(r.dataset.cod, { min: r.querySelector('[data-m="min"]').value, nota: r.querySelector('[data-m="nota"]').value });
      });
    }
    function randeazaSel() {
      const coduri = Array.from(stare.keys());
      zona.innerHTML = coduri.length ? '<div class="motiv-cap"><span>Motiv</span><span>Timp (min)</span><span>Detaliu</span><span></span></div>' + coduri.map(function (cod) {
        const v = stare.get(cod);
        return '<div class="motiv-rand" data-cod="' + esc(cod) + '"><span>' + esc(text(cod)) + '</span>' +
          '<input type="number" data-m="min" min="0" max="1440" step="1" inputmode="numeric" placeholder="min" value="' + esc(v.min) + '">' +
          '<input data-m="nota" maxlength="200" placeholder="detaliu (opțional)" value="' + esc(v.nota) + '">' +
          '<button type="button" class="sterge" data-sterge="' + esc(cod) + '" title="Șterge motivul" aria-label="Șterge motivul ' + esc(text(cod)) + '">×</button></div>';
      }).join('') + '<div class="mut mic">Total declarat: <b data-motive-total></b></div>' : '';
      bife();
      total();
    }
    function total() {
      const el = zona.querySelector('[data-motive-total]');
      if (!el) return;
      let s = 0;
      zona.querySelectorAll('[data-m="min"]').forEach(function (i) { s += Number(i.value) || 0; });
      el.textContent = durata(s * 60000);
    }
    bloc.querySelectorAll('[data-motiv]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        salveaza();
        if (cb.checked) { if (!stare.has(cb.dataset.motiv)) stare.set(cb.dataset.motiv, { min: '', nota: '' }); }
        else stare.delete(cb.dataset.motiv);
        randeazaSel();
      });
    });
    zona.addEventListener('click', function (e) {
      const b = e.target.closest('[data-sterge]');
      if (!b) return;
      salveaza();
      stare.delete(b.dataset.sterge);
      randeazaSel();
    });
    zona.addEventListener('input', total);
    randeazaSel();
    return function citeste() {
      salveaza();
      const max = (S.cfg && S.cfg.motiveMax) || 12;
      if (stare.size > max) throw new Error('Cel mult ' + max + ' motive.');
      return Array.from(stare.keys()).map(function (cod) {
        const v = stare.get(cod);
        const min = v.min === '' ? null : Number(v.min);
        if (min !== null && (!isFinite(min) || min < 0 || min > 1440)) throw new Error('Minutele pentru „' + text(cod) + '" trebuie să fie între 0 și 1440.');
        return { cod: cod, min: min, nota: String(v.nota || '').trim() };
      });
    };
  }

  /* ---------- Situația dispecer ---------- */

  async function incarcaSituatie(fortat) {
    if (!fortat && S.sit && Date.now() - S.sit.primit < 60000) return S.sit;
    const p = { a: 'sit', s: S.s };
    if (fortat) p.fresh = '1';
    const j = await apiGet(p);
    if (!j.ok) {
      if (j.cod === 'AUTH') iesire(j.eroare);
      throw new Error(j.eroare || 'Situația dispecer nu poate fi citită.');
    }
    j.primit = Date.now();
    S.sit = j;
    return j;
  }

  function distincte(lista) { return Array.from(new Set(lista.filter(Boolean))); }

  /* ---------- Ore pe borne (T0–T4, solicitare, interogări) ---------- */

  /**
   * HH:MM → moment: dintre ieri / azi / mâine se alege cel mai recent care nu e în viitor
   * și nu e înaintea bornei anterioare (trecerea peste miezul nopții e tratată corect).
   */
  function rezolvaOra(hm, anc, etAnc) {
    const p = String(hm).split(':').map(Number);
    const now = acum();
    const ancMin = anc ? anc - (anc % 60000) : null;
    const cand = [-1, 0, 1].map(function (dz) {
      const d = new Date(now);
      d.setDate(d.getDate() + dz);
      d.setHours(p[0], p[1], 0, 0);
      return d.getTime();
    });
    const valide = cand.filter(function (t) { return t <= now + 60000 && (!ancMin || t >= ancMin); });
    if (!valide.length) {
      const trecut = Math.max.apply(null, cand.filter(function (t) { return t <= now + 60000; }));
      const viitor = Math.min.apply(null, cand.filter(function (t) { return t > now + 60000; }));
      if (viitor - now < now - trecut) return { eroare: 'Ora ' + hm + ' este în viitor.' };
      return { eroare: 'Ora ' + hm + ' este înaintea ' + (etAnc || 'bornei anterioare') + ' (' + ziOraScurt(anc) + ').' };
    }
    let t = Math.max.apply(null, valide);
    if (anc && t < anc) t = anc;
    return { t: t };
  }
  /** Câmp de oră: păstrează valoarea exactă dacă nu e atinsă; „acum” pune ora curentă; × o șterge. */
  function campTimp(nume, eticheta, val, implicitAcum) {
    const hm = val ? hhmmLocal(val) : (implicitAcum ? hhmmLocal(acum()) : '');
    return '<label class="timp" data-timp="' + nume + '"><span>' + esc(eticheta) + '</span><span class="timp-r">' +
      '<input type="time" name="' + nume + '" step="60" value="' + hm + '" data-orig="' + (val || '') + '" data-orig-hm="' + (val ? hm : '') + '"' +
      (implicitAcum && !val ? ' data-implicit-hm="' + hm + '"' : '') + '>' +
      '<button type="button" class="btn mic" data-acum="' + nume + '" title="Ora curentă">acum</button>' +
      '<button type="button" class="btn mic ghost" data-sterge-t="' + nume + '" title="Șterge ora">×</button></span>' +
      '<small class="mut" data-zi="' + nume + '"></small></label>';
  }
  /** null = gol; {t}; {eroare}. */
  function citesteTimp(el, anc, etAnc) {
    if (!el || !el.value) return null;
    if (el.dataset.acumMs && el.value === hhmmLocal(Number(el.dataset.acumMs))) return { t: Number(el.dataset.acumMs) };
    if (el.dataset.origHm && el.value === el.dataset.origHm) return { t: Number(el.dataset.orig) };
    if (el.dataset.implicitHm && el.value === el.dataset.implicitHm) return { t: Math.max(acum() - 1000, anc || 0) };
    return rezolvaOra(el.value, anc, etAnc);
  }
  function legaTimpi(zona, laSchimbare) {
    zona.addEventListener('click', function (e) {
      const a = e.target.closest('[data-acum]'), s = e.target.closest('[data-sterge-t]');
      if (!a && !s) return;
      const el = zona.querySelector('input[name="' + (a ? a.dataset.acum : s.dataset.stergeT) + '"]');
      if (a) { const t = acum(); el.value = hhmmLocal(t); el.dataset.acumMs = t; }
      else { el.value = ''; }
      if (laSchimbare) laSchimbare();
    });
    zona.addEventListener('input', function (e) { if (e.target.type === 'time' && laSchimbare) laSchimbare(); });
    zona.addEventListener('change', function (e) { if (e.target.type === 'time' && laSchimbare) laSchimbare(); });
  }

  /* ---------- Alegerea navelor și a comandanților ---------- */

  function nrNaveTip(cod) { const t = (S.cfg.tipuri || []).find(function (x) { return x.cod === cod; }); return t ? t.nrNave : 1; }

  /** Navele care pot fi alocate manevrei m (cele proprii libere + terții confirmați, plus cele deja alocate ei). */
  function optiuniNave(m, blocat) {
    const nr = nrNaveTip(m.tip);
    const tipInput = nr === 1 ? 'radio' : 'checkbox';
    const nave = S.snap.nave.filter(function (n) { return n.activTura || m.nave.indexOf(n.id) >= 0; });
    const terti = (S.snap.terti || []).filter(function (x) {
      const alta = manevraActivaTert(x);
      return (x.status === 'ACCEPTAT' || x.status === 'ACTIV') && (!alta || alta.id === m.id) || m.nave.indexOf('T:' + x.id) >= 0;
    });
    return '<div class="alegeri" data-nave>' + (nr === 1 && !blocat ? '<label><input type="radio" name="nava" value=""' + (m.nave.length ? '' : ' checked') + '><span class="mut">— nealocat —</span></label>' : '') +
      nave.map(function (n) {
        const a = m.nave.indexOf(n.id) >= 0;
        const ok = a || (n.status === 'DISPONIBIL' && !n.manevraId);
        const ast = n.status === 'DISPONIBIL' ? asteptareNava(n.id) : null;
        return '<label class="' + (ok ? '' : 'dez') + '"><input type="' + tipInput + '" name="nava" value="' + esc(n.id) + '"' + (a ? ' checked' : '') + (ok && !blocat ? '' : ' disabled') + '>' +
          '<span><b>' + esc(n.nume) + '</b> <span class="mut">· ' + esc(ast ? 'liberă din ' + hhmm(ast.start) : (ST_ET[n.status] || n.status)) + '</span></span></label>';
      }).join('') + terti.map(function (x) {
        const id = 'T:' + x.id;
        return '<label class="tert-opt"><input type="' + tipInput + '" name="nava" value="' + esc(id) + '"' + (m.nave.indexOf(id) >= 0 ? ' checked' : '') + (blocat ? ' disabled' : '') + '>' +
          '<span><b>TERȚ ' + esc(numeTert(x)) + '</b> <span class="mut">· ' + esc(TERT_ET[x.status]) + '</span></span></label>';
      }).join('') + '</div>' + (blocat ? '<p class="mut mic">Împingătorul nu se mai schimbă după T1; comandantul se poate schimba (schimb de cart).</p>' : '');
  }
  /** Câmpurile de comandant apar pentru navele bifate; valoarea propusă = ultimul de pe manevră sau cel de cart. */
  function legaCdt(f, m) {
    const zona = f.querySelector('[data-cdt-zona]');
    const scrise = {};
    function campuri() {
      zona.querySelectorAll('[data-cdt-nava]').forEach(function (i) { scrise[i.dataset.cdtNava] = i.value; });
      const alese = Array.from(f.querySelectorAll('input[name=nava]:checked')).map(function (i) { return i.value; }).filter(Boolean);
      zona.innerHTML = alese.map(function (id) {
        const dupaT1 = !!m.t1;
        return campCdt(id, 'Comandant de gardă – ' + numeExec(id, S.snap) + (dupaT1 ? ' (schimbă doar la schimbul de cart)' : ''),
          scrise[id] !== undefined ? scrise[id] : (ultimCdt(m, id) || cdtCurent(id)), true);
      }).join('');
    }
    f.querySelectorAll('input[name=nava]').forEach(function (i) { i.addEventListener('change', campuri); });
    campuri();
  }
  function naveAlese(f) { return Array.from(f.querySelectorAll('input[name=nava]:checked')).map(function (i) { return i.value; }).filter(Boolean); }
  /** Comandanții de trimis: doar cei scriși diferit de ultimul de pe manevră (la prima alocare: toți). */
  function cdtDeTrimis(f, m, nave) {
    const cdt = citesteCdt(f), o = {};
    nave.forEach(function (id) {
      const v = String(cdt[id] || '').trim();
      if (!v) throw new Error('Completează comandantul de gardă pentru ' + numeExec(id, S.snap) + '.');
      if (v.toLowerCase() !== String(ultimCdt(m, id) || '').toLowerCase()) o[id] = v;
    });
    return o;
  }

  /* ---------- Motivul așteptării (după T4 / din cardul navei) ---------- */

  function blocMotivAsteptare(prefix, sel, text) {
    return '<div class="grid2" data-ast-bloc><label>După T4 nava așteaptă – motiv<select name="' + prefix + 'cod">' +
      optiuni(motiveAsteptare().map(function (x) { return { v: x.cod, t: x.text }; }), sel || '', '— nespecificat încă —') + '</select></label>' +
      '<label data-ast-text hidden>Descrie motivul *<input name="' + prefix + 'text" maxlength="200" value="' + esc(text || '') + '"></label></div>';
  }
  function legaMotivAsteptare(f, prefix) {
    const s = f.elements[prefix + 'cod'];
    const sync = function () { f.querySelector('[data-ast-text]').hidden = s.value !== codAltul(); };
    s.addEventListener('change', sync);
    sync();
    return function () {
      const cod = s.value, text = String(f.elements[prefix + 'text'].value || '').trim();
      if (cod === codAltul() && !text) throw new Error('Descrie motivul așteptării.');
      return cod ? { cod: cod, text: cod === codAltul() ? text : '' } : null;
    };
  }

  function modalMotivAsteptare(n) {
    const a = asteptareNava(n.id);
    const corp = '<div class="info"><b>' + esc(n.nume) + '</b>' + (a ? ' · liberă din ' + hhmm(a.start) + ' (de ' + durata(acum() - a.start) + ')' +
      (a.cod ? '<br>Motiv actual: ' + esc(motivAsteptareText(a)) : '') : ' · nu are un interval de așteptare deschis') + '</div>' +
      blocMotivAsteptare('a_', a ? a.cod : '', a ? a.text : '').replace('După T4 nava așteaptă – motiv', 'Motivul așteptării *') +
      (a ? '' : '<div class="grup" data-timpi>' + campTimp('a_t', 'Liberă de la', null, true) + '</div>');
    deschideModal('Așteptare – ' + n.nume, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Salvează', cls: 'primar', fn: async function () {
          const f = $('modalForm');
          const mot = citesteMotiv();
          if (!mot) throw new Error('Alege motivul așteptării.');
          const d = { navaId: n.id, cod: mot.cod, text: mot.text };
          if (!a) {
            const r = citesteTimp(f.elements.a_t, null);
            if (r && r.eroare) throw new Error(r.eroare);
            if (r) d.t = r.t;
          }
          await actiune('setMotivAsteptare', d, 'Motivul așteptării a fost salvat.');
          inchideModal();
        }
      }
    ]);
    const f = $('modalForm');
    const citesteMotiv = legaMotivAsteptare(f, 'a_');
    if (!a) legaTimpi(f.querySelector('[data-timpi]'));
  }

  /* ---------- „Manevre”: selecție rapidă în lista anticipată ---------- */

  function cheieBarjeFe(s) { return String(s || '').toUpperCase().split(/[,;/\s]+/).filter(Boolean); }
  /** Barjele care au deja o manevră deschisă: afișate ca „în listă”. */
  function barjeInLista() {
    const o = {};
    S.snap.manevre.filter(manevraDeschisa).forEach(function (m) { cheieBarjeFe(m.barje).forEach(function (b) { o[b] = m; }); });
    return o;
  }

  function modalManevre() {
    const corp = '<div class="grup" data-pick>' +
      '<p class="mut mic">Bifează manevrele posibile ale turei. Intră în listă ca <b>anticipate</b>; ora, canalul și solicitantul se completează când manevra e solicitată efectiv (✏️ sau „Solicitată”), de oricare dispecer.</p>' +
      '<details class="sit" open><summary>Din Situația dispecer <span class="mut" data-sit-stare>· se încarcă…</span></summary>' +
      '<div class="sit-bara"><input type="search" data-sit-cauta placeholder="Caută barjă, marfă, dană, poziție…" autocomplete="off">' +
      '<select data-sit-sect><option value="">Toate secțiunile</option></select>' +
      '<button type="button" class="btn mic" data-sit-refresh title="Recitește acum din SitManevre">↻</button></div>' +
      '<div class="sit-lista" data-sit-lista></div></details>' +
      '<div class="pick-alt" data-pick-alt></div>' +
      '<details class="sit"><summary>Manevră manuală</summary><div class="grid2">' +
      '<label>Tip<select data-man-tip>' + optTipuri('') + '</select></label>' +
      '<label>Barje / obiect<input data-man-barje maxlength="200" placeholder="ex. 11578 sau MP 406"></label></div>' +
      '<div class="grid2"><label>De unde<input data-man-poz maxlength="60" placeholder="ex. KE B22-c"></label>' +
      '<label>Dana destinație<input data-man-dana list="dlDaneP" maxlength="40" autocomplete="off"></label></div>' +
      '<button type="button" class="btn mic" data-man-add>＋ Adaugă la selecție</button>' + datalistDane('dlDaneP') + '</details>' +
      '<div class="pick-sel"><div class="rez-cap"><b>Selectate <span data-nsel>0</span></b><span class="mut mic">tipul se poate schimba aici</span></div><div data-sel></div></div>' +
      '</div>';
    const alese = new Map();
    deschideModal('Manevre – adaugă în listă', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Adaugă în listă', cls: 'primar', fn: async function () {
          if (!alese.size) throw new Error('Bifează cel puțin o manevră.');
          const lista = Array.from(alese.values()).map(function (x) {
            const o = Object.assign({}, x); delete o.eticheta; delete o.cheie; return o;
          });
          const j = await apiPost('adaugaManevre', { manevre: lista });
          toast(j.adaugate.length + ' ' + pl(j.adaugate.length, 'manevră adăugată', 'manevre adăugate') + ' în listă' +
            (j.omise.length ? ' · ' + j.omise.length + ' deja în listă: ' + j.omise.map(function (o) { return o.barje; }).join(', ') : '') + '.', j.omise.length ? '' : 'ok');
          inchideModal();
          await incarca(false);
        }
      }
    ]);
    $('modal').classList.add('mare');
    const f = $('modalForm'), zona = f.querySelector('[data-pick]');
    const q = function (s) { return zona.querySelector(s); };
    const tipValid = function (cod, rezerva) { return (S.cfg.tipuri || []).some(function (t) { return t.cod === cod; }) ? cod : rezerva; };
    const tipImplicit = (S.cfg.tipuri[0] || {}).cod;

    function randeazaSel() {
      q('[data-nsel]').textContent = alese.size;
      q('[data-sel]').innerHTML = alese.size ? Array.from(alese.values()).map(function (x) {
        return '<div class="sel-rand" data-k="' + esc(x.cheie) + '"><span>' + esc(x.eticheta) + '</span>' +
          '<select data-sel-tip>' + optTipuri(x.tip) + '</select>' +
          '<button type="button" class="sterge" data-sel-del title="Scoate din selecție">×</button></div>';
      }).join('') : '<div class="gol">Nimic selectat.</div>';
      zona.querySelectorAll('[data-pk]').forEach(function (cb) { cb.checked = alese.has(cb.dataset.pk); });
    }
    function lista() {
      const sit = S.sit;
      if (!sit) return;
      const txt = q('[data-sit-cauta]').value.trim().toUpperCase();
      const sect = q('[data-sit-sect]').value;
      const inLista = barjeInLista();
      const rez = [];
      sit.sectiuni.forEach(function (sc, si) {
        if (sect && sc.cod !== sect) return;
        sc.barje.forEach(function (b, bi) {
          const k = 'B' + si + ':' + bi;
          const text = [b.barja, b.cheie, b.info, b.pozitie, b.tipUnitate, b.capace, sc.nume].join(' ').toUpperCase();
          if (txt && text.indexOf(txt) < 0 && !alese.has(k)) return;
          rez.push({ k: k, s: sc, b: b, m: inLista[String(b.barja).toUpperCase()] });
        });
      });
      const MAX = 120;
      q('[data-sit-lista]').innerHTML = rez.length ? rez.slice(0, MAX).map(function (x) {
        const det = [x.b.tipUnitate, x.b.sort, x.b.cantitate, x.b.regim, x.b.pozitie ? '@ ' + x.b.pozitie : '', x.b.capace].filter(Boolean).join(' · ');
        return '<label class="sit-rand" title="' + esc(x.b.info) + '"><input type="checkbox" data-pk="' + x.k + '">' +
          '<span class="sit-b">' + esc(x.b.barja) + '</span><span class="sit-s">' + esc(x.s.nume) + '</span>' +
          '<span class="sit-d">' + esc(det || x.b.info) + (x.m ? ' <em class="in-lista">în listă: ' + esc(x.m.tipText) + '</em>' : '') + '</span></label>';
      }).join('') + (rez.length > MAX ? '<div class="gol">… încă ' + (rez.length - MAX) + ' rezultate — restrânge căutarea.</div>' : '')
        : '<div class="gol">Nicio barjă găsită.</div>';
      randeazaSel();
    }
    function alteManevre() {
      const sit = S.sit;
      const conv = sit.convoaie.slice().sort(function (a, b) { return (a.stare === 'DF' ? 0 : 1) - (b.stare === 'DF' ? 0 : 1); });
      q('[data-pick-alt]').innerHTML =
        (conv.length ? '<div class="rez-cap"><b>Formare convoi</b></div><div class="sit-lista mic-lista">' + conv.map(function (c) {
          const i = sit.convoaie.indexOf(c);
          return '<label class="sit-rand"><input type="checkbox" data-pk="C' + i + '"><span class="sit-b">Cv. ' + esc(c.nr) + '</span><span class="sit-s">' + esc(c.impingator) + '</span>' +
            '<span class="sit-d">' + esc((c.stare === 'F' ? 'format' : c.stare === 'DF' ? 'de format' : (c.stare || '?')) + ' · ' + c.barje.length + ' barje') + '</span></label>';
        }).join('') + '</div>' : '') +
        (sit.macarale.length ? '<div class="rez-cap"><b>Mutare macara plutitoare</b></div><div class="sit-lista mic-lista">' + sit.macarale.map(function (mp, i) {
          return '<label class="sit-rand"><input type="checkbox" data-pk="M' + i + '"><span class="sit-b">' + esc(mp.nume) + '</span><span class="sit-s">macara</span>' +
            '<span class="sit-d">' + esc(mp.pozitie ? 'la ' + mp.pozitie : '') + '</span></label>';
        }).join('') + '</div>' : '');
    }
    function itemDin(k) {
      const sit = S.sit;
      if (k[0] === 'B') {
        const p = k.substring(1).split(':');
        const sc = sit.sectiuni[Number(p[0])], b = sc.barje[Number(p[1])];
        const laFront = sc.cod === 'SUB_DESC' || sc.cod === 'SUB_INC';
        return {
          cheie: k, eticheta: b.barja + ' · ' + sc.nume + (b.pozitie ? ' @ ' + b.pozitie : ''),
          tip: tipValid(sc.tipSugerat, tipImplicit), barje: b.barja, marfa: b.sort, pozitieInitiala: b.pozitie,
          operator: laFront ? operatorPentruDana(b.pozitie) : '', sursaLista: sc.nume
        };
      }
      if (k[0] === 'C') {
        const c = sit.convoaie[Number(k.substring(1))];
        return {
          cheie: k, eticheta: 'Convoi ' + c.nr + ' · ' + c.impingator + ' · ' + c.barje.length + ' barje',
          tip: tipValid('FORM_CV', tipImplicit), convoiNr: c.nr, impingatorLinie: c.impingator,
          barje: c.barje.map(function (b) { return b.barja; }).join(', '),
          marfa: distincte(c.barje.map(function (b) { return b.sort; })).join(' / '),
          pozitieInitiala: distincte(c.barje.map(function (b) { return b.pozitie; })).join(', '), sursaLista: 'Convoaie formate'
        };
      }
      const mp = sit.macarale[Number(k.substring(1))];
      return { cheie: k, eticheta: 'Mutare ' + mp.nume + (mp.pozitie ? ' de la ' + mp.pozitie : ''), tip: tipValid('MUT_MP', tipImplicit), barje: mp.nume, pozitieInitiala: mp.pozitie, sursaLista: 'Macarale' };
    }
    zona.addEventListener('change', function (e) {
      const cb = e.target.closest('[data-pk]');
      if (cb) {
        if (cb.checked) alese.set(cb.dataset.pk, itemDin(cb.dataset.pk)); else alese.delete(cb.dataset.pk);
        randeazaSel();
        return;
      }
      const ts = e.target.closest('[data-sel-tip]');
      if (ts) { const x = alese.get(ts.closest('[data-k]').dataset.k); if (x) x.tip = ts.value; }
    });
    zona.addEventListener('click', function (e) {
      if (e.target.closest('[data-sel-del]')) { alese.delete(e.target.closest('[data-k]').dataset.k); randeazaSel(); return; }
      if (e.target.closest('[data-man-add]')) {
        const tip = q('[data-man-tip]').value, barje = q('[data-man-barje]').value.trim();
        const poz = q('[data-man-poz]').value.trim(), dana = q('[data-man-dana]').value.trim();
        if (!barje && !poz && !dana) { toast('Completează barjele sau pozițiile manevrei.', 'err'); return; }
        const k = 'X' + Date.now();
        const tt = (S.cfg.tipuri || []).find(function (t) { return t.cod === tip; });
        alese.set(k, { cheie: k, eticheta: (tt ? tt.denumire : tip) + ' · ' + [barje, poz && dana ? poz + ' → ' + dana : poz || dana].filter(Boolean).join(' · '), tip: tip, barje: barje, pozitieInitiala: poz, dana: dana, operator: operatorPentruDana(dana), sursaLista: 'manual' });
        q('[data-man-barje]').value = ''; q('[data-man-poz]').value = ''; q('[data-man-dana]').value = '';
        randeazaSel();
      }
    });
    q('[data-sit-cauta]').addEventListener('input', lista);
    q('[data-sit-sect]').addEventListener('change', lista);
    q('[data-sit-refresh]').addEventListener('click', function () { citeste(true); });
    async function citeste(fortat) {
      q('[data-sit-stare]').textContent = '· se încarcă…';
      try {
        await incarcaSituatie(fortat);
        if (!document.body.contains(zona) || !$('modal').open) return;
        const sit = S.sit;
        const total = sit.sectiuni.reduce(function (n, x) { return n + x.barje.length; }, 0);
        q('[data-sit-stare]').textContent = '· citit la ' + hhmm(sit.generat) + ' · ' + total + ' barje';
        q('[data-sit-sect]').innerHTML = '<option value="">Toate secțiunile</option>' + sit.sectiuni.map(function (x) {
          return '<option value="' + esc(x.cod) + '">' + esc(x.nume) + ' (' + x.barje.length + ')</option>';
        }).join('');
        alteManevre();
        lista();
        const dl = zona.querySelector('#dlDaneP');
        if (dl) dl.outerHTML = datalistDane('dlDaneP');
      } catch (err) {
        q('[data-sit-stare]').textContent = '· indisponibil';
        q('[data-sit-lista]').innerHTML = '<div class="gol">' + esc(err.message) + ' Folosește „Manevră manuală”.</div>';
      }
    }
    randeazaSel();
    citeste(false);
  }

  /* ---------- Afișare „de unde → unde” ---------- */

  function traseu(m) { return [m.pozitieInitiala, m.dana].filter(Boolean).join(' → '); }

  /* ---------- Comandanți de cart ---------- */

  /** Comandantul de cart acum: navă proprie (Stare_Nave) sau terț. */
  function cdtCurent(navaId) {
    if (String(navaId).indexOf('T:') === 0) { const x = tert(navaId.substring(2)); return x ? x.comandant : ''; }
    const n = S.snap.nave.find(function (y) { return y.id === navaId; });
    return n ? n.comandant : '';
  }
  function ultimCdt(m, navaId) {
    const l = (m.comandanti || []).filter(function (c) { return c.nava === navaId; });
    return l.length ? l[l.length - 1].nume : '';
  }
  function cheieCdt(navaId) {
    if (String(navaId).indexOf('T:') === 0) { const x = tert(navaId.substring(2)); return x ? 'TERT:' + x.firma : ''; }
    return navaId;
  }
  /** Lista de nume propusă: întâi cei ai navei respective, apoi restul; se poate scrie și alt nume. */
  function datalistCdt(id, navaId) {
    const cheie = cheieCdt(navaId);
    const toti = (S.cfg && S.cfg.comandanti) || [];
    const ai = toti.filter(function (c) { return c.navaId === cheie; }), altii = toti.filter(function (c) { return c.navaId !== cheie; });
    return '<datalist id="' + id + '">' + ai.concat(altii).map(function (c) { return '<option value="' + esc(c.nume) + '">'; }).join('') + '</datalist>';
  }
  function campCdt(navaId, eticheta, val, obligatoriu) {
    const dl = 'dlc_' + String(navaId).replace(/[^A-Za-z0-9]/g, '_');
    return '<label>' + esc(eticheta) + (obligatoriu ? ' *' : '') + '<input data-cdt-nava="' + esc(navaId) + '" list="' + dl + '" maxlength="60" value="' + esc(val || '') + '" placeholder="alege din listă sau scrie numele" autocomplete="off"></label>' + datalistCdt(dl, navaId);
  }
  /** {NavaID: nume} din câmpurile de comandant ale ferestrei. */
  function citesteCdt(zona) {
    const o = {};
    zona.querySelectorAll('[data-cdt-nava]').forEach(function (i) { o[i.dataset.cdtNava] = String(i.value || '').trim(); });
    return o;
  }
  /** Afișare: „Popescu I. → Ionescu V. (din 21:40)”, pe nave dacă sunt mai multe. */
  function textComandanti(m, sursa) {
    const pe = {}, ordine = [];
    (m.comandanti || []).forEach(function (c) { if (!pe[c.nava]) { pe[c.nava] = []; ordine.push(c.nava); } pe[c.nava].push(c); });
    return ordine.map(function (id) {
      const l = pe[id].map(function (c, i) { return c.nume + (i > 0 ? ' (din ' + hhmm(c.t) + ')' : ''); }).join(' → ');
      return (ordine.length > 1 ? numeExec(id, sursa) + ': ' : '') + l;
    }).join('; ');
  }

  function modalSchimbCart(navaId) {
    const proprie = String(navaId).indexOf('T:') !== 0;
    const nume = proprie ? (S.snap.nave.find(function (n) { return n.id === navaId; }) || {}).nume : numeExec(navaId, S.snap);
    const m = S.snap.manevre.find(function (x) { return x.nave.indexOf(navaId) >= 0 && ST_OCUPA.indexOf(x.status) >= 0; });
    const corp = '<div class="info"><b>' + esc(nume) + '</b> · la cart acum: <b>' + esc(cdtCurent(navaId) || '—') + '</b>' +
      (m ? '<br>Nava e în manevră (' + esc(m.tipText + ' ' + traseu(m)) + '): schimbul se înregistrează și pe manevră, cu ora lui.' : '') + '</div>' +
      campCdt(navaId, 'Comandantul care intră în cart', '', true) +
      blocOra('Ora schimbului de cart', m ? m.t0 : null, 'transmiterii manevrei (T0)') + LEGENDA;
    deschideModal('Schimb de cart – ' + nume, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Salvează', cls: 'primar', fn: async function () {
          const f = $('modalForm');
          const n = citesteCdt(f)[navaId];
          if (!n) throw new Error('Completează numele comandantului.');
          await actiune('setComandant', Object.assign({ navaId: navaId, nume: n }, citesteOra(f)), 'Comandant de cart: ' + n + '.');
          inchideModal();
        }
      }
    ]);
    legaOra($('modalForm'));
  }

  /** Împingătoarele de linie din port (din Situație, cu denumirea completă). */
  function listaLinie() {
    const a = (S.snap && S.snap.linie && S.snap.linie.lista) || [];
    const b = (S.sit && S.sit.linie) || [];
    return distincte(a.concat(b).map(function (x) { return x.nume; }));
  }
  function randeazaLinie() {
    const el = $('linie');
    const l = (S.snap.linie && S.snap.linie.lista) || [];
    el.hidden = !l.length;
    if (!l.length) return;
    el.innerHTML = '<span class="mut">Împingătoare de linie în port:</span> ' + l.map(function (x) {
      return '<span class="chip-linie" title="în SitManevre: ' + esc(x.cod) + '">' + esc(x.nume) + '</span>';
    }).join('') + (S.snap.linie.citit ? '<span class="mut mic"> · din Situație, citit la ' + hhmm(S.snap.linie.citit) + '</span>' : '');
  }

  /* ---------- Fereastra manevrei (✏️): A solicitare · B interogări · C execuție · D justificări ---------- */

  function randInterogare(x) {
    x = x || {};
    const hm = x.t ? hhmmLocal(x.t) : hhmmLocal(acum());
    return '<div class="int-rand"><input data-i="cine" maxlength="80" placeholder="cine s-a interesat" value="' + esc(x.cine || '') + '" list="dlSolicitanti">' +
      '<input type="time" data-i="t" value="' + hm + '" data-orig="' + (x.t || '') + '" data-orig-hm="' + (x.t ? hm : '') + '"' + (x.t ? '' : ' data-implicit-hm="' + hm + '"') + '>' +
      '<input data-i="ce" maxlength="300" placeholder="ce a întrebat" value="' + esc(x.ce || '') + '">' +
      '<button type="button" class="sterge" data-int-del title="Șterge interogarea">×</button></div>';
  }
  function datalistSolicitanti() {
    const v = {};
    S.snap.manevre.forEach(function (m) { if (m.solicitant) v[m.solicitant] = 1; (m.interogari || []).forEach(function (x) { v[x.cine] = 1; }); });
    listaOperatori().forEach(function (o) { v[o] = 1; });
    return '<datalist id="dlSolicitanti">' + Object.keys(v).sort().map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>';
  }
  function segmentCanal(sel) {
    return '<div class="segment">' + ((S.cfg && S.cfg.canale) || ['TELEFON', 'EMAIL', 'WHATSAPP']).map(function (c) {
      return '<label><input type="radio" name="Canal" value="' + c + '"' + (c === sel ? ' checked' : '') + '><span>' + esc(CANAL_ET[c] || c) + '</span></label>';
    }).join('') + '</div>';
  }

  /** Citește bornele din fereastră, în ordine; fiecare se raportează la cea anterioară completată. */
  function citesteBorne(f) {
    const o = {}, erori = {};
    let anc = null, ancEt = null;
    BORNE.forEach(function (b) {
      const el = f.elements[BORNA_CAMP[b]];
      if (!el) return;
      const r = citesteTimp(el, anc, ancEt);
      if (r && r.eroare) { erori[b] = r.eroare; o[b] = null; return; }
      o[b] = r ? r.t : null;
      if (o[b]) { anc = o[b]; ancEt = BORNA_ET[b].split(' · ')[0]; }
    });
    return { v: o, erori: erori };
  }
  function htmlDurate(v, m) {
    const t = acum();
    const rows = INTERVALE.map(function (x) {
      const a = v[x.de], b = v[x.la];
      if (x.la === 't4' && !v.t3 && v.t1 && b) return '';
      const val = a && b ? durata(b - a) : (a && !b && !Object.keys(v).some(function (k) { return BORNE.indexOf(k) > BORNE.indexOf(x.de) && v[k]; }) ? '▶ ' + durata(t - a) : '—');
      return '<tr><td>' + esc(x.et) + '</td><td class="num">' + val + '</td></tr>';
    }).join('');
    const fr = v.tSolicitare && v.t1 ? v.t1 - v.tSolicitare : null;
    const ex = v.t1 && v.t4 ? v.t4 - v.t1 : (v.t1 && !v.t4 ? t - v.t1 : null);
    const est = m.durataEst ? m.durataEst * 60000 : null;
    return '<table class="durate">' + rows +
      '<tr class="tot"><td>Așteptare la front (Sol.→T1)</td><td class="num">' + (fr !== null ? durata(fr) : '—') + '</td></tr>' +
      '<tr class="tot"><td>Execuție (T1→T4)' + (est ? ' · estimat ' + durata(est) : '') + '</td><td class="num' + (est && ex > est ? ' rosu' : '') + '">' +
        (ex !== null ? (v.t4 ? '' : '▶ ') + durata(ex) : '—') + '</td></tr></table>';
  }

  function htmlIstoric(m, sursa) {
    return '<details class="istoric"><summary>Jurnalul manevrei (' + (m.istoric || []).length + ' înregistrări)</summary><ol>' +
      (m.istoric || []).slice().reverse().map(function (e) {
        return '<li><span class="mut">' + esc(ziOraScurt(e.t)) + ' · ' + esc(numeUser(e.u, sursa)) + '</span> — ' + esc(e.a) + '</li>';
      }).join('') + '</ol></details>';
  }
  function htmlSubmanevre(m) {
    const l = m.submanevre || [];
    if (!l.length) return '';
    return '<div class="subs"><b>Submanevre</b><ul>' + l.map(function (s) {
      return '<li>' + esc(textSub(s)) + ' · ' + hhmm(s.start) + '–' + (s.stop ? hhmm(s.stop) + ' (' + durata(s.stop - s.start) + ')' : 'în curs') + (s.nota ? ' · ' + esc(s.nota) : '') + '</li>';
    }).join('') + '</ul></div>';
  }

  function modalManevra(m) {
    const blocat = RANG[m.status] >= RANG.IN_CURS;
    const t4nou = !m.t4;
    const corp = '<div class="grup" data-editor>' +
      '<div class="info"><span class="chip-st s-' + esc(m.status) + '">' + esc(MAN_ET[m.status]) + '</span> <b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m) || 'fără poziții') +
        (m.barje ? ' · ' + esc(m.barje) : '') + '<br><span class="mut mic">' + esc(m.id) + ' · adăugată de ' + esc(numeUser(m.creatDe, S.snap)) + ' la ' + esc(ziOraScurt(m.creatLa)) +
        (m.modificatDe ? ' · ultima modificare: ' + esc(numeUser(m.modificatDe, S.snap)) + ', ' + esc(ziOraScurt(m.modificatLa)) : '') + '</span></div>' +
      // Detalii
      '<details class="sectiune"' + (m.status === 'PLANIFICAT' || !m.dana ? ' open' : '') + '><summary>Detalii manevră</summary>' +
        '<div class="grid2"><label>Tip manevră<select name="TipManevra"' + (RANG[m.status] >= RANG.TRANSMIS ? ' disabled' : '') + '>' + optTipuri(m.tip) + '</select></label>' +
        '<label>Prioritate<select name="Prioritate">' + optPrioritati(m.prioritate) + '</select></label></div>' +
        '<label>Categorie front</label>' + segmentCategorii(m.categorie) +
        '<div class="grid2"><label>Barje / obiect<input name="Barje" value="' + esc(m.barje) + '" maxlength="200"></label>' +
        '<label>Marfă<input name="Marfa" value="' + esc(m.marfa) + '" maxlength="60" list="dlMarfa"></label></div>' +
        '<div class="grid2"><label>De unde (poziție inițială)<input name="Pozitie_Initiala" value="' + esc(m.pozitieInitiala) + '" maxlength="60"></label>' +
        '<label>Dana destinație <span class="mut mic">(obligatorie la T0)</span><input name="Dana" list="dlDane" value="' + esc(m.dana) + '" maxlength="40" autocomplete="off"></label></div>' +
        '<div class="grid2"><label>Operator' + htmlOperator('Operator', m.operator) + '</label>' +
        '<label>Nr. convoi<input name="ConvoiNr" value="' + esc(m.convoi) + '" maxlength="20"></label></div>' +
        '<label>Împingător de linie<input name="Impingator_Linie" list="dlLinieE" value="' + esc(m.impingatorLinie) + '" maxlength="60" autocomplete="off"></label>' +
      '</details>' +
      // A
      '<fieldset class="sectiune"><legend>A · Solicitare <span class="mut mic">(o manevră din listă devine activă când are ora, canalul și solicitantul)</span></legend>' +
        '<div class="grup" data-timpi-a>' + campTimp('T_Solicitare', 'Ora solicitării', m.tSolicitare, false) + '</div>' +
        '<label>Canal</label>' + segmentCanal(m.canal) +
        '<label>Cine a făcut solicitarea<input name="Solicitant" value="' + esc(m.solicitant) + '" maxlength="80" list="dlSolicitanti" placeholder="ex. Comvex – dl. Ionescu"></label>' +
      '</fieldset>' +
      // B
      '<fieldset class="sectiune"><legend>B · Jurnal interogări <span class="mut mic">(opțional: cine s-a interesat de manevră)</span></legend>' +
        '<div data-interogari>' + (m.interogari || []).map(randInterogare).join('') + '</div>' +
        '<button type="button" class="btn mic" data-int-add>＋ Adaugă interogare</button>' +
      '</fieldset>' +
      // C
      '<fieldset class="sectiune"><legend>C · Execuție</legend>' +
        '<label>Împingător alocat</label>' + optiuniNave(m, blocat) + '<div class="grup" data-cdt-zona></div>' +
        '<div class="grid-timpi" data-timpi-c>' + BORNE.slice(1).map(function (b) { return campTimp(BORNA_CAMP[b], BORNA_ET[b], m[b], false); }).join('') + '</div>' +
        '<div data-durate></div>' + htmlSubmanevre(m) +
        (t4nou ? blocMotivAsteptare('ast_', '', '') : '<p class="mut mic">Motivul așteptării de după T4 se modifică din cardul navei („Motiv așteptare”).</p>') +
      '</fieldset>' +
      // D
      '<fieldset class="sectiune"><legend>D · Justificări</legend>' +
        '<label>Justificarea comandantului<textarea name="Justificare_Cdt" maxlength="1000" placeholder="ex. barja blocată de alte două barje la larg; capace deschise">' + esc(m.justificareCdt) + '</textarea></label>' +
        '<label>Observațiile dispecerului<textarea name="Obs_Dispecer" maxlength="1000">' + esc(m.obsDispecer) + '</textarea></label>' +
        blocMotive('ATRIBUIRE') + blocMotive('DURATA') +
        (m.stareFlota ? '<div class="info mic"><b>Starea flotei la solicitare:</b><br>' + esc(m.stareFlota) + '</div>' : '') +
      '</fieldset>' +
      htmlIstoric(m, S.snap) +
      datalistDane('dlDane') + datalist('dlMarfa', 'marfa') + datalistSolicitanti() +
      '<datalist id="dlLinieE">' + listaLinie().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist></div>';

    let citesteMotive = null, citesteDurata = null, citesteAst = null;
    deschideModal('Manevra ' + m.tipText + (m.barje ? ' · ' + m.barje : ''), corp, [
      { text: 'Închide', cls: 'ghost' },
      { text: 'Salvează', cls: 'primar', fn: async function () { await salveaza(); } }
    ]);
    $('modal').classList.add('mare');
    const f = $('modalForm');
    const zona = f.querySelector('[data-editor]');
    legaOperator(f.elements.Operator);
    legaCdt(f, m);
    citesteMotive = legaMotive(zona.querySelector('[data-motive-bloc="ATRIBUIRE"]'), m.motive);
    citesteDurata = legaMotive(zona.querySelector('[data-motive-bloc="DURATA"]'), m.motiveDurata);
    if (t4nou) citesteAst = legaMotivAsteptare(f, 'ast_');
    f.elements.Dana.addEventListener('input', function () {
      const op = operatorPentruDana(f.elements.Dana.value);
      if (op && (!f.elements.Operator.value || f.elements.Operator.dataset.auto === '1')) seteazaOperator(f.elements.Operator, op);
    });

    function recalc() {
      const r = citesteBorne(f);
      BORNE.forEach(function (b) {
        const el = zona.querySelector('[data-zi="' + BORNA_CAMP[b] + '"]');
        if (!el) return;
        el.classList.toggle('eroare', !!r.erori[b]);
        el.textContent = r.erori[b] || (r.v[b] ? ziOraScurt(r.v[b]) : '');
      });
      zona.querySelector('[data-durate]').innerHTML = htmlDurate(r.v, m);
      const ab = zona.querySelector('[data-ast-bloc]');
      if (ab) ab.hidden = !r.v.t4;
    }
    legaTimpi(zona, recalc);
    recalc();

    const intZona = zona.querySelector('[data-interogari]');
    zona.querySelector('[data-int-add]').addEventListener('click', function () {
      intZona.insertAdjacentHTML('beforeend', randInterogare(null));
      intZona.lastElementChild.querySelector('[data-i="cine"]').focus();
    });
    intZona.addEventListener('click', function (e) { if (e.target.closest('[data-int-del]')) e.target.closest('.int-rand').remove(); });

    if (!S.sit) incarcaSituatie(false).then(function () {
      if (!document.body.contains(f) || !$('modal').open) return;
      reumpleOperator(f.elements.Operator);
      const dl = f.querySelector('#dlDane');
      if (dl) dl.outerHTML = datalistDane('dlDane');
    }).catch(function () { /* lista rămâne cea din tura curentă */ });

    async function salveaza() {
      const c = {};
      const val = function (n) { const el = f.elements[n]; return el ? String(el.value || '').trim() : ''; };
      const opv = val('Operator');
      const nou = {
        Prioritate: Number(val('Prioritate')), Categorie_Front: (f.querySelector('input[name=categorie]:checked') || {}).value || m.categorie,
        Barje: val('Barje'), Marfa: val('Marfa'), Pozitie_Initiala: val('Pozitie_Initiala'), Dana: val('Dana'),
        Operator: opv === '__ALT__' ? '' : opv, ConvoiNr: val('ConvoiNr'), Impingator_Linie: val('Impingator_Linie'),
        Solicitant: val('Solicitant'), Canal: (f.querySelector('input[name=Canal]:checked') || {}).value || '',
        Justificare_Cdt: val('Justificare_Cdt'), Obs_Dispecer: val('Obs_Dispecer')
      };
      if (!f.elements.TipManevra.disabled) nou.TipManevra = f.elements.TipManevra.value;
      const vechi = {
        Prioritate: m.prioritate, Categorie_Front: m.categorie, Barje: m.barje, Marfa: m.marfa, Pozitie_Initiala: m.pozitieInitiala, Dana: m.dana,
        Operator: m.operator, ConvoiNr: m.convoi, Impingator_Linie: m.impingatorLinie, Solicitant: m.solicitant, Canal: m.canal,
        Justificare_Cdt: m.justificareCdt, Obs_Dispecer: m.obsDispecer, TipManevra: m.tip
      };
      Object.keys(nou).forEach(function (k) { if (String(nou[k]) !== String(vechi[k] === undefined || vechi[k] === null ? '' : vechi[k])) c[k] = nou[k]; });

      const r = citesteBorne(f);
      const err = Object.keys(r.erori);
      if (err.length) throw new Error(BORNA_ET[err[0]] + ': ' + r.erori[err[0]]);
      BORNE.forEach(function (b) { if ((r.v[b] || null) !== (m[b] || null)) c[BORNA_CAMP[b]] = r.v[b] || ''; });
      // verificările de bază înainte de server (mesaje clare pe loc)
      BORNE.forEach(function (b) {
        const nec = BORNA_NECESARA[b];
        if (r.v[b] && nec && !r.v[nec]) throw new Error('Completează întâi ' + BORNA_ET[nec] + '.');
      });
      if (r.v.t3 && !r.v.t2) throw new Error('Completează întâi ' + BORNA_ET.t2 + '.');
      if (r.v.tSolicitare && !nou.Canal) throw new Error('Alege canalul solicitării.');
      if (r.v.tSolicitare && !nou.Solicitant) throw new Error('Completează cine a făcut solicitarea.');

      // interogări
      const ints = [];
      intZona.querySelectorAll('.int-rand').forEach(function (rd) {
        const cine = rd.querySelector('[data-i="cine"]').value.trim(), ce = rd.querySelector('[data-i="ce"]').value.trim();
        if (!cine && !ce) return;
        if (!cine) throw new Error('Interogare fără „cine s-a interesat”.');
        const t = citesteTimp(rd.querySelector('[data-i="t"]'), null);
        if (!t) throw new Error('Interogarea lui ' + cine + ' nu are oră.');
        if (t.eroare) throw new Error('Interogarea lui ' + cine + ': ' + t.eroare);
        ints.push({ cine: cine, t: t.t, ce: ce });
      });
      ints.sort(function (a, b) { return a.t - b.t; });
      const normI = function (l) { return JSON.stringify((l || []).map(function (x) { return [x.cine, x.t, x.ce || '']; })); };
      if (normI(ints) !== normI(m.interogari)) c.Interogari = ints;

      // nave și comandanți
      const nave = naveAlese(f);
      if (nave.join() !== m.nave.join()) c.nave = nave;
      const ocupa = r.v.t0 && !r.v.t4;
      if (nave.length && (ocupa || c.nave)) {
        const cdt = ocupa ? cdtDeTrimis(f, m, nave) : {};
        if (Object.keys(cdt).length) c.comandanti = cdt;
      }
      if (r.v.t0 && !nou.Dana) throw new Error('Completează dana de destinație înainte de T0.');

      const norm = function (l) { return JSON.stringify((l || []).map(function (x) { return [x.cod, x.min === undefined ? null : x.min, x.nota || '']; })); };
      const mo = citesteMotive(), md = citesteDurata();
      if (norm(mo) !== norm(m.motive)) c.Motive = mo;
      if (norm(md) !== norm(m.motiveDurata)) c.Motive_Durata = md;
      if (citesteAst && r.v.t4) { const a = citesteAst(); if (a) c.asteptare = a; }

      if (!Object.keys(c).length) { inchideModal(); return; }
      await actiune('salveazaManevra', { id: m.id, versiune: m.versiune, campuri: c }, 'Manevra a fost salvată.');
      inchideModal();
    }
  }

  /** Vizualizare (conducere / registru): aceleași informații, fără editare. */
  function modalDetalii(m, sursa) {
    sursa = sursa || S.snap;
    const v = {};
    BORNE.forEach(function (b) { v[b] = m[b]; });
    const corp = '<div class="info"><span class="chip-st s-' + esc(m.status) + '">' + esc(MAN_ET[m.status]) + '</span> <b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m) || '—') +
      (m.operator ? ' – ' + esc(m.operator) : '') + (m.barje ? '<br>' + esc(m.barje) : '') + (m.convoi ? ' · cv. ' + esc(m.convoi) : '') + '</div>' +
      '<div class="grid2 detalii"><div><b>Solicitare:</b> ' + (m.tSolicitare ? esc(ziOraScurt(m.tSolicitare) + ' · ' + (CANAL_ET[m.canal] || m.canal) + ' · ' + m.solicitant) : 'anticipată, nesolicitată') + '</div>' +
      '<div><b>Executant:</b> ' + esc(m.nave.map(function (id) { return numeExec(id, sursa); }).join(', ') || '—') +
        ((m.comandanti || []).length ? ' · Cdt. ' + esc(textComandanti(m, sursa)) : '') + '</div></div>' +
      '<table class="durate">' + BORNE.slice(1).map(function (b) { return '<tr><td>' + esc(BORNA_ET[b]) + '</td><td class="num">' + (m[b] ? esc(ziOraScurt(m[b])) : '—') + '</td></tr>'; }).join('') + '</table>' +
      htmlDurate(v, m) + htmlSubmanevre(m) +
      ((m.interogari || []).length ? '<div class="subs"><b>Interogări</b><ul>' + m.interogari.map(function (x) { return '<li>' + hhmm(x.t) + ' · ' + esc(x.cine) + (x.ce ? ' – ' + esc(x.ce) : '') + '</li>'; }).join('') + '</ul></div>' : '') +
      (m.justificareCdt ? '<p><b>Justificarea comandantului:</b> ' + esc(m.justificareCdt) + '</p>' : '') +
      (m.obsDispecer ? '<p><b>Observațiile dispecerului:</b> ' + esc(m.obsDispecer) + '</p>' : '') +
      (m.motivText ? '<p><b>Motive atribuire:</b> ' + esc(m.motivText) + '</p>' : '') +
      (m.motivDurataText ? '<p><b>Motive durată:</b> ' + esc(m.motivDurataText) + '</p>' : '') +
      htmlIstoric(m, sursa);
    deschideModal('Manevra ' + m.tipText + (m.barje ? ' · ' + m.barje : ''), corp, [{ text: 'Închide', cls: 'ghost' }]);
    $('modal').classList.add('mare');
  }

  /* ---------- Pasul următor, rapid (din listă sau din cardul navei) ---------- */

  function modalPas(m, b) {
    const anc = b === 't4' ? (m.t3 || m.t2 || m.t1) : m[BORNA_NECESARA[b]];
    const sub = subDeschisa(m);
    const t0Fara = b === 't0';
    const corp = '<div class="grup" data-pas>' +
      '<div class="info"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m) || '—') + (m.operator ? ' – ' + esc(m.operator) : '') + (m.barje ? '<br>' + esc(m.barje) : '') +
        (m.tSolicitare ? '<br>Solicitată la ' + hhmm(m.tSolicitare) + ' (' + esc(CANAL_ET[m.canal] || m.canal) + ', ' + esc(m.solicitant) + ')' : '') +
        (m.nave.length ? '<br>' + esc(m.nave.map(numeNava).join(', ')) : '') +
        (anc ? '<br>' + esc(BORNA_ET[b === 't4' ? (m.t3 ? 't3' : m.t2 ? 't2' : 't1') : BORNA_NECESARA[b]].split(' · ')[0]) + ' la ' + hhmm(anc) + ' · acum ' + durata(acum() - anc) : '') + '</div>' +
      (sub && (b === 't4') ? '<p class="eroare">Submanevra „' + esc(textSub(sub)) + '” e încă deschisă: închide-o întâi („⏹ Reia manevra”).</p>' : '') +
      (b === 'tSolicitare' ? '<label>Canal *</label>' + segmentCanal('TELEFON') +
        '<label>Cine a făcut solicitarea *<input name="Solicitant" maxlength="80" list="dlSolicitanti" value="' + esc(m.operator || '') + '" autocomplete="off"></label>' + datalistSolicitanti() : '') +
      (t0Fara && !m.dana ? '<div class="grid2"><label>Dana destinație *<input name="Dana" list="dlDane" maxlength="40" autocomplete="off"></label><label>Operator' + htmlOperator('Operator', m.operator) + '</label></div>' + datalistDane('dlDane') : '') +
      (t0Fara ? '<label>Împingător *</label>' + optiuniNave(m, false) + '<div class="grup" data-cdt-zona></div>' : '') +
      '<div class="grup" data-timpi>' + campTimp('ora', BORNA_ET[b], null, true) + '</div>' +
      (b === 't4' ? blocMotivAsteptare('ast_', '', '') +
        '<label>Justificarea comandantului (opțional)<textarea name="Justificare_Cdt" maxlength="1000">' + esc(m.justificareCdt) + '</textarea></label>' : '') +
      '</div>';
    deschideModal(PAS_BUTON[b], corp, [
      { text: 'Renunță', cls: 'ghost' },
      { text: 'Detalii ✏️', cls: 'ghost', fn: async function () { inchideModal(); modalManevra(m); } },
      {
        text: PAS_BUTON[b], cls: b === 't0' ? 'verde' : b === 't4' ? 'mov' : 'primar', fn: async function () {
          const f = $('modalForm');
          const r = citesteTimp(f.elements.ora, anc, anc ? 'bornei anterioare' : null);
          if (!r) throw new Error('Completează ora.');
          if (r.eroare) throw new Error(r.eroare);
          const c = {};
          c[BORNA_CAMP[b]] = r.t;
          if (b === 'tSolicitare') {
            c.Canal = (f.querySelector('input[name=Canal]:checked') || {}).value || '';
            c.Solicitant = String(f.elements.Solicitant.value || '').trim();
            if (!c.Canal) throw new Error('Alege canalul.');
            if (!c.Solicitant) throw new Error('Completează cine a făcut solicitarea.');
          }
          if (b === 't0') {
            if (f.elements.Dana) {
              c.Dana = String(f.elements.Dana.value || '').trim();
              if (!c.Dana) throw new Error('Completează dana de destinație.');
              const op = String(f.elements.Operator.value || '');
              if (op && op !== '__ALT__') c.Operator = op;
            }
            const nave = naveAlese(f);
            if (nave.length !== nrNaveTip(m.tip)) throw new Error('Alege ' + (nrNaveTip(m.tip) === 1 ? 'împingătorul' : nrNaveTip(m.tip) + ' împingătoare') + '.');
            c.nave = nave;
            const cdt = cdtDeTrimis(f, m, nave);
            if (Object.keys(cdt).length) c.comandanti = cdt;
          }
          if (b === 't4') {
            const a = citesteAst();
            if (a) c.asteptare = a;
            const j = String(f.elements.Justificare_Cdt.value || '').trim();
            if (j !== (m.justificareCdt || '')) c.Justificare_Cdt = j;
          }
          await actiune('salveazaManevra', { id: m.id, versiune: m.versiune, campuri: c }, PAS_BUTON[b] + ' – salvat.');
          inchideModal();
        }
      }
    ]);
    const f = $('modalForm'), zona = f.querySelector('[data-pas]');
    const info = function () {
      const r = citesteTimp(f.elements.ora, anc, 'bornei anterioare');
      const el = zona.querySelector('[data-zi="ora"]');
      el.classList.toggle('eroare', !!(r && r.eroare));
      el.textContent = r ? (r.eroare || ziOraScurt(r.t)) : '';
    };
    legaTimpi(zona.querySelector('[data-timpi]'), info);
    info();
    let citesteAst = null;
    if (b === 't4') citesteAst = legaMotivAsteptare(f, 'ast_');
    if (t0Fara) {
      legaCdt(f, m);
      if (f.elements.Operator) {
        legaOperator(f.elements.Operator);
        f.elements.Dana.addEventListener('input', function () {
          const op = operatorPentruDana(f.elements.Dana.value);
          if (op) seteazaOperator(f.elements.Operator, op);
        });
        if (!S.sit) incarcaSituatie(false).then(function () {
          if (!document.body.contains(f) || !$('modal').open) return;
          reumpleOperator(f.elements.Operator);
          const dl = f.querySelector('#dlDane');
          if (dl) dl.outerHTML = datalistDane('dlDane');
        }).catch(function () { /* fără nomenclator */ });
      }
    }
  }

  /* ---------- Submanevră: barja e blocată ---------- */

  function modalSub(m) {
    const s = subDeschisa(m);
    if (s) {
      const corp = '<div class="info"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m)) + '<br>Submanevră deschisă: <b>' + esc(textSub(s)) + '</b> din ' + hhmm(s.start) +
        ' (' + durata(acum() - s.start) + ')' + (s.nota ? '<br>' + esc(s.nota) : '') + '</div>' +
        '<div class="grup" data-timpi>' + campTimp('ora', 'Ora încheierii submanevrei', null, true) + '</div>' +
        '<p class="mut mic">Manevra principală se reia; timpul a curs în continuare pe ea, iar submanevra îl justifică.</p>';
      deschideModal('Încheie submanevra', corp, [
        { text: 'Renunță', cls: 'ghost' },
        {
          text: '⏹ Încheie și reia manevra', cls: 'primar', fn: async function () {
            const r = citesteTimp($('modalForm').elements.ora, s.start, 'începutului submanevrei');
            if (r && r.eroare) throw new Error(r.eroare);
            await actiune('subStop', { id: m.id, versiune: m.versiune, t: r ? r.t : null }, 'Submanevra s-a încheiat; manevra principală continuă.');
            inchideModal();
          }
        }
      ]);
    } else {
      const tipuri = (S.cfg && S.cfg.tipuriSub) || {};
      const corp = '<div class="info"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m)) + ' · ' + esc(m.nave.map(numeNava).join(', ')) + '</div>' +
        '<p class="mut mic">Barja e blocată: nava face o operațiune intermediară, după care se reia manevra principală. Timpii continuă să curgă pe manevra principală.</p>' +
        '<div class="grid2"><label>Ce face nava<select name="tip">' + optiuni(Object.keys(tipuri).map(function (k) { return { v: k, t: tipuri[k] }; }), 'MUTARE_BARJA') + '</select></label>' +
        '<label>Barja / locul<input name="barja" maxlength="60" placeholder="ex. 30091 de la larg"></label></div>' +
        '<label>Detaliu<input name="nota" maxlength="300" placeholder="ex. barja noastră era la cheu, cu două barje dublate la larg"></label>' +
        '<div class="grup" data-timpi>' + campTimp('ora', 'Ora începerii submanevrei', null, true) + '</div>';
      deschideModal('Submanevră', corp, [
        { text: 'Renunță', cls: 'ghost' },
        {
          text: '⤷ Pornește submanevra', cls: 'galben', fn: async function (fd) {
            const r = citesteTimp($('modalForm').elements.ora, m.t1, 'plecării (T1)');
            if (r && r.eroare) throw new Error(r.eroare);
            await actiune('subStart', { id: m.id, versiune: m.versiune, tip: fd.get('tip'), barja: fd.get('barja'), nota: fd.get('nota'), t: r ? r.t : null }, 'Submanevra a pornit.');
            inchideModal();
          }
        }
      ]);
    }
    legaTimpi($('modalForm').querySelector('[data-timpi]'));
  }

  /* ---------- Anulare / scoatere din listă ---------- */

  function modalAnulare(m) {
    const plan = m.status === 'PLANIFICAT';
    const corp = '<div class="info"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m) || '—') + (m.barje ? ' · ' + esc(m.barje) : '') +
      (m.nave.length && !plan ? '<br>Navele alocate (' + esc(m.nave.map(numeNava).join(', ')) + ') redevin libere.' : '') + '</div>' +
      (plan
        ? '<label>Motiv <span class="mut mic">(opțional)</span><input name="motiv" maxlength="200" placeholder="ex. anticipată greșit / s-a făcut altă manevră"></label>'
        : '<label>Motivul anulării *<input name="motiv" maxlength="200" required placeholder="ex. operatorul a renunțat"></label>' + LEGENDA);
    deschideModal(plan ? 'Scoate din listă' : 'Anulare manevră', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: plan ? 'Scoate din listă' : 'Anulează manevra', cls: 'rosu', fn: async function (fd) {
          const motiv = String(fd.get('motiv') || '').trim();
          if (!motiv && !plan) throw new Error('Motivul anulării este obligatoriu.');
          await actiune('anuleazaManevra', { id: m.id, motiv: motiv, versiune: m.versiune }, plan ? 'Scoasă din listă.' : 'Manevră anulată.');
          inchideModal();
        }
      }
    ]);
  }

  /* ================= Împingătoare terțe ================= */

  const TERT_ET = {
    SOLICITAT: 'Așteaptă răspuns', ACCEPTAT: 'Confirmat', ACTIV: 'Lucrează', FINALIZAT: 'Eliberat',
    REFUZAT: 'Refuzat', FARA_RASPUNS: 'Fără răspuns', ANULAT: 'Anulat'
  };
  function tert(id) { return (S.snap.terti || []).find(function (x) { return x.id === id; }); }
  function numeTert(x) { return x.firma + (x.nava ? ' – ' + x.nava : ''); }
  function manevraActivaTert(x) {
    const cheie = 'T:' + x.id;
    return S.snap.manevre.find(function (m) { return m.nave.indexOf(cheie) >= 0 && ST_OCUPA.indexOf(m.status) >= 0; });
  }
  function firme(tip) {
    return ((S.cfg && S.cfg.mesaje && S.cfg.mesaje.firme) || []).filter(function (f) { return !tip || f.tip === tip; });
  }

  /** Liniile pentru banda „DE CE?”: încercările din tură. */
  function liniiTerti() {
    return (S.snap.terti || []).map(function (x) {
      const n = numeTert(x);
      if (x.status === 'REFUZAT') return 'Solicitat ' + n + ' la ' + hhmm(x.tVerbal) + ' – refuzat la ' + hhmm(x.tRaspuns) + (x.motivRefuz ? ': ' + x.motivRefuz : '');
      if (x.status === 'FARA_RASPUNS') return 'Solicitat ' + n + ' la ' + hhmm(x.tVerbal) + ' – fără răspuns' + (x.motivRefuz ? ' (' + x.motivRefuz + ')' : '');
      if (x.status === 'SOLICITAT') return 'Solicitat ' + n + ' la ' + hhmm(x.tVerbal) + ' – așteaptă răspuns de ' + durata(acum() - x.tVerbal);
      if (x.status === 'ACCEPTAT') return 'Terț ' + n + ' confirmat la ' + hhmm(x.tRaspuns) + ', încă nesosit';
      if (x.status === 'ACTIV') return 'Terț ' + n + ' lucrează din ' + hhmm(x.tStart);
      return null;
    }).filter(Boolean);
  }

  function cardTert(x) {
    const disp = S.mod === 'DISP';
    const m = manevraActivaTert(x);
    const st = x.status === 'ACTIV' ? (m ? (m.status === 'TRANSMIS' ? 'ALOCAT' : 'IN_MANEVRA') : 'DISPONIBIL') : 'NEOPERATIV';
    const t0 = m ? m[ultimaBorna(m)] : (x.tStart || x.tRaspuns);
    let act = '';
    if (disp) {
      if (x.status === 'ACCEPTAT' && !m) act = '<button class="btn mic primar" data-act="tertPas" data-pas="START" data-tert="' + esc(x.id) + '">A început (start)</button>';
      if (x.status === 'ACTIV' && !m) act = '<button class="btn mic mov" data-act="tertPas" data-pas="FINAL" data-tert="' + esc(x.id) + '">Eliberat</button>';
      if (m) act = butonPas(m) + butonSub(m) + '<button class="btn mic ghost" data-act="edit" data-id="' + esc(m.id) + '" title="Detaliile manevrei">✏️</button>';
    }
    return '<article class="nava tert st-' + st + '" data-nava-card="T:' + esc(x.id) + '" data-status="' + st + '">' +
      '<div class="cap"><div><div class="nume">' + esc(x.nava || x.firma) + '</div><div class="prop">TERȚ · ' + esc(x.firma) + '</div></div>' +
      '<span class="badge st-' + st + '">' + esc(m ? MAN_ET[m.status] : TERT_ET[x.status]) + '</span></div>' +
      '<div class="cdt">Cdt. <b>' + esc(x.comandant || '—') + '</b>' + (disp ? ' <button type="button" class="btn-link" data-act="cart" data-nava="T:' + esc(x.id) + '">schimb cart</button>' : '') + '</div>' +
      (m ? '<div class="ce"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m)) + '</div>' : '<div class="ce mut">' + esc(x.motivSolicitare) + '</div>') +
      (t0 ? '<div class="cron"><span class="t" data-t0="' + t0 + '"></span><span class="est">' + (m ? esc(MAN_ET[m.status]) + ' din ' + hhmm(t0) : x.status === 'ACCEPTAT' ? 'confirmat la ' + hhmm(x.tRaspuns) : 'lucrează din ' + hhmm(x.tStart)) + '</span></div>' : '') +
      (act ? '<div class="actiuni">' + act + '</div>' : '') + '</article>';
  }

  function modalTertNou(preset) {
    preset = preset || {};
    const fi = firme('IMPINGATOR');
    const coada = S.snap.manevre.filter(function (m) { return m.status === 'SOLICITAT' || m.status === 'PLANIFICAT'; }).sort(ordineLista);
    const a = analiza();
    const corp = '<div class="grup" data-tert-nou>' +
      '<div class="grid2"><label>Firma *<select name="firma">' + optiuni(fi.map(function (f) { return { v: f.firma, t: f.firma }; }), preset.firma || '', '— alege —') + '</select></label>' +
      '<label>Navă (dacă se știe)<input name="nava" maxlength="60"></label></div>' +
      '<label>Pentru manevra<select name="manevraId">' + optiuni(coada.map(function (m) { return { v: m.id, t: m.tipText + ' · ' + traseu(m) + (m.operator ? ' – ' + m.operator : '') }; }), preset.manevraId || '', '— fără legătură directă —') + '</select></label>' +
      '<label>De ce e nevoie de terț *<input name="motivSolicitare" maxlength="300" value="' + esc(preset.motiv || a.principal) + '"></label>' +
      blocOra('Ora cererii (verbal / telefon)') +
      '<label>Observații interne (ex. cost estimat)<input name="obs" maxlength="500"></label>' +
      '<div class="grid2"><label>Data și ora solicitată firmei<input type="datetime-local" name="c_data" value="' + msInDtLocal(acum()) + '"></label>' +
      '<label>Detalii pentru firmă (opțional)<input name="c_detalii" maxlength="300"></label></div>' +
      panouComanda() +
      '<label class="bifa-simpla"><input type="checkbox" name="scris"' + (preset.scris ? ' checked' : '') + '> Comanda scrisă a fost trimisă acum <span class="mut mic">(se bifează singur la copiere)</span></label>' + LEGENDA + '</div>';
    deschideModal('Solicitare împingător terț', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Înregistrează', cls: 'primar', fn: async function (fd) {
          const f = $('modalForm');
          if (!fd.get('firma')) throw new Error('Alege firma.');
          const motiv = String(fd.get('motivSolicitare') || '').trim();
          if (!motiv) throw new Error('Completează de ce e nevoie de terț.');
          const ora = citesteOra(f);
          const d = { firma: fd.get('firma'), nava: fd.get('nava'), manevraId: fd.get('manevraId'), motivSolicitare: motiv, scris: !!fd.get('scris'), obs: fd.get('obs') };
          if (ora.t) { d.tVerbal = ora.t; if (ora.motivCorectie) d.motivCorectie = ora.motivCorectie; }
          await actiune('tertNou', d, 'Solicitare către ' + d.firma + ' înregistrată' + (d.scris ? ', cu comanda scrisă.' : '.'));
          inchideModal();
        }
      }
    ]);
    $('modal').classList.add('mare');
    const f = $('modalForm'), zona = f.querySelector('[data-tert-nou]');
    legaOra(f);
    const actualizeaza = legaComanda(zona.querySelector('[data-comanda]'), function () {
      return textComandaTert(f.elements.firma.value || '…', f.elements.manevraId.value ? manevra(f.elements.manevraId.value) : null,
        dtLocalInMs(f.elements.c_data.value), f.elements.c_detalii.value);
    }, function () { f.elements.scris.checked = true; });
    zona.addEventListener('input', function (e) { if (!e.target.closest('[data-out]')) actualizeaza(); });
    zona.addEventListener('change', function (e) { if (!e.target.closest('[data-out]')) actualizeaza(); });
  }

  function modalTertPas(x, pas) {
    const def = {
      SCRIS: { titlu: 'Comandă scrisă trimisă', ora: 'Ora trimiterii', buton: 'Salvează', cls: 'primar' },
      ACCEPTAT: { titlu: 'Terț – a acceptat', ora: 'Ora confirmării', buton: 'Acceptat', cls: 'verde', nava: true },
      REFUZAT: { titlu: 'Terț – a refuzat', ora: 'Ora refuzului', buton: 'Refuzat', cls: 'rosu', motiv: 'Motivul refuzului *' },
      FARA_RASPUNS: { titlu: 'Terț – fără răspuns', ora: 'Ora la care am renunțat să așteptăm', buton: 'Fără răspuns', cls: '', motiv: 'Detaliu (opțional)' },
      START: { titlu: 'Terț – a început lucrul', ora: 'Ora începerii', buton: 'Start', cls: 'primar' },
      FINAL: { titlu: 'Terț – eliberat', ora: 'Ora eliberării', buton: 'Eliberat', cls: 'mov' },
      ANULAT: { titlu: 'Anulez solicitarea', ora: 'Ora', buton: 'Anulează', cls: 'rosu', motiv: 'De ce renunțăm *' }
    }[pas];
    const ancoraTert = pas === 'START' ? x.tRaspuns : pas === 'FINAL' ? x.tStart : x.tVerbal;
    const etAncoraTert = pas === 'START' ? 'confirmării' : pas === 'FINAL' ? 'începerii' : 'cererii';
    const corp = '<div class="info"><b>' + esc(numeTert(x)) + '</b> · cerut la ' + hhmm(x.tVerbal) + '<br>' + esc(x.motivSolicitare) + '</div>' +
      (def.nava ? '<label>Nava trimisă<input name="nava" maxlength="60" value="' + esc(x.nava) + '"></label>' : '') +
      (def.motiv ? '<label>' + esc(def.motiv) + '<input name="motiv" maxlength="300"></label>' : '') +
      blocOra(def.ora, ancoraTert, etAncoraTert) + (def.motiv && def.motiv.indexOf('*') >= 0 ? LEGENDA : '');
    deschideModal(def.titlu, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: def.buton, cls: def.cls, fn: async function (fd) {
          const d = Object.assign({ id: x.id, pas: pas, versiune: x.versiune }, citesteOra($('modalForm')));
          if (def.motiv) {
            d.motiv = String(fd.get('motiv') || '').trim();
            if (def.motiv.indexOf('*') >= 0 && !d.motiv) throw new Error('Completează: ' + def.motiv.replace(' *', '') + '.');
          }
          if (def.nava) d.nava = fd.get('nava');
          await actiune('tertPas', d, 'Salvat.');
          inchideModal();
        }
      }
    ]);
    legaOra($('modalForm'));
  }

  function modalTertEdit(x) {
    const corp = '<div class="info"><b>' + esc(x.firma) + '</b> · ' + esc(TERT_ET[x.status]) + '</div>' +
      '<label>Navă<input name="Nava" maxlength="60" value="' + esc(x.nava) + '"></label>' +
      '<label>De ce e nevoie de terț *<input name="Motiv_Solicitare" maxlength="300" value="' + esc(x.motivSolicitare) + '"></label>' +
      '<label>Observații (ex. cost)<textarea name="Obs" maxlength="500">' + esc(x.obs) + '</textarea></label>' + LEGENDA;
    deschideModal('Editare solicitare terț', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Salvează', cls: 'primar', fn: async function (fd) {
          const c = {};
          if (String(fd.get('Nava') || '') !== x.nava) c.Nava = fd.get('Nava');
          if (String(fd.get('Obs') || '') !== x.obs) c.Obs = fd.get('Obs');
          if (String(fd.get('Motiv_Solicitare') || '') !== x.motivSolicitare) c.Motiv_Solicitare = fd.get('Motiv_Solicitare');
          if (!Object.keys(c).length) { inchideModal(); return; }
          await actiune('tertEditeaza', { id: x.id, versiune: x.versiune, campuri: c }, 'Salvat.');
          inchideModal();
        }
      }
    ]);
  }

  /* ================= Generator de mesaje (email / WhatsApp, prin copiere) ================= */

  function dataOraText(t) {
    const d = new Date(t);
    return fmtData.format(d) + ', ora ' + hhmm(t);
  }
  function semnatura() { return (S.user ? S.user.nume : '') + '\nDispecerat – CNFR Navrom S.A., Sucursala Constanța'; }

  /**
   * Completează un șablon. Un rând care conține doar câmpuri goale dispare (ex. „- Barje: ” fără barje),
   * iar golurile multiple se comprimă.
   */
  function completeaza(tpl, v) {
    const linii = String(tpl || '').split('\n').map(function (linie) {
      const campuri = linie.match(/\{[a-z_]+\}/g);
      if (campuri && campuri.every(function (c) { return !String(v[c.slice(1, -1)] || '').trim(); })) return null;
      return linie.replace(/\{([a-z_]+)\}/g, function (_, k) { return v[k] === undefined || v[k] === null ? '' : String(v[k]); });
    }).filter(function (l) { return l !== null; });
    return linii.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function sablon(cod) { return (S.cfg && S.cfg.mesaje && S.cfg.mesaje.sabloane[cod]) || { subiect: '', corp: '' }; }

  async function copiaza(text, eticheta) {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      toast((eticheta || 'Text') + ' copiat.', 'ok');
    } catch (e) { toast('Copierea a eșuat — selectează textul manual.', 'err'); }
  }

  /** Situația la momentul generării — pentru conducere. */
  function textSituatie(wa) {
    const sn = S.snap, a = analiza(), t = acum();
    const B = function (x) { return wa ? '*' + x + '*' : x.toUpperCase(); };
    const L = [];
    L.push(B('Situația manevrelor – Port Constanța'));
    L.push(dataOraText(t) + ' · Tura ' + (sn.tura.cod === 'Z' ? 'ZI' : 'NOAPTE') + ' ' + hhmm(sn.tura.start) + '–' + hhmm(sn.tura.end));
    L.push('');
    L.push(a.principal);
    L.push('');
    L.push(B('Flota de manevră'));
    sn.nave.filter(function (n) { return n.activTura; }).forEach(function (n) {
      const m = n.manevraId ? manevra(n.manevraId) : null;
      const ast = !m && n.status === 'DISPONIBIL' ? asteptareNava(n.id) : null;
      let s = '- ' + n.nume + (n.comandant ? ' (Cdt. ' + n.comandant + ')' : '') + ': ';
      if (m) {
        s += m.tipText + ' ' + traseu(m) + ' – ' + MAN_ET[m.status].toLowerCase() + ' din ' + hhmm(m[ultimaBorna(m)]);
        const sub = subDeschisa(m);
        if (sub) s += ', submanevră: ' + textSub(sub);
        if (n.tStart && n.durataEst && n.status !== 'ALOCAT') {
          const sf = n.tStart + n.durataEst * 60000;
          s += sf > t ? ' (liber estimat ' + hhmm(sf) + ')' : ' (depășit cu ' + durata(t - sf) + ')';
        }
      } else if (ast) {
        s += 'liberă din ' + hhmm(ast.start) + (n.locatie ? ' la ' + n.locatie : '') + ', în așteptare: ' + (ast.cod ? motivAsteptareText(ast) : 'motiv nedeclarat');
      } else {
        s += (ST_ET[n.status] || n.status) + (n.nota ? ' – ' + n.nota : '');
      }
      L.push(s);
    });
    (sn.terti || []).filter(function (x) { return x.status === 'ACTIV' || x.status === 'ACCEPTAT'; }).forEach(function (x) {
      const m = manevraActivaTert(x);
      L.push('- TERȚ ' + numeTert(x) + ': ' + TERT_ET[x.status] + (m ? ' – ' + m.tipText + ' ' + traseu(m) : ''));
    });
    const lin = listaLinie();
    if (lin.length) { L.push(''); L.push(B('Împingătoare de linie în port')); L.push('- ' + lin.join(', ')); }
    L.push('');
    L.push(B('Solicitări fără navă transmisă (' + a.coada.length + ')'));
    if (!a.coada.length) L.push('- nicio solicitare în așteptare');
    a.coada.forEach(function (m) {
      L.push('- ' + m.tipText + ' ' + traseu(m) + (m.barje ? ' (' + m.barje + ')' : '') + ' · solicitat ' + hhmm(m.tSolicitare) + ' de ' + m.solicitant +
        ' · așteaptă de ' + durata(t - m.tSolicitare) + (m.interogari.length ? ' · ' + m.interogari.length + ' ' + pl(m.interogari.length, 'revenire', 'reveniri') : '') +
        (m.motivText ? ' · motive: ' + m.motivText : ''));
    });
    if (a.planificate.length) {
      L.push('');
      L.push(B('Manevre anticipate în listă (' + a.planificate.length + ')'));
      a.planificate.slice().sort(ordineLista).forEach(function (m) { L.push('- ' + m.tipText + (m.barje ? ' ' + m.barje : '') + (traseu(m) ? ' · ' + traseu(m) : '')); });
    }
    const k = sn.kpi;
    const fin = sn.manevre.filter(function (m) { return m.status === 'FINALIZAT'; });
    L.push('');
    L.push(B('Tura până acum'));
    L.push('- Manevre finalizate: ' + fin.length + ' · în execuție: ' + sn.manevre.filter(function (m) { return ST_OCUPA.indexOf(m.status) >= 0; }).length);
    if (k.asteptareMedieMin !== null) L.push('- Așteptare medie la front (solicitare → T1): ' + durata(k.asteptareMedieMin * 60000));
    const ex = fin.map(executie).filter(function (x) { return x !== null; });
    if (ex.length) L.push('- Execuție medie (T1 → T4): ' + durata(ex.reduce(function (s, x) { return s + x; }, 0) / ex.length));
    const pe = {};
    (sn.asteptari || []).forEach(function (x) {
      const kk = x.cod ? (x.motivText || x.cod) : 'motiv nedeclarat';
      pe[kk] = (pe[kk] || 0) + durataInPerioada(x, sn.tura.start, sn.tura.end);
    });
    if (Object.keys(pe).length) {
      L.push('');
      L.push(B('Așteptarea navelor în tură'));
      Object.keys(pe).sort(function (x, y) { return pe[y] - pe[x]; }).forEach(function (kk) { L.push('- ' + kk + ': ' + durata(pe[kk])); });
    }
    [['motive', 'Motive întârziere atribuire'], ['motiveDurata', 'Motive durată manevre']].forEach(function (p) {
      const agreg = {};
      sn.manevre.forEach(function (m) {
        (m[p[0]] || []).forEach(function (x) {
          const e = agreg[x.text] || (agreg[x.text] = { n: 0, min: 0 });
          e.n++; e.min += x.min || 0;
        });
      });
      const chei = Object.keys(agreg).sort(function (x, y) { return agreg[y].min - agreg[x].min; });
      if (!chei.length) return;
      L.push('');
      L.push(B(p[1]));
      chei.forEach(function (c) { L.push('- ' + c + ': ' + agreg[c].n + ' ' + pl(agreg[c].n, 'caz', 'cazuri') + (agreg[c].min ? ', ' + durata(agreg[c].min * 60000) : '')); });
    });
    const lt = liniiTerti();
    if (lt.length) {
      L.push('');
      L.push(B('Împingătoare terțe'));
      lt.forEach(function (x) { L.push('- ' + x); });
    }
    if (!wa) { L.push(''); L.push('Cu stimă,'); L.push(semnatura()); }
    return L.join('\n');
  }

  function modalMesaje() {
    const sit = S.sit;
    const coada = S.snap.manevre.filter(function (m) { return m.status === 'SOLICITAT' || m.status === 'PLANIFICAT'; }).sort(ordineLista);
    const corp = '<div class="grup" data-mesaje>' +
      '<label>Ce mesaj generezi?<select name="tipMesaj">' + optiuni([
        { v: 'SITUATIE', t: 'Situația la momentul generării (conducere)' },
        { v: 'TERT', t: 'Comandă împingător terț' },
        { v: 'CAPACE', t: 'Comandă manipulare capace' },
        { v: 'PESCAJ', t: 'Comandă citire pescaj' }
      ], 'SITUATIE') + '</select></label>' +
      // ---- TERȚ
      '<div data-tip="TERT" hidden class="grup">' +
      '<div class="grid2"><label>Firma<select name="m_firmaTert">' + optiuni(firme('IMPINGATOR').map(function (f) { return { v: f.firma, t: f.firma }; }), '', '— alege —') + '</select></label>' +
      '<label>Manevra din listă<select name="m_manevra">' + optiuni(coada.map(function (m) { return { v: m.id, t: m.tipText + ' · ' + traseu(m) }; }), '', '— completez manual —') + '</select></label></div>' +
      '<div class="grid2"><label>Manevra<input name="m_manevraText" maxlength="80"></label><label>Barje<input name="m_barjeTert" maxlength="200"></label></div>' +
      '<div class="grid2"><label>De la<input name="m_deLa" maxlength="60"></label><label>La<input name="m_la" maxlength="60"></label></div>' +
      '</div>' +
      // ---- CAPACE
      '<div data-tip="CAPACE" hidden class="grup">' +
      '<div class="grid2"><label>Cine manipulează capacele<select name="m_firmaCapace">' + optiuni(firme('CAPACE').map(function (f) { return { v: f.firma, t: f.firma }; }).concat([{ v: '__NAVROM__', t: 'Barjiștii Navrom' }]), '', '— alege —') + '</select></label>' +
      '<label>Acțiune<select name="m_actiune">' + optiuni(['Deschidere', 'Închidere', 'Deschidere și închidere'].map(function (x) { return { v: x, t: x }; }), 'Deschidere') + '</select></label></div>' +
      '</div>' +
      // ---- PESCAJ
      '<div data-tip="PESCAJ" hidden class="grup">' +
      '<label>Firma<input name="m_firmaPescaj" list="dlPescaj" maxlength="80"></label>' +
      '<datalist id="dlPescaj">' + firme('PESCAJ').map(function (f) { return '<option value="' + esc(f.firma) + '">'; }).join('') + '</datalist>' +
      '</div>' +
      // ---- comune comenzilor
      '<div data-tip="CAPACE PESCAJ" hidden class="grup">' +
      '<label>Barje din Situație<input type="search" data-mb-cauta placeholder="Caută barjă…" autocomplete="off"></label><div class="sit-lista mic-lista" data-mb-lista>' +
      (sit ? '' : '<div class="gol">Se încarcă Situația…</div>') + '</div>' +
      '<div class="grid2"><label>Barje cu capace aluminiu<input name="m_barjeAL" maxlength="200"></label><label>Barje cu capace clasice<input name="m_barjeCLS" maxlength="200"></label></div>' +
      '<div class="grid2"><label>Locație – macara<select name="m_macara"><option value="">— nu e la macara —</option></select></label><label>sau dană / altă locație<input name="m_locatie" maxlength="80"></label></div>' +
      '</div>' +
      '<div data-tip="TERT CAPACE PESCAJ" hidden class="grup">' +
      '<div class="grid2"><label>Data și ora<input type="datetime-local" name="m_data" value="' + msInDtLocal(acum()) + '"></label><label>Detalii suplimentare<input name="m_detalii" maxlength="300"></label></div>' +
      '</div>' +
      // ---- rezultat
      '<div class="rezultat">' +
      '<div class="rez-cap"><b>Email</b><span class="mut mic" data-hint></span></div>' +
      '<div class="rez-subiect"><input readonly data-out="subiect"><button type="button" class="btn mic" data-copy="subiect">Copiază subiectul</button></div>' +
      '<textarea readonly data-out="email" rows="10"></textarea><button type="button" class="btn mic primar" data-copy="email">Copiază emailul</button>' +
      '<div class="rez-cap"><b>WhatsApp</b></div>' +
      '<textarea readonly data-out="wa" rows="7"></textarea><button type="button" class="btn mic verde" data-copy="wa">Copiază mesajul WhatsApp</button>' +
      '</div></div>';

    deschideModal('Mesaje', corp, [
      { text: 'Închide', cls: 'ghost' },
      {
        text: 'Înregistrează în jurnalul terților', cls: 'primar', fn: async function (fd) {
          if (fd.get('tipMesaj') !== 'TERT') throw new Error('Doar comanda către un împingător terț se înregistrează în jurnal.');
          if (!fd.get('m_firmaTert')) throw new Error('Alege firma.');
          const m = fd.get('m_manevra') ? manevra(fd.get('m_manevra')) : null;
          await actiune('tertNou', {
            firma: fd.get('m_firmaTert'), manevraId: fd.get('m_manevra'), scris: true,
            motivSolicitare: analiza().principal + (m ? ' Pentru: ' + m.tipText + ' ' + traseu(m) + '.' : '')
          }, 'Comanda către ' + fd.get('m_firmaTert') + ' a intrat în jurnal (cerere + scris acum).');
          inchideModal();
        }
      }
    ]);
    $('modal').classList.add('mare');
    const f = $('modalForm');
    const q = function (s) { return f.querySelector(s); };
    const alese = new Set();
    let butonJurnal = $('modalSubsol').querySelector('[data-btn="1"]');

    function vizibil() {
      const tip = f.elements.tipMesaj.value;
      f.querySelectorAll('[data-tip]').forEach(function (g) { g.hidden = g.dataset.tip.split(' ').indexOf(tip) < 0; });
      butonJurnal.hidden = tip !== 'TERT';
    }
    function listaBarje() {
      const zona = q('[data-mb-lista]');
      if (!S.sit) return;
      const txt = q('[data-mb-cauta]').value.trim().toUpperCase();
      const rez = [];
      S.sit.sectiuni.forEach(function (sc, si) {
        sc.barje.forEach(function (b, bi) {
          const id = si + ':' + bi;
          if (txt && (b.barja + ' ' + b.pozitie + ' ' + b.info).toUpperCase().indexOf(txt) < 0 && !alese.has(id)) return;
          rez.push({ id: id, s: sc, b: b });
        });
      });
      rez.sort(function (a, b) { return (alese.has(b.id) ? 1 : 0) - (alese.has(a.id) ? 1 : 0); });
      zona.innerHTML = rez.slice(0, 40).map(function (x) {
        return '<label class="sit-rand"><input type="checkbox" data-mb-id="' + x.id + '"' + (alese.has(x.id) ? ' checked' : '') + '>' +
          '<span class="sit-b">' + esc(x.b.barja) + '</span><span class="sit-s">' + esc(x.b.capace || '?') + '</span>' +
          '<span class="sit-d">' + esc([x.s.nume, x.b.pozitie ? '@ ' + x.b.pozitie : '', x.b.sort].filter(Boolean).join(' · ')) + '</span></label>';
      }).join('') || '<div class="gol">Nicio barjă găsită.</div>';
    }
    function aplicaBarje() {
      const al = [], cls = [];
      alese.forEach(function (id) {
        const p = id.split(':'), b = S.sit.sectiuni[Number(p[0])].barje[Number(p[1])];
        (String(b.capace).toUpperCase() === 'AL' ? al : cls).push(b.barja);
      });
      auto(f.elements.m_barjeAL, al.join(', '));
      auto(f.elements.m_barjeCLS, cls.join(', '));
      genereaza();
    }
    function locatie() {
      const mp = f.elements.m_macara.value;
      const alt = String(f.elements.m_locatie.value || '').trim();
      return [mp, alt].filter(Boolean).join(' – ');
    }

    function genereaza() {
      const tip = f.elements.tipMesaj.value;
      let subiect = '', email = '', wa = '', hint = '';
      if (tip === 'SITUATIE') {
        subiect = 'Situația manevrelor – Port Constanța – ' + dataOraText(acum());
        email = textSituatie(false);
        wa = textSituatie(true);
      } else {
        const t = dtLocalInMs(f.elements.m_data.value) || acum();
        const v = { data_ora: dataOraText(t), detalii: f.elements.m_detalii.value, semnatura: semnatura() };
        if (tip === 'TERT') {
          v.firma = f.elements.m_firmaTert.value;
          v.manevra = f.elements.m_manevraText.value; v.barje = f.elements.m_barjeTert.value;
          v.de_la = f.elements.m_deLa.value; v.la = f.elements.m_la.value;
          const se = sablon('TERT_EMAIL'), sw = sablon('TERT_WA');
          subiect = completeaza(se.subiect, v); email = completeaza(se.corp, v); wa = completeaza(sw.corp, v);
        } else {
          const al = String(f.elements.m_barjeAL.value || '').trim(), cls = String(f.elements.m_barjeCLS.value || '').trim();
          v.barje = [al, cls].filter(Boolean).join(', ');
          v.locatie = locatie();
          if (tip === 'CAPACE') {
            const navrom = f.elements.m_firmaCapace.value === '__NAVROM__';
            v.firma = navrom ? 'Barjiștii Navrom' : f.elements.m_firmaCapace.value;
            v.actiune = f.elements.m_actiune.value;
            v.linii_barje = [al ? ' ' + al + ' (capace aluminiu)' : '', cls ? ' ' + cls + ' (capace normale)' : ''].filter(Boolean).join('\n');
            const se = sablon(navrom ? 'CAPACE_INTERN_EMAIL' : 'CAPACE_EMAIL'), sw = sablon(navrom ? 'CAPACE_INTERN_WA' : 'CAPACE_WA');
            subiect = completeaza(se.subiect, v); email = completeaza(se.corp, v); wa = completeaza(sw.corp, v);
            if (!navrom && v.firma) hint = 'Atașează manual fișa de instruire SSM capace.';
          } else {
            v.firma = f.elements.m_firmaPescaj.value;
            v.linii_barje = v.barje ? ' ' + v.barje : '';
            const se = sablon('PESCAJ_EMAIL'), sw = sablon('PESCAJ_WA');
            subiect = completeaza(se.subiect, v); email = completeaza(se.corp, v); wa = completeaza(sw.corp, v);
          }
        }
      }
      q('[data-out="subiect"]').value = subiect;
      q('[data-out="email"]').value = email;
      q('[data-out="wa"]').value = wa;
      q('[data-hint]').textContent = hint;
    }

    // ascultătorii stau pe containerul acestei ferestre (recreat la fiecare deschidere), nu pe formularul comun
    const zona = q('[data-mesaje]');
    zona.addEventListener('input', function (e) { if (!e.target.closest('[data-out]') && !e.target.closest('[data-mb-cauta]')) genereaza(); });
    zona.addEventListener('change', function (e) {
      if (e.target.name === 'tipMesaj') vizibil();
      if (e.target.name === 'm_manevra') {
        const m = manevra(e.target.value);
        if (m) {
          auto(f.elements.m_manevraText, m.tipText); auto(f.elements.m_barjeTert, m.barje);
          auto(f.elements.m_deLa, m.pozitieInitiala); auto(f.elements.m_la, m.dana + (m.operator ? ' (' + m.operator + ')' : ''));
        }
      }
      if (e.target.dataset.mbId) {
        if (e.target.checked) alese.add(e.target.dataset.mbId); else alese.delete(e.target.dataset.mbId);
        aplicaBarje();
        return;
      }
      genereaza();
    });
    q('[data-mb-cauta]').addEventListener('input', listaBarje);
    f.querySelectorAll('[data-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        const k = b.dataset.copy;
        copiaza(q('[data-out="' + k + '"]').value, k === 'subiect' ? 'Subiectul' : k === 'email' ? 'Emailul' : 'Mesajul WhatsApp');
      });
    });
    urmaresteManual(f, ['m_manevraText', 'm_barjeTert', 'm_deLa', 'm_la', 'm_barjeAL', 'm_barjeCLS']);
    vizibil();
    genereaza();
    incarcaSituatie(false).then(function () {
      if (!document.body.contains(f) || !$('modal').open) return;
      f.elements.m_macara.innerHTML = '<option value="">— nu e la macara —</option>' + S.sit.macarale.map(function (m) {
        const et = m.nume + (m.pozitie ? ' (la ' + m.pozitie + ')' : '');
        return '<option value="' + esc(et) + '">' + esc(et) + '</option>';
      }).join('');
      listaBarje();
    }).catch(function (err) { q('[data-mb-lista]').innerHTML = '<div class="gol">' + esc(err.message) + ' Completează barjele manual.</div>'; });
  }

  /* ================= Registrul unic (tura curentă și interogare) ================= */

  /** Numele executantului: navă proprie sau terț („T:<id>”), din sursa dată (snapshot sau registru). */
  function numeExec(id, sursa) {
    id = String(id);
    if (id.indexOf('T:') === 0) {
      const x = (sursa.terti || []).find(function (y) { return 'T:' + y.id === id; });
      return x ? 'TERȚ ' + x.firma + (x.nava ? ' – ' + x.nava : '') : 'TERȚ';
    }
    const n = (sursa.nave || []).find(function (y) { return y.id === id; });
    return n ? n.nume : id;
  }
  function numeUser(u, sursa) {
    const k = String(u || '').toLowerCase();
    return (sursa.useri && sursa.useri[k]) || u || '';
  }
  function dataRo(ziStr) { const p = String(ziStr || '').split('-'); return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : ziStr; }

  /**
   * Rândurile registrului: manevre + intervale de așteptare ale navelor + solicitări către terți, în aceleași coloane.
   * opt: {sursa, actiuni (dispecer, live), cuData, cuDispecer, cronologic, start, end}
   */
  function tabelRegistru(manevre, asteptari, terti, opt) {
    const sursa = opt.sursa;
    const pragA = (C.PRAG_ASTEPTARE_MIN || 60) * 60000;
    const ore = function (t) { return '<td class="num">' + hhmm(t) + '</td>'; };
    const colData = function (o) { return opt.cuData ? '<td class="num">' + dataRo(o.dataTura) + ' ' + (o.tura === 'Z' ? 'Zi' : o.tura === 'N' ? 'N' : '') + '</td>' : ''; };
    const colDisp = function (o) { return opt.cuDispecer ? '<td>' + esc(numeUser(o.creatDe || o.modificatDe, sursa)) + '</td>' : ''; };
    const randuri = [];

    manevre.forEach(function (m) {
      const fr = m.t1 && m.tSolicitare ? m.t1 - m.tSolicitare : null;
      const ex = executie(m);
      const peste = ex !== null && m.durataEst && ex > m.durataEst * 60000;
      const det = INTERVALE.map(function (x) { return m[x.de] && m[x.la] ? x.et + ': ' + durata(m[x.la] - m[x.de]) : ''; }).filter(Boolean).join('\n');
      const subs = (m.submanevre || []).map(function (s) { return '⤷ ' + textSub(s) + ' ' + hhmm(s.start) + '–' + (s.stop ? hhmm(s.stop) : '…'); });
      const note = [
        m.motivText ? '<b>Atribuire:</b> ' + esc(m.motivText) : '',
        m.motivDurataText ? '<b>Durată:</b> ' + esc(m.motivDurataText) : '',
        m.justificareCdt ? '<b>Cdt.:</b> ' + esc(m.justificareCdt) : '',
        m.obsDispecer ? '<b>Disp.:</b> ' + esc(m.obsDispecer) : '',
        subs.length ? esc(subs.join('; ')) : '',
        (m.interogari || []).length ? '<b>Interogări:</b> ' + esc(m.interogari.map(function (x) { return hhmm(x.t) + ' ' + x.cine; }).join(', ')) : ''
      ].filter(Boolean).join('<br>');
      randuri.push({
        t: m.tSolicitare || m.t0 || m.creatLa,
        html: '<tr class="' + (m.status === 'ANULAT' ? 'anulat' : '') + '">' + colData(m) +
          '<td>' + esc(CAT_ET[m.categorie] || m.categorie) + '</td>' +
          '<td>' + esc(m.tipText) + (m.convoi ? ' (cv. ' + esc(m.convoi) + ')' : '') + (m.impingatorLinie ? '<br><span class="mut">împ. linie: ' + esc(m.impingatorLinie) + '</span>' : '') +
            (m.barje ? '<br><span class="mut">' + esc(m.barje) + '</span>' : '') + '</td>' +
          '<td><b>' + esc(traseu(m) || '—') + '</b>' + (m.operator ? '<br><span class="mut">' + esc(m.operator) + '</span>' : '') + '</td>' +
          '<td>' + (m.tSolicitare ? hhmm(m.tSolicitare) + ' · ' + esc(CANAL_ET[m.canal] || m.canal) + '<br><span class="mut">' + esc(m.solicitant) + '</span>' : '<span class="mut">—</span>') + '</td>' +
          '<td>' + esc(m.nave.map(function (id) { return numeExec(id, sursa); }).join(', ') || '—') +
            ((m.comandanti || []).length ? '<br><span class="mut">Cdt. ' + esc(textComandanti(m, sursa)) + '</span>' : '') + '</td>' +
          '<td>' + esc(MAN_ET[m.status] || m.status) + '</td>' +
          ore(m.t0) + ore(m.t1) + ore(m.t2) + ore(m.t3) + ore(m.t4) +
          (fr !== null ? '<td class="num' + (fr > pragA ? ' rosu' : '') + '">' + durata(fr) + '</td>'
            : (m.tSolicitare && !m.t1 && m.status !== 'ANULAT' ? '<td class="num"><span data-dur0="' + m.tSolicitare + '" data-prag-ms="' + pragA + '"></span></td>' : '<td class="num mut">—</td>')) +
          (ex !== null ? '<td class="num' + (peste ? ' rosu' : '') + '" title="' + esc(det + (m.durataEst ? '\nEstimat: ' + durata(m.durataEst * 60000) : '')) + '">' + durata(ex) + '</td>'
            : (m.t1 && m.status !== 'ANULAT' ? '<td class="num"><span data-dur0="' + m.t1 + '"></span></td>' : '<td class="num mut">—</td>')) +
          '<td class="wrap">' + note + '</td>' +
          colDisp(m) +
          '<td class="no-print"><button class="btn mic ghost" data-act="' + (opt.actiuni ? 'edit' : 'vezi') + '" data-id="' + esc(m.id) + '" data-sursa="' + (opt.cuData ? 'reg' : 'snap') + '" title="Detaliile manevrei">' + (opt.actiuni ? '✏️' : 'ⓘ') + '</button></td>' +
          '</tr>'
      });
    });

    asteptari.forEach(function (a) {
      const sf = a.sfarsit || acum();
      randuri.push({
        t: a.start,
        html: '<tr class="rand-ast">' + colData(a) +
          '<td><span class="eticheta-ast">AȘTEPTARE</span></td>' +
          '<td class="wrap">' + (a.cod ? esc(motivAsteptareText(a)) : '<span class="rosu">motiv nedeclarat</span>') + '</td>' +
          '<td>' + esc(a.manevraAnterioara ? 'după ' + a.manevraAnterioara : '') + '</td><td></td>' +
          '<td>' + esc(numeExec(a.navaId, sursa)) + (a.comandant ? '<br><span class="mut">Cdt. ' + esc(a.comandant) + '</span>' : '') + '</td>' +
          '<td>' + (a.sfarsit ? 'Încheiată' : 'În curs') + '</td>' +
          '<td class="num" colspan="5">' + hhmm(a.start) + ' → ' + (a.sfarsit ? hhmm(a.sfarsit) + (a.manevraUrmatoare ? ' (T0 ' + esc(a.manevraUrmatoare) + ')' : '') : 'acum') + '</td>' +
          '<td class="num mut">—</td>' +
          (a.sfarsit ? '<td class="num">' + durata(sf - a.start) + '</td>' : '<td class="num"><span data-dur0="' + a.start + '"></span></td>') +
          '<td></td>' + colDisp(a) + '<td class="no-print"></td></tr>'
      });
    });

    terti.forEach(function (x) {
      const asteptare = x.tRaspuns && x.tVerbal ? durata(x.tRaspuns - x.tVerbal) : (x.status === 'SOLICITAT' ? '<span data-dur0="' + x.tVerbal + '"></span>' : '—');
      const lucru = x.tStart ? (x.tFinal ? durata(x.tFinal - x.tStart) : '<span data-dur0="' + x.tStart + '"></span>') : '—';
      const rosu = x.status === 'REFUZAT' || x.status === 'FARA_RASPUNS';
      let act = '';
      if (opt.actiuni) {
        const b = function (pas, text, cls) { return '<button class="btn mic ' + (cls || '') + '" data-act="tertPas" data-pas="' + pas + '" data-tert="' + esc(x.id) + '">' + text + '</button>'; };
        if (x.status === 'SOLICITAT') act = '<button class="btn mic primar" data-act="tertComanda" data-tert="' + esc(x.id) + '">✉ Comandă scrisă</button>' +
          b('ACCEPTAT', 'Acceptat', 'verde') + b('REFUZAT', 'Refuzat', 'rosu') + b('FARA_RASPUNS', 'Fără răspuns') + b('ANULAT', 'Anulez');
        else if (x.status === 'ACCEPTAT') act = b('START', 'Start', 'primar') + b('ANULAT', 'Anulez');
        else if (x.status === 'ACTIV') act = b('FINAL', 'Eliberat', 'mov');
        act = '<div class="actiuni-rand">' + act + '<button class="btn mic ghost" data-act="tertEdit" data-tert="' + esc(x.id) + '" title="Editează navă / observații">✎</button></div>';
      }
      randuri.push({
        t: x.tVerbal,
        html: '<tr class="rand-tert' + (x.status === 'ANULAT' ? ' anulat' : '') + '">' + colData(x) +
          '<td><span class="eticheta-tert">TERȚ</span></td>' +
          '<td class="wrap">Solicitare împingător: ' + esc(x.motivSolicitare) + '</td><td></td>' +
          '<td>' + hhmm(x.tVerbal) + (x.tScris ? '<br><span class="mut">scris ' + hhmm(x.tScris) + '</span>' : '') + '</td>' +
          '<td><b>' + esc(x.firma) + '</b>' + (x.nava ? '<br><span class="mut">' + esc(x.nava) + '</span>' : '') + (x.comandant ? '<br><span class="mut">Cdt. ' + esc(x.comandant) + '</span>' : '') + '</td>' +
          '<td class="' + (rosu ? 'rosu' : '') + '">' + esc(TERT_ET[x.status] || x.status) + (x.corectat ? ' <span class="corectat">corectat</span>' : '') + '</td>' +
          '<td class="num mut">—</td>' + ore(x.tStart) + '<td class="num mut">—</td><td class="num mut">—</td>' + ore(x.tFinal) +
          '<td class="num" title="Până la răspuns">' + asteptare + '</td><td class="num" title="Durată lucru">' + lucru + '</td>' +
          '<td class="wrap">' + esc([x.tRaspuns ? 'răspuns ' + hhmm(x.tRaspuns) : '', x.motivRefuz, x.obs].filter(Boolean).join(' · ')) + '</td>' +
          colDisp(x) + '<td class="no-print">' + act + '</td></tr>'
      });
    });

    randuri.sort(function (a, b) { return opt.cronologic ? (a.t || 0) - (b.t || 0) : (b.t || 0) - (a.t || 0); });
    const cap = '<thead><tr>' + (opt.cuData ? '<th>Data / tura</th>' : '') +
      '<th>Front</th><th>Manevră</th><th>De la → Dana</th><th>Solicitare</th><th>Executant</th><th>Status</th>' +
      '<th>T0</th><th>T1</th><th>T2</th><th>T3</th><th>T4</th><th title="Solicitare → T1">Aștept. front</th><th title="T1 → T4 (pentru așteptări: durata)">Execuție / durată</th><th>Motive / justificări</th>' +
      (opt.cuDispecer ? '<th>Dispecer</th>' : '') + '<th class="no-print"></th></tr></thead>';
    return { cap: cap, corp: randuri.map(function (r) { return r.html; }).join(''), n: randuri.length };
  }

  /** Registrul turei: manevrele solicitate efectiv (nu și cele doar anticipate), așteptările navelor, terții. */
  function manevreDeRegistru(l) { return l.filter(function (m) { return !!m.tSolicitare || m.t0; }); }

  function randeazaTabel() {
    const sn = S.snap;
    const t = tabelRegistru(manevreDeRegistru(sn.manevre), sn.asteptari || [], sn.terti || [],
      { sursa: sn, actiuni: S.mod === 'DISP', cuData: false, cuDispecer: false, cronologic: false });
    $('tabel').innerHTML = t.n ? t.cap + '<tbody>' + t.corp + '</tbody>'
      : '<tbody><tr><td class="mut">Nicio manevră solicitată, nicio așteptare și nicio solicitare către terți în această tură.</td></tr></tbody>';
  }

  /* ---------- Vederea Registru ---------- */

  const fmtISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit' });
  function aziISO() { return fmtISO.format(new Date(acum())); }
  function ziPlus(iso, n) {
    const p = iso.split('-').map(Number);
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n, 12));
    return d.toISOString().substring(0, 10);
  }
  function intervalTuraText(data, cod) {
    const z = (S.cfg && S.cfg.oraZi) || 7, n = (S.cfg && S.cfg.oraNoapte) || 19;
    const hh = function (h) { return String(h).padStart(2, '0') + ':00'; };
    return cod === 'Z' ? 'Tura ZI · ' + dataRo(data) + ', ' + hh(z) + ' – ' + hh(n)
      : 'Tura NOAPTE · ' + dataRo(data) + ', ' + hh(n) + ' – ' + dataRo(ziPlus(data, 1)) + ', ' + hh(z);
  }

  function arataVedere(v) {
    S.vedere = v;
    $('app').hidden = v !== 'live';
    $('registru').hidden = v !== 'registru';
    document.querySelectorAll('[data-vedere]').forEach(function (b) { b.classList.toggle('activ', b.dataset.vedere === v); });
    if (v === 'registru' && !S.reg) seteazaPerioada('tura');
  }

  function seteazaPerioada(per) {
    const f = $('formReg');
    const tura = S.snap ? S.snap.tura : { data: aziISO(), cod: 'Z' };
    let de, pana, cod = '';
    if (per === 'tura') { de = pana = tura.data; cod = tura.cod; }
    else if (per === 'turaAnt') {
      if (tura.cod === 'Z') { de = pana = ziPlus(tura.data, -1); cod = 'N'; } else { de = pana = tura.data; cod = 'Z'; }
    } else if (per === 'azi') { de = pana = aziISO(); }
    else if (per === '7z') { pana = aziISO(); de = ziPlus(pana, -6); }
    else if (per === 'luna') { pana = aziISO(); de = pana.substring(0, 8) + '01'; }
    f.elements.de.value = de; f.elements.pana.value = pana; f.elements.tura.value = cod;
    f.elements.dispecer.dataset.auto = '1';
    return incarcaRegistru();
  }

  async function incarcaRegistru() {
    const f = $('formReg');
    const de = f.elements.de.value, pana = f.elements.pana.value;
    if (!de || !pana) { $('regStare').textContent = 'Alege perioada.'; return; }
    $('regStare').textContent = 'Se încarcă registrul…';
    const p = { a: 'registru', de: de, pana: pana };
    if (S.mod === 'DISP') p.s = S.s; else p.k = S.k;
    try {
      const j = await apiGet(p);
      if (!j.ok) {
        if (j.cod === 'AUTH' && S.mod === 'DISP') iesire(j.eroare);
        if (/Acțiune necunoscută/.test(j.eroare || '')) throw new Error('Backend-ul rulează o versiune veche: adaugă Registru.gs, înlocuiește Api.gs, apoi New version la deploy.');
        throw new Error(j.eroare || 'Registrul nu poate fi citit.');
      }
      S.reg = j;
      umpleFiltre();
      randeazaRegistru();
    } catch (e) {
      $('regStare').textContent = e.message;
    }
  }

  function umpleFiltre() {
    const f = $('formReg'), r = S.reg;
    const exV = f.elements.exec.value, tipV = f.elements.tip.value;
    const proprii = r.nave.map(function (n) { return { v: n.id, t: n.nume }; });
    f.elements.exec.innerHTML = '<option value="">Toate</option>' + optiuni(proprii.concat([{ v: 'TERTI', t: 'Toți terții' }]), exV);
    const tipuri = {};
    r.manevre.forEach(function (m) { tipuri[m.tip] = m.tipText; });
    (S.cfg ? S.cfg.tipuri : []).forEach(function (t) { tipuri[t.cod] = t.denumire; });
    f.elements.tip.innerHTML = '<option value="">Toate</option>' + optiuni(Object.keys(tipuri).map(function (k) { return { v: k, t: tipuri[k] }; }), tipV);
  }

  function filtreaza() {
    const f = $('formReg'), r = S.reg;
    const tura = f.elements.tura.value, ex = f.elements.exec.value, tip = f.elements.tip.value, st = f.elements.status.value;
    const op = f.elements.operator.value.trim().toUpperCase(), dn = f.elements.dana.value.trim().toUpperCase();
    const cd = f.elements.comandant.value.trim().toUpperCase();
    const manevre = manevreDeRegistru(r.manevre).filter(function (m) {
      if (tura && m.tura !== tura) return false;
      if (ex === 'TERTI' && !m.nave.some(function (n) { return n.indexOf('T:') === 0; })) return false;
      if (ex && ex !== 'TERTI' && m.nave.indexOf(ex) < 0) return false;
      if (tip && m.tip !== tip) return false;
      if (st === 'FINALIZAT' && m.status !== 'FINALIZAT') return false;
      if (st === 'ANULAT' && m.status !== 'ANULAT') return false;
      if (st === 'ACTIVE' && (m.status === 'FINALIZAT' || m.status === 'ANULAT')) return false;
      if (op && (String(m.operator) + ' ' + String(m.solicitant)).toUpperCase().indexOf(op) < 0) return false;
      if (dn && (String(m.dana) + ' ' + String(m.pozitieInitiala)).toUpperCase().indexOf(dn) < 0) return false;
      if (cd && !(m.comandanti || []).some(function (c) { return String(c.nume).toUpperCase().indexOf(cd) >= 0; })) return false;
      return true;
    });
    // așteptările și terții nu au tip / operator / dană / status de manevră: apar doar fără acele filtre
    const faraFiltreManevra = !tip && !st && !op && !dn;
    const asteptari = faraFiltreManevra && f.elements.asteptari.checked ? (r.asteptari || []).filter(function (a) {
      if (tura && a.tura !== tura) return false;
      if (ex === 'TERTI' || (ex && a.navaId !== ex)) return false;
      if (cd && String(a.comandant).toUpperCase().indexOf(cd) < 0) return false;
      return true;
    }) : [];
    const cuTerti = f.elements.terti.checked && (!ex || ex === 'TERTI') && faraFiltreManevra;
    const terti = cuTerti ? r.terti.filter(function (x) { return (!tura || x.tura === tura) && (!cd || String(x.comandant).toUpperCase().indexOf(cd) >= 0); }) : [];
    return { manevre: manevre, asteptari: asteptari, terti: terti };
  }

  /** Durata unei așteptări în perioada raportului (intervalele care depășesc perioada se taie la margini). */
  function durataInPerioada(a, start, end) {
    const s = Math.max(a.start, start || a.start), e = Math.min(a.sfarsit || acum(), end || Infinity);
    return Math.max(0, e - s);
  }

  function totaluriPeNava(manevre, asteptari, r) {
    const acc = {};
    const get = function (id) { return acc[id] || (acc[id] = { id: id, n: 0, fin: 0, executie: 0, nExec: 0, ocupare: 0, depasiri: 0, asteptare: 0, faraMotiv: 0 }); };
    manevre.forEach(function (m) {
      if (!m.t0) return;
      m.nave.forEach(function (id) {
        const a = get(id);
        a.n++;
        if (m.status === 'FINALIZAT') a.fin++;
        const ex = executie(m);
        if (ex !== null) { a.executie += ex; a.nExec++; if (m.durataEst && ex > m.durataEst * 60000) a.depasiri++; }
        if (m.t4) a.ocupare += m.t4 - m.t0;
      });
    });
    asteptari.forEach(function (x) {
      const a = get(x.navaId), d = durataInPerioada(x, r.start, r.end);
      a.asteptare += d;
      if (!x.cod) a.faraMotiv += d;
    });
    return Object.keys(acc).map(function (k) { return acc[k]; })
      .sort(function (a, b) { return numeExec(a.id, r).localeCompare(numeExec(b.id, r), 'ro'); });
  }

  function randeazaRegistru() {
    const r = S.reg, f = $('formReg');
    const sel = filtreaza();
    const tura = f.elements.tura.value;

    // dispecerii care au lucrat în înregistrările afișate (editabil înainte de tipărire)
    const cine = distincte(sel.manevre.reduce(function (l, m) {
      return l.concat((m.istoric || []).map(function (e) { return e.u; }));
    }, []).concat(sel.terti.reduce(function (l, o) { return l.concat([o.creatDe, o.modificatDe]); }, []))).map(function (u) { return numeUser(u, r); });
    auto(f.elements.dispecer, distincte(cine).join(', '));

    const perioada = f.elements.de.value === f.elements.pana.value && tura
      ? intervalTuraText(f.elements.de.value, tura)
      : 'Perioada ' + dataRo(f.elements.de.value) + (f.elements.pana.value !== f.elements.de.value ? ' – ' + dataRo(f.elements.pana.value) : '') + (tura ? ' · doar ture de ' + (tura === 'Z' ? 'zi' : 'noapte') : ' · toate turele');
    const filtre = [];
    if (f.elements.exec.value) filtre.push('împingător: ' + f.elements.exec.options[f.elements.exec.selectedIndex].text);
    if (f.elements.tip.value) filtre.push('tip: ' + f.elements.tip.options[f.elements.tip.selectedIndex].text);
    if (f.elements.status.value) filtre.push('status: ' + f.elements.status.options[f.elements.status.selectedIndex].text);
    if (f.elements.operator.value.trim()) filtre.push('operator / solicitant: ' + f.elements.operator.value.trim());
    if (f.elements.dana.value.trim()) filtre.push('dană: ' + f.elements.dana.value.trim());
    if (f.elements.comandant.value.trim()) filtre.push('comandant: ' + f.elements.comandant.value.trim());
    $('regCap').innerHTML = '<div class="pc-titlu">Registru manevre – Dispecerat CNFR Navrom S.A., Sucursala Constanța</div>' +
      '<div class="pc-per">' + esc(perioada) + '</div>' +
      '<div>Dispecer(i) de serviciu: <b>' + esc(f.elements.dispecer.value || '—') + '</b></div>' +
      (filtre.length ? '<div>Filtre: ' + esc(filtre.join(' · ')) + '</div>' : '') +
      '<div class="mut">Generat la ' + esc(fmtData.format(new Date(acum())) + ', ' + hhmm(acum())) + (S.user ? ' de ' + esc(S.user.nume) : '') + '</div>';
    $('regSemn').innerHTML = '<div>Dispecer: ' + esc(f.elements.dispecer.value || '') + '</div><div>Semnătura: ______________________</div>';

    // totaluri
    const man = sel.manevre;
    const fin = man.filter(function (m) { return m.status === 'FINALIZAT'; });
    const sum = function (l, fn) { return l.reduce(function (s, m) { const v = fn(m); return s + (v > 0 ? v : 0); }, 0); };
    const cuT1 = man.filter(function (m) { return m.t1 && m.tSolicitare; });
    const astMed = cuT1.length ? sum(cuT1, function (m) { return m.t1 - m.tSolicitare; }) / cuT1.length : null;
    const cuEx = man.filter(function (m) { return executie(m) !== null; });
    const exTot = sum(cuEx, executie);
    const astNave = sum(sel.asteptari, function (a) { return durataInPerioada(a, r.start, r.end); });
    const astFara = sum(sel.asteptari.filter(function (a) { return !a.cod; }), function (a) { return durataInPerioada(a, r.start, r.end); });
    const tr = sel.terti;
    const kpi = [
      { et: 'Manevre', val: String(man.length), det: fin.length + ' finalizate · ' + man.filter(function (m) { return m.status === 'ANULAT'; }).length + ' anulate' },
      { et: 'Așteptare la front', val: astMed === null ? '—' : durata(astMed), det: 'medie solicitare → T1 · ' + cuT1.length + ' manevre' },
      { et: 'Execuție (T1→T4)', val: durata(exTot), det: cuEx.length ? 'în medie ' + durata(exTot / cuEx.length) + ' · ' + cuEx.filter(function (m) { return m.durataEst && executie(m) > m.durataEst * 60000; }).length + ' peste estimat' : 'nicio manevră încheiată' },
      { et: 'Așteptarea navelor', val: durata(astNave), det: sel.asteptari.length + ' intervale' + (astFara ? ' · ' + durata(astFara) + ' fără motiv' : '') },
      { et: 'Solicitări terți', val: String(tr.length), det: tr.filter(function (x) { return x.status === 'REFUZAT' || x.status === 'FARA_RASPUNS'; }).length + ' refuzate / fără răspuns · ' + tr.filter(function (x) { return x.tStart; }).length + ' au lucrat' }
    ];
    $('regKpi').innerHTML = kpi.map(function (x) {
      return '<div class="kpi"><div class="et">' + esc(x.et) + '</div><div class="val">' + esc(x.val) + '</div><div class="det">' + esc(x.det) + '</div></div>';
    }).join('');

    // pe împingător
    const tn = totaluriPeNava(man, sel.asteptari, r);
    $('regNave').innerHTML = tn.length ? '<thead><tr><th>Împingător</th><th>Manevre</th><th>Finalizate</th><th>Execuție (T1→T4)</th><th>Medie / manevră</th><th>Peste estimat</th><th>Ocupare (T0→T4)</th><th>Așteptare</th><th>din care fără motiv</th></tr></thead><tbody>' +
      tn.map(function (a) {
        return '<tr><td><b>' + esc(numeExec(a.id, r)) + '</b></td><td class="num">' + a.n + '</td><td class="num">' + a.fin + '</td>' +
          '<td class="num">' + durata(a.executie) + '</td><td class="num">' + (a.nExec ? durata(a.executie / a.nExec) : '—') + '</td>' +
          '<td class="num' + (a.depasiri ? ' rosu' : '') + '">' + a.depasiri + '</td><td class="num">' + durata(a.ocupare) + '</td>' +
          '<td class="num">' + durata(a.asteptare) + '</td><td class="num' + (a.faraMotiv ? ' rosu' : '') + '">' + durata(a.faraMotiv) + '</td></tr>';
      }).join('') + '</tbody>' : '<tbody><tr><td class="mut">Nicio manevră și nicio așteptare în selecție.</td></tr></tbody>';

    // așteptări pe motive
    const pe = {};
    sel.asteptari.forEach(function (a) {
      const k = a.cod ? (a.motivText || a.cod) : '(motiv nedeclarat)';
      const e = pe[k] || (pe[k] = { n: 0, d: 0 });
      e.n++; e.d += durataInPerioada(a, r.start, r.end);
    });
    const chei = Object.keys(pe).sort(function (a, b) { return pe[b].d - pe[a].d; });
    $('regAst').innerHTML = chei.length ? '<thead><tr><th>Motivul așteptării</th><th>Intervale</th><th>Durată totală</th></tr></thead><tbody>' +
      chei.map(function (k) { return '<tr><td>' + esc(k) + '</td><td class="num">' + pe[k].n + '</td><td class="num">' + durata(pe[k].d) + '</td></tr>'; }).join('') + '</tbody>'
      : '<tbody><tr><td class="mut">Nicio așteptare în selecție.</td></tr></tbody>';

    const t = tabelRegistru(man, sel.asteptari, tr, { sursa: r, actiuni: false, cuData: true, cuDispecer: true, cronologic: true });
    $('regTabel').innerHTML = t.n ? t.cap + '<tbody>' + t.corp + '</tbody>' : '<tbody><tr><td class="mut">Nicio înregistrare în selecție.</td></tr></tbody>';
    $('regNr').textContent = man.length + ' ' + pl(man.length, 'manevră', 'manevre') +
      (sel.asteptari.length ? ' · ' + sel.asteptari.length + ' ' + pl(sel.asteptari.length, 'așteptare', 'așteptări') : '') +
      (tr.length ? ' · ' + tr.length + ' ' + pl(tr.length, 'solicitare', 'solicitări') + ' către terți' : '');
    $('regStare').textContent = 'Date citite la ' + hhmm(r.generat) + ' · ' + manevreDeRegistru(r.manevre).length + ' manevre, ' + (r.asteptari || []).length + ' așteptări și ' + r.terti.length + ' solicitări terți în perioadă.';
    tick();
  }

  function exportCsv() {
    if (!S.reg) return;
    const sel = filtreaza(), r = S.reg;
    const dt = function (t) { return t ? fmtData.format(new Date(t)) + ' ' + hhmm(t) : ''; };
    const min = function (a, b) { return a && b ? Math.round((a - b) / 60000) : ''; };
    const q = function (v) { v = String(v === undefined || v === null ? '' : v); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = [['Data tura', 'Tura', 'Înregistrare', 'Front', 'Manevră', 'Barje', 'Împingător linie', 'De la', 'Dana', 'Operator', 'Solicitare', 'Canal', 'Solicitant', 'Interogări',
      'Executant', 'Comandanți', 'Status', 'T0', 'T1', 'T2', 'T3', 'T4',
      'Atribuire Sol-T0 (min)', 'Reacție T0-T1 (min)', 'Cuplare T1-T2 (min)', 'Scoatere T2-T3 (min)', 'Transport T3-T4 (min)', 'Așteptare front Sol-T1 (min)', 'Execuție T1-T4 (min)', 'Estimat (min)',
      'Submanevre', 'Motive atribuire', 'Motive durată', 'Justificare comandant', 'Observații dispecer', 'Dispecer']];
    sel.manevre.forEach(function (m) {
      rows.push([dataRo(m.dataTura), m.tura, 'Manevră', CAT_ET[m.categorie] || m.categorie, m.tipText + (m.convoi ? ' cv. ' + m.convoi : ''), m.barje, m.impingatorLinie,
        m.pozitieInitiala, m.dana, m.operator, dt(m.tSolicitare), CANAL_ET[m.canal] || m.canal, m.solicitant,
        (m.interogari || []).map(function (x) { return hhmm(x.t) + ' ' + x.cine + (x.ce ? ': ' + x.ce : ''); }).join(' | '),
        m.nave.map(function (id) { return numeExec(id, r); }).join(', '), textComandanti(m, r), MAN_ET[m.status] || m.status,
        dt(m.t0), dt(m.t1), dt(m.t2), dt(m.t3), dt(m.t4),
        min(m.t0, m.tSolicitare), min(m.t1, m.t0), min(m.t2, m.t1), min(m.t3, m.t2), min(m.t4, m.t3), min(m.t1, m.tSolicitare), min(m.t4, m.t1), m.durataEst || '',
        (m.submanevre || []).map(function (s) { return textSub(s) + ' ' + hhmm(s.start) + '-' + (s.stop ? hhmm(s.stop) : ''); }).join(' | '),
        m.motivText, m.motivDurataText, m.justificareCdt, m.obsDispecer, distincte((m.istoric || []).map(function (e) { return numeUser(e.u, r); })).join(', ')]);
    });
    sel.asteptari.forEach(function (a) {
      rows.push([dataRo(a.dataTura), a.tura, 'Așteptare navă', '', motivAsteptareText(a) || 'motiv nedeclarat', '', '', '', '', '', '', '', '', '',
        numeExec(a.navaId, r), a.comandant, a.sfarsit ? 'Încheiată' : 'În curs', dt(a.start), '', '', '', dt(a.sfarsit),
        '', '', '', '', '', '', Math.round(durataInPerioada(a, r.start, r.end) / 60000), '', '', '', '', '', 'după ' + a.manevraAnterioara + (a.manevraUrmatoare ? ' / până la ' + a.manevraUrmatoare : ''), numeUser(a.modificatDe, r)]);
    });
    sel.terti.forEach(function (x) {
      rows.push([dataRo(x.dataTura), x.tura, 'Solicitare terț', '', x.motivSolicitare, '', '', '', '', '', dt(x.tVerbal), '', '', '',
        x.firma + (x.nava ? ' – ' + x.nava : ''), x.comandant, TERT_ET[x.status] || x.status, '', dt(x.tStart), '', '', dt(x.tFinal),
        '', '', '', '', '', min(x.tRaspuns, x.tVerbal), min(x.tFinal, x.tStart), '', '', '', '', '', [x.motivRefuz, x.obs].filter(Boolean).join(' · '), numeUser(x.creatDe, r)]);
    });
    const csv = '\ufeff' + rows.map(function (l) { return l.map(q).join(';'); }).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'Registru_manevre_' + $('formReg').elements.de.value + '_' + $('formReg').elements.pana.value + ($('formReg').elements.tura.value ? '_' + $('formReg').elements.tura.value : '') + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  function legaRegistru() {
    document.querySelectorAll('[data-vedere]').forEach(function (b) { b.addEventListener('click', function () { arataVedere(b.dataset.vedere); }); });
    document.querySelectorAll('[data-per]').forEach(function (b) { b.addEventListener('click', function () { seteazaPerioada(b.dataset.per); }); });
    const f = $('formReg');
    f.addEventListener('submit', function (e) { e.preventDefault(); });
    f.elements.de.addEventListener('change', incarcaRegistru);
    f.elements.pana.addEventListener('change', incarcaRegistru);
    ['tura', 'exec', 'tip', 'status', 'terti', 'asteptari'].forEach(function (n) { f.elements[n].addEventListener('change', function () { if (S.reg) randeazaRegistru(); }); });
    ['operator', 'dana', 'comandant'].forEach(function (n) { f.elements[n].addEventListener('input', function () { if (S.reg) randeazaRegistru(); }); });
    f.elements.dispecer.addEventListener('input', function () { f.elements.dispecer.dataset.auto = ''; if (S.reg) randeazaRegistru(); });
    $('btnRegIncarca').addEventListener('click', incarcaRegistru);
    $('btnRegPrint').addEventListener('click', function () { if (S.reg) window.print(); });
    $('btnRegCsv').addEventListener('click', exportCsv);
    $('btnPrintTura').addEventListener('click', async function () {
      arataVedere('registru');
      await seteazaPerioada('tura');
      if (S.reg) setTimeout(function () { window.print(); }, 150);
    });
  }

  /* ---------- Comanda scrisă către terț (din datele deja completate) ---------- */

  function textComandaTert(firma, m, t, detalii) {
    const v = {
      firma: firma, data_ora: dataOraText(t || acum()), detalii: detalii || '', semnatura: semnatura(),
      manevra: m ? m.tipText : '', barje: m ? m.barje : '', de_la: m ? m.pozitieInitiala : '',
      la: m ? m.dana + (m.operator ? ' (' + m.operator + ')' : '') : ''
    };
    const se = sablon('TERT_EMAIL'), sw = sablon('TERT_WA');
    return { subiect: completeaza(se.subiect, v), email: completeaza(se.corp, v), wa: completeaza(sw.corp, v) };
  }
  function panouComanda() {
    return '<div class="comanda" data-comanda><div class="rez-cap"><b>Comandă scrisă</b><span class="mut mic">se completează din datele de mai sus</span></div>' +
      '<div class="rez-subiect"><input readonly data-out="subiect"><button type="button" class="btn mic" data-copy="subiect">Copiază subiectul</button></div>' +
      '<textarea readonly data-out="email" rows="8"></textarea><button type="button" class="btn mic primar" data-copy="email">Copiază emailul</button>' +
      '<textarea readonly data-out="wa" rows="6"></textarea><button type="button" class="btn mic verde" data-copy="wa">Copiază mesajul WhatsApp</button></div>';
  }
  /** Leagă panoul: genereaza() întoarce textele; laCopiere() rulează după fiecare copiere. */
  function legaComanda(panou, genereaza, laCopiere) {
    const q = function (s) { return panou.querySelector(s); };
    function actualizeaza() {
      const t = genereaza();
      q('[data-out="subiect"]').value = t.subiect; q('[data-out="email"]').value = t.email; q('[data-out="wa"]').value = t.wa;
    }
    panou.querySelectorAll('[data-copy]').forEach(function (b) {
      b.addEventListener('click', async function () {
        const k = b.dataset.copy;
        await copiaza(q('[data-out="' + k + '"]').value, k === 'subiect' ? 'Subiectul' : k === 'email' ? 'Emailul' : 'Mesajul WhatsApp');
        if (laCopiere && k !== 'subiect') laCopiere();
      });
    });
    actualizeaza();
    return actualizeaza;
  }

  function modalComandaTert(x) {
    const m = x.manevraId ? manevra(x.manevraId) : null;
    const corp = '<div data-cmd-tert class="grup"><div class="info"><b>' + esc(x.firma) + '</b> · cerut la ' + hhmm(x.tVerbal) +
      (m ? '<br>Pentru: ' + esc(m.tipText + ' ' + traseu(m)) : '') + (x.tScris ? '<br>Comandă scrisă marcată la ' + hhmm(x.tScris) : '') + '</div>' +
      '<div class="grid2"><label>Data și ora solicitată<input type="datetime-local" name="c_data" value="' + msInDtLocal(acum()) + '"></label>' +
      '<label>Detalii pentru firmă (opțional)<input name="c_detalii" maxlength="300"></label></div>' + panouComanda() + '</div>';
    deschideModal('Comandă scrisă – ' + x.firma, corp, [
      { text: 'Închide', cls: 'ghost' },
      {
        text: x.tScris ? 'Comanda e deja marcată' : 'Marchează comanda ca trimisă acum', cls: 'primar', fn: async function () {
          if (x.tScris) { inchideModal(); return; }
          await actiune('tertPas', { id: x.id, pas: 'SCRIS', versiune: x.versiune }, 'Comanda scrisă către ' + x.firma + ' a fost marcată.');
          inchideModal();
        }
      }
    ]);
    $('modal').classList.add('mare');
    const f = $('modalForm'), zona = f.querySelector('[data-cmd-tert]');
    const actualizeaza = legaComanda(zona.querySelector('[data-comanda]'), function () {
      return textComandaTert(x.firma, m, dtLocalInMs(f.elements.c_data.value), f.elements.c_detalii.value);
    });
    zona.addEventListener('input', function (e) { if (!e.target.closest('[data-out]')) actualizeaza(); });
  }

  /* ---------- Status navă ---------- */

  function modalStatusNava(n) {
    const corp = '<div class="info"><b>' + esc(n.nume) + '</b> · acum: ' + esc(ST_ET[n.status] || n.status) + '</div>' +
      '<label>Status nou<select name="status">' + optiuni(S.cfg.stariManuale.map(function (s) { return { v: s, t: ST_ET[s] || s }; }), n.status) + '</select></label>' +
      '<label>Durată estimată (min, opțional)<input type="number" name="durataEst" min="0" max="4320" step="5" inputmode="numeric"></label>' +
      '<label>Notă<input name="nota" maxlength="300" placeholder="ex. alimentare la Oil Terminal / voiaj Cernavodă, revine mâine"></label>';
    deschideModal('Status ' + n.nume, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Salvează', cls: 'primar', fn: async function (fd) {
          await actiune('setStatusNava', { navaId: n.id, status: fd.get('status'), durataEst: Number(fd.get('durataEst')) || null, nota: fd.get('nota'), versiune: n.versiune }, 'Status actualizat.');
          inchideModal();
        }
      }
    ]);
  }

  /* ---------- Delegare evenimente ---------- */

  $('app').addEventListener('click', function (e) {
    const b = e.target.closest('[data-act]');
    if (!b || S.mod !== 'DISP') return;
    if (!S.cfg) { toast('Configurația nu s-a încărcat încă. Reîncearcă.', 'err'); incarca(true); return; }
    const act = b.dataset.act;
    if (act === 'tertPas' || act === 'tertEdit' || act === 'tertComanda') {
      const x = tert(b.dataset.tert);
      if (!x) { toast('Solicitarea nu mai există în datele curente.', 'err'); incarca(false); return; }
      if (act === 'tertEdit') modalTertEdit(x);
      else if (act === 'tertComanda') asiguraMesaje().then(function () { modalComandaTert(x); }).catch(function (e) { toast(e.message, 'err'); });
      else modalTertPas(x, b.dataset.pas);
      return;
    }
    if (act === 'cart') { modalSchimbCart(b.dataset.nava); return; }
    if (act === 'statusNava') {
      const n = S.snap.nave.find(function (x) { return x.id === b.dataset.nava; });
      if (n) modalStatusNava(n);
      return;
    }
    if (act === 'motivAst') {
      const n = S.snap.nave.find(function (x) { return x.id === b.dataset.nava; });
      if (n) modalMotivAsteptare(n);
      return;
    }
    const m = manevra(b.dataset.id);
    if (!m) { toast('Manevra nu mai există în datele curente. Se reîmprospătează.', 'err'); incarca(false); return; }
    if (act === 'pas') modalPas(m, b.dataset.pas);
    else if (act === 'edit') modalManevra(m);
    else if (act === 'sub') modalSub(m);
    else if (act === 'cancel') modalAnulare(m);
    else if (act === 'vezi') modalDetalii(m, S.snap);
  });

  /* Conducerea vede detaliile manevrelor (doar citire); în registru, detaliile vin din datele registrului. */
  $('app').addEventListener('click', function (e) {
    const b = e.target.closest('[data-act="vezi"]');
    if (!b || S.mod === 'DISP') return;
    const m = manevra(b.dataset.id);
    if (m) modalDetalii(m, S.snap);
  });
  $('registru').addEventListener('click', function (e) {
    const b = e.target.closest('[data-act="vezi"]');
    if (!b || !S.reg) return;
    const m = S.reg.manevre.find(function (x) { return x.id === b.dataset.id; });
    if (m) modalDetalii(m, S.reg);
  });

  $('btnNou').addEventListener('click', function () {
    if (!S.cfg) { toast('Configurația nu s-a încărcat încă.', 'err'); return; }
    modalManevre();
  });

  /* ================= Pornire / autentificare ================= */

  function afiseazaLinkInvalid() {
    clearTimeout(S.pollTimer);
    $('app').hidden = false;
    $('app').innerHTML = '<section class="dece rosu"><div class="principal">Link de vizualizare invalid sau expirat.</div><div>Solicitați un link nou dispeceratului.</div></section>';
    lsDel('ml_k');
  }

  function pornesteMod(mod) {
    S.mod = mod;
    $('login').hidden = true;
    $('app').hidden = false;
    $('mod').textContent = mod === 'DISP' ? 'Dispecer · ' + (S.user ? S.user.nume : '') : 'Vizualizare';
    $('btnLogout').hidden = mod !== 'DISP';
    $('btnNou').hidden = mod !== 'DISP';
    $('btnTert').hidden = mod !== 'DISP';
    $('vederi').hidden = false;
    arataVedere(S.vedere || 'live');
    document.querySelectorAll('#btnMesaje, [data-mesaje]').forEach(function (b) { b.hidden = mod !== 'DISP'; });
    incarca(true).then(programeaza);
  }

  function arataLogin(mesaj) {
    clearTimeout(S.pollTimer);
    S.mod = null;
    $('app').hidden = true;
    $('registru').hidden = true;
    $('vederi').hidden = true;
    S.reg = null; S.vedere = 'live';
    $('login').hidden = false;
    $('btnLogout').hidden = true;
    document.querySelectorAll('#btnMesaje, [data-mesaje]').forEach(function (b) { b.hidden = true; });
    $('mod').textContent = '';
    $('live').className = 'live';
    $('liveTxt').textContent = '';
    $('offline').hidden = true;
    const err = $('loginErr');
    err.hidden = !mesaj;
    err.textContent = mesaj || '';
  }

  function iesire(mesaj) {
    if (S.s) { const s = S.s; fetch(C.API, { method: 'POST', body: JSON.stringify({ a: 'logout', s: s }) }).catch(function () { }); }
    S.s = null; S.user = null; S.snap = null;
    lsDel('ml_s'); lsDel('ml_user');
    inchideModal();
    arataLogin(mesaj);
  }

  $('btnLogout').addEventListener('click', function () { iesire(); });
  /** Firmele și șabloanele vin printr-o cerere separată, doar pentru dispeceri; eroarea serverului e afișată ca atare. */
  async function asiguraMesaje() {
    if (!S.cfg || !S.snap) throw new Error('Datele nu s-au încărcat încă.');
    if (S.cfg.mesaje && S.cfg.mesaje.sabloane && Object.keys(S.cfg.mesaje.sabloane).length) return;
    const j = await apiGet({ a: 'mesaje', s: S.s });
    if (!j.ok) {
      if (j.cod === 'AUTH') { iesire(j.eroare); throw new Error(j.eroare); }
      if (/Acțiune necunoscută/.test(j.eroare || '')) throw new Error('Backend-ul rulează o versiune veche: înlocuiește Api.gs, apoi Deploy → Manage deployments → Edit → New version.');
      throw new Error(j.eroare || 'Firmele și șabloanele nu pot fi citite.');
    }
    if (!j.sabloane || !Object.keys(j.sabloane).length) throw new Error('Foaia CFG_Sabloane e goală: rulează ⚓ Manevre Live → Setup în spreadsheet.');
    S.cfg.mesaje = { firme: j.firme || [], sabloane: j.sabloane };
  }
  async function deschideMesaje() {
    try { await asiguraMesaje(); modalMesaje(); } catch (e) { toast(e.message, 'err'); }
  }
  document.querySelectorAll('#btnMesaje, [data-mesaje]').forEach(function (b) { b.addEventListener('click', deschideMesaje); });
  $('btnTert').addEventListener('click', async function () {
    try { await asiguraMesaje(); modalTertNou(); } catch (e) { toast(e.message, 'err'); }
  });

  $('formLogin').addEventListener('submit', async function (e) {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button');
    btn.disabled = true;
    $('loginErr').hidden = true;
    try {
      const r = await fetch(C.API, { method: 'POST', body: JSON.stringify({ a: 'login', u: f.elements.u.value, p: f.elements.p.value }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.eroare);
      S.s = j.s;
      S.user = { u: j.u, nume: j.nume, rol: j.rol };
      lsSet('ml_s', j.s);
      lsSet('ml_user', JSON.stringify(S.user));
      f.elements.p.value = '';
      // „#login” forțează ecranul de autentificare; după login nu mai trebuie să rămână în adresă (altfel orice reîncărcare te scoate)
      if (location.hash === '#login') history.replaceState(null, '', location.pathname + location.search);
      pornesteMod('DISP');
    } catch (err) {
      $('loginErr').textContent = err.message || 'Eroare de conectare.';
      $('loginErr').hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  /** Reîncărcare care ocolește cache-ul paginii (o adresă nouă nu poate fi servită din cache). */
  function reincarcaFortat() { location.replace(location.pathname + '?r=' + Date.now() + (location.hash === '#login' ? '' : location.hash)); }

  function bandaActualizare(text) {
    const b = $('actualizare');
    b.innerHTML = esc(text) + ' <button type="button" class="btn mic primar" id="btnActualizeaza">Reîncarcă acum</button>';
    b.hidden = false;
    $('btnActualizeaza').addEventListener('click', reincarcaFortat);
  }

  /** GitHub Pages ține fișierele în cache ~10 min: o pagină cu fișiere din versiuni diferite trebuie reîncărcată. */
  function verificaVersiune() {
    const meta = document.querySelector('meta[name="ml-versiune"]');
    const vPagina = meta ? meta.content : '(lipsă)';
    if (vPagina === VERSIUNE) return true;
    bandaActualizare('Pagina are fișiere din versiuni diferite (pagină ' + vPagina + ', aplicație ' + VERSIUNE + ').');
    return false;
  }

  /**
   * Un tab deschis de mult (sau restaurat de browser) rulează versiunea încărcată atunci.
   * Verificăm periodic versiunea publicată, fără cache, și anunțăm dacă e mai nouă.
   */
  let ultimaVerificare = 0;
  async function verificaActualizare() {
    if (Date.now() - ultimaVerificare < 60000) return;
    ultimaVerificare = Date.now();
    try {
      const r = await fetch(location.pathname + '?nv=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return;
      const m = (await r.text()).match(/name="ml-versiune" content="([^"]+)"/);
      if (m && m[1] !== VERSIUNE) bandaActualizare('Este disponibilă o versiune nouă a platformei (' + m[1] + ').');
    } catch (e) { /* fără rețea: se reîncearcă la următoarea verificare */ }
  }

  function init() {
    setInterval(tick, 1000);
    if (!verificaVersiune()) return;
    legaRegistru();
    setInterval(verificaActualizare, 5 * 60000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') verificaActualizare(); });
    verificaActualizare();
    tick();
    if (!C.API || C.API.indexOf('PUNE_AICI') >= 0) {
      arataLogin('Platforma nu este configurată: completează adresa API în config.js.');
      return;
    }
    const params = new URLSearchParams(location.search);
    if (params.has('r') && !params.has('k')) history.replaceState(null, '', location.pathname + location.hash);
    const k = params.get('k');
    if (k) {
      lsSet('ml_k', k);
      S.k = k;
      history.replaceState(null, '', location.pathname + location.hash); // tokenul nu rămâne în bara de adrese
    }
    if (location.hash === '#login') { arataLogin(); return; }
    const s = lsGet('ml_s');
    if (s) {
      S.s = s;
      try { S.user = JSON.parse(lsGet('ml_user') || 'null'); } catch (e) { S.user = null; }
      pornesteMod('DISP');
      return;
    }
    S.k = S.k || lsGet('ml_k');
    if (S.k) { pornesteMod('VIEW'); return; }
    arataLogin();
  }

  init();
})();
