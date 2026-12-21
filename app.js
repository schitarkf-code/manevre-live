/* Manevre Live — frontend (GitHub Pages)
 * Mod CONDUCERE: ?k=<token> (read-only, refresh la 60 s)
 * Mod DISPECER: autentificare username + PIN (refresh la 20 s + imediat după fiecare acțiune)
 * Forțare ecran de login pe un dispozitiv care are deja linkul conducerii: adaugă #login la adresă.
 */
(function () {
  'use strict';

  const C = window.ML_CONFIG || {};
  /** Trebuie să fie identică cu <meta name="ml-versiune"> din index.html și cu ?v= de la fișiere. */
  const VERSIUNE = '2026-12-20.2';
  const $ = function (id) { return document.getElementById(id); };

  const ST_ET = {
    DISPONIBIL: 'Disponibil', IN_MANEVRA: 'În manevră', FORMARE_CONVOI: 'Formare convoi',
    MUTARE_MACARA: 'Mutare macara', TIMP_MORT: 'Timp mort', DEFECTIUNE: 'Defecțiune',
    ALIMENTARE: 'Alimentare', VOIAJ_CANAL: 'Voiaj canal', NEOPERATIV: 'Neoperativ'
  };
  const ST_INDISP = ['DEFECTIUNE', 'VOIAJ_CANAL', 'NEOPERATIV'];
  const ST_MANEVRA_NAVA = ['IN_MANEVRA', 'FORMARE_CONVOI', 'MUTARE_MACARA'];
  const CAT_ET = { ACTIV: 'Activ', PASIV: 'Pasiv', NEPROG: 'Neprogramat' };
  const SURSA_ET = { TELEFON: 'Telefon', WHATSAPP: 'WhatsApp', EMAIL: 'Email', STATIE: 'Stație', VERBAL: 'Verbal' };
  const MAN_ET = { SOLICITAT: 'În așteptare', IN_CURS: 'În curs', ACOSTAT: 'Acostat', FINALIZAT: 'Finalizat', ANULAT: 'Anulat' };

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

  /* ================= Analiză („DE CE?”) ================= */

  function analiza() {
    const sn = S.snap, t = acum();
    const inTura = sn.nave.filter(function (n) { return n.activTura; });
    const indisp = inTura.filter(function (n) { return ST_INDISP.indexOf(n.status) >= 0; });
    const capac = inTura.filter(function (n) { return ST_INDISP.indexOf(n.status) < 0; });
    const libere = capac.filter(function (n) { return n.status === 'DISPONIBIL'; });
    const ocupate = capac.filter(function (n) { return n.status !== 'DISPONIBIL'; });
    const coada = sn.manevre.filter(function (m) { return m.status === 'SOLICITAT'; })
      .sort(function (a, b) { return a.t0 - b.t0; });
    const timpMortLive = capac.filter(function (n) { return n.status === 'TIMP_MORT' && n.tStart; });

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
        if (n.status === 'TIMP_MORT') {
          linii.push(nume + ' – acostat la ' + (m ? m.dana : n.locatie) + ' de ' + durata(t - n.tStart) + ', încă nedeclarat liber');
          return;
        }
        let s = (m ? m.tipText + ' ' + traseu(m) + (m.convoi ? ' (cv. ' + m.convoi + ')' : '') : ST_ET[n.status]);
        s += grup.length > 1 ? ' blochează ' + grup.length + ' nave (' + nume + ')' : ' – ' + nume;
        if (n.tStart && n.durataEst) {
          const sf = n.tStart + n.durataEst * 60000;
          s += sf > t ? ', liber estimat ' + hhmm(sf) : ', depășit cu ' + durata(t - sf);
          if (sf > t && (!urmatoareaLibera || sf < urmatoareaLibera)) urmatoareaLibera = sf;
        }
        linii.push(s);
      } else {
        let s = n.nume + ' – ' + ST_ET[n.status].toLowerCase() + (n.nota ? ' (' + n.nota + ')' : '');
        if (n.tStart && n.durataEst) {
          const sf = n.tStart + n.durataEst * 60000;
          s += sf > t ? ', liber estimat ' + hhmm(sf) : '';
          if (sf > t && (!urmatoareaLibera || sf < urmatoareaLibera)) urmatoareaLibera = sf;
        }
        linii.push(s);
      }
    });
    indisp.forEach(function (n) {
      linii.push(n.nume + ' – ' + ST_ET[n.status].toLowerCase() + (n.nota ? ' (' + n.nota + ')' : '') + ', scoasă din capacitatea turei');
    });
    liniiTerti().forEach(function (l) { linii.push(l); });
    if (coada.length) {
      const v = coada[0];
      const neprog = coada.filter(function (m) { return m.categorie === 'NEPROG'; }).length;
      linii.push(coada.length + ' ' + pl(coada.length, 'solicitare', 'solicitări') + ' în coadă' +
        (neprog ? ' (' + neprog + ' ' + pl(neprog, 'neprogramată', 'neprogramate') + ')' : '') +
        ', cea mai veche: ' + durata(t - v.t0) + ' (' + v.dana + (v.operator ? ' – ' + v.operator : '') + ')');
    }

    let nivel, principal;
    if (!capac.length) {
      nivel = 'rosu'; principal = 'Nicio navă de manevră operativă în tură.';
    } else if (!libere.length) {
      nivel = 'rosu';
      principal = 'Flotă ocupată ' + ocupate.length + '/' + capac.length + '.' + (urmatoareaLibera ? ' Următoarea navă liberă estimat la ' + hhmm(urmatoareaLibera) + '.' : '');
    } else if (coada.length) {
      nivel = 'galben';
      principal = libere.length + ' ' + pl(libere.length, 'navă disponibilă', 'nave disponibile') + ', ' +
        coada.length + ' ' + pl(coada.length, 'solicitare', 'solicitări') + ' în așteptare.';
    } else {
      nivel = 'verde';
      principal = 'Flotă: ' + libere.length + '/' + capac.length + ' disponibile. Fără solicitări în așteptare.';
    }
    return { nivel: nivel, principal: principal, linii: linii, inTura: inTura, capac: capac, libere: libere, ocupate: ocupate, indisp: indisp, coada: coada, timpMortLive: timpMortLive };
  }

  /* ================= Randare ================= */

  function randeaza() {
    const sn = S.snap;
    $('tura').textContent = 'Tura ' + (sn.tura.cod === 'Z' ? 'ZI' : 'NOAPTE') + ' · ' + hhmm(sn.tura.start) + '–' + hhmm(sn.tura.end) + ' · ' + fmtData.format(new Date(sn.tura.start));
    randeazaRezumat();
    randeazaFlota();
    randeazaLinie();
    randeazaFronturi();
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
    const ceaMaiVeche = a.coada.length ? t - a.coada[0].t0 : null;
    // timp mort în desfășurare, numărat o singură dată per manevră (mutarea macaralei ține 2 nave)
    const mortPeManevra = {};
    a.timpMortLive.forEach(function (n) { mortPeManevra[n.manevraId || n.id] = t - n.tStart; });
    const mortLiveMs = Object.keys(mortPeManevra).reduce(function (s, k) { return s + mortPeManevra[k]; }, 0);
    const mortTotalMin = (k.timpMortFinalizatMin || 0) + Math.round(mortLiveMs / 60000);
    const mortLiveMax = a.timpMortLive.reduce(function (mx, n) { return Math.max(mx, t - n.tStart); }, 0);
    const inCurs = sn.manevre.filter(function (m) { return m.status === 'IN_CURS' || m.status === 'ACOSTAT'; }).length;
    const anulate = sn.manevre.filter(function (m) { return m.status === 'ANULAT'; }).length;
    const prag = function (min) { return min * 60000; };

    const kpis = [
      {
        et: 'Nave ocupate', val: a.ocupate.length + '/' + a.capac.length,
        det: a.libere.length + ' ' + pl(a.libere.length, 'disponibilă', 'disponibile') + (a.indisp.length ? ' · ' + a.indisp.length + ' ' + pl(a.indisp.length, 'indisponibilă', 'indisponibile') : '') + ' · tură: ' + nImp + ' IMP' + (nRem ? ' + ' + nRem + ' REM' : ''),
        cls: !a.capac.length || !a.libere.length ? 'rosu' : 'verde'
      },
      {
        et: 'Coadă solicitări', val: String(a.coada.length),
        det: ceaMaiVeche !== null ? 'cea mai veche: ' + durata(ceaMaiVeche) : 'fără așteptări',
        cls: ceaMaiVeche !== null && ceaMaiVeche > prag(C.PRAG_COADA_MIN || 60) ? 'rosu' : (a.coada.length ? 'galben' : 'verde')
      },
      {
        et: 'Așteptare medie front', val: k.asteptareMedieMin === null ? '—' : durata(k.asteptareMedieMin * 60000),
        det: 'T1−T0, manevre începute în tură',
        cls: k.asteptareMedieMin === null ? '' : (k.asteptareMedieMin > (C.PRAG_ASTEPTARE_MIN || 60) ? 'rosu' : 'verde')
      },
      {
        et: 'Timp mort raportare', val: durata(mortTotalMin * 60000),
        det: a.timpMortLive.length ? a.timpMortLive.length + ' ' + pl(a.timpMortLive.length, 'navă', 'nave') + ' acostate, nedeclarate libere' : 'T3−T2, cumulat în tură',
        cls: mortLiveMax > prag(C.PRAG_TIMP_MORT_MIN || 15) ? 'rosu' : (mortTotalMin > 0 ? 'galben' : 'verde')
      },
      {
        et: 'Manevre finalizate', val: String(k.manevreFinalizate),
        det: inCurs + ' în curs' + (anulate ? ' · ' + anulate + ' ' + pl(anulate, 'anulată', 'anulate') : ''), cls: ''
      }
    ];
    $('kpis').innerHTML = kpis.map(function (x) {
      return '<div class="kpi ' + x.cls + '"><div class="et">' + esc(x.et) + '</div><div class="val">' + esc(x.val) + '</div><div class="det">' + esc(x.det) + '</div></div>';
    }).join('');
    $('capFlota').textContent = a.inTura.length + ' nave planificate în tură · ' + a.libere.length + ' ' + pl(a.libere.length, 'disponibilă', 'disponibile');
  }

  function randeazaFlota() {
    const disp = S.mod === 'DISP';
    $('flota').innerHTML = S.snap.nave.map(function (n) {
      const m = n.manevraId ? manevra(n.manevraId) : null;
      let ce = '';
      if (m) {
        const urm = copilul(m);
        ce = '<div class="ce"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m)) + (m.operator ? ' – ' + esc(m.operator) : '') +
          (urm ? '<br><span class="leg">＋ apoi: ' + esc(urm.tipText + ' ' + traseu(urm)) + '</span>' : '') +
          (m.convoi ? ' · cv. ' + esc(m.convoi) : '') + (m.barje ? '<br><span class="mut">' + esc(m.barje) + '</span>' : '') + '</div>';
      } else if (n.nota) {
        ce = '<div class="ce">' + esc(n.nota) + '</div>';
      } else if (n.locatie && n.status === 'DISPONIBIL') {
        ce = '<div class="ce mut">Ultima poziție: ' + esc(n.locatie) + '</div>';
      }
      let cronHtml = '';
      if (n.tStart && n.status !== 'DISPONIBIL') {
        let est = '';
        if (n.status === 'TIMP_MORT') est = 'acostat la ' + hhmm(n.tStart) + ' · nedeclarat liber';
        else if (n.durataEst) est = 'est. ' + durata(n.durataEst * 60000) + ' · liber ~' + hhmm(n.tStart + n.durataEst * 60000);
        else est = 'din ' + hhmm(n.tStart);
        cronHtml = '<div class="cron"><span class="t" data-t0="' + n.tStart + '"></span><span class="est">' + esc(est) + '</span></div>' +
          (n.durataEst ? '<div class="bara"><i data-bar-start="' + n.tStart + '" data-bar-dur="' + n.durataEst + '"></i></div>' : '');
      } else if (n.status === 'DISPONIBIL' && n.tStart) {
        cronHtml = '<div class="cron"><span class="est">liberă din ' + hhmm(n.tStart) + '</span></div>';
      }
      let act = '';
      if (disp) {
        if (m && m.status === 'IN_CURS' && ST_MANEVRA_NAVA.indexOf(n.status) >= 0) act = '<button class="btn mic primar" data-act="T2" data-id="' + esc(m.id) + '">Acostat (T2)</button>';
        else if (m && m.status === 'ACOSTAT') act = '<button class="btn mic mov" data-act="T3" data-id="' + esc(m.id) + '">Declarat liber (T3)</button>';
        if (!n.manevraId) act += '<button class="btn mic" data-act="statusNava" data-nava="' + esc(n.id) + '">Schimbă status</button>';
      }
      const cdt = '<div class="cdt">Cdt. <b>' + esc(n.comandant || '—') + '</b>' +
        (disp ? ' <button type="button" class="btn-link" data-act="cart" data-nava="' + esc(n.id) + '">schimb cart</button>' : '') + '</div>';
      return '<article class="nava st-' + esc(n.status) + (n.activTura ? '' : ' off') + '" data-nava-card="' + esc(n.id) + '" data-status="' + esc(n.status) + '">' +
        '<div class="cap"><div><div class="nume">' + esc(n.nume) + '</div><div class="prop">' + esc(n.tip + (n.proprietar ? ' · ' + n.proprietar : '')) + (n.activTura ? '' : ' · în afara turei') + '</div></div>' +
        '<span class="badge st-' + esc(n.status) + '">' + esc(ST_ET[n.status] || n.status) + '</span></div>' +
        cdt + ce + cronHtml + (act ? '<div class="actiuni">' + act + '</div>' : '') + '</article>';
    }).join('') + (S.snap.terti || []).filter(function (x) { return x.status === 'ACCEPTAT' || x.status === 'ACTIV'; }).map(cardTert).join('');
  }

  function randeazaFronturi() {
    const disp = S.mod === 'DISP';
    const pr = S.snap.prioritati || {};
    ['ACTIV', 'PASIV', 'NEPROG'].forEach(function (cat) {
      const lista = S.snap.manevre.filter(function (m) { return m.status === 'SOLICITAT' && m.categorie === cat; })
        .sort(function (a, b) { return (a.prioritate - b.prioritate) || (a.t0 - b.t0); });
      $('n' + cat).textContent = lista.length;
      $('l' + cat).innerHTML = lista.length ? lista.map(function (m) {
        const det = [m.operator, m.marfa, m.barje].filter(Boolean).map(esc).join(' · ');
        const c = copilul(m), p = parintele(m), blocat = asteaptaParintele(m);
        return '<div class="sol' + (m.legataDe ? ' sol-legata' : '') + '">' +
          '<div class="r1"><span class="dana">' + esc(traseu(m)) + '</span><span class="varsta" data-t0="' + m.t0 + '" data-prag="' + (C.PRAG_COADA_MIN || 60) + '"></span></div>' +
          '<div><span class="prio p' + m.prioritate + '">' + esc(pr[m.prioritate] || ('P' + m.prioritate)) + '</span> ' + esc(m.tipText) +
          (m.convoi ? ' · cv. ' + esc(m.convoi) : '') + (m.impingatorLinie ? ' · ' + esc(m.impingatorLinie) : '') + (m.corectat ? ' <span class="corectat" title="Oră corectată manual">corectat</span>' : '') + '</div>' +
          (det ? '<div class="det">' + det + '</div>' : '') +
          '<div class="det">solicitat ' + hhmm(m.t0) + (m.sursa ? ' · ' + esc(SURSA_ET[m.sursa] || m.sursa) : '') +
          (m.tOrientativ ? ' · orientativ ' + hhmm(m.tOrientativ) : '') + '</div>' +
          (p ? '<div class="leg">↳ legată de ' + esc(p.tipText + ' ' + traseu(p)) + (blocat ? ' — pornește automat la acostarea ei' : '') + '</div>' : '') +
          (c ? '<div class="leg">＋ apoi, aceeași navă: ' + esc(c.tipText + ' ' + traseu(c)) + '</div>' : '') +
          (m.motivText ? '<div class="motiv">⚠ ' + esc(m.motivText) + '</div>' : '') +
          (m.nota ? '<div class="det">' + esc(m.nota) + '</div>' : '') +
          (disp ? '<div class="actiuni">' +
            (blocat ? '' : '<button class="btn mic verde" data-act="T1" data-id="' + esc(m.id) + '">Pornește (T1)</button>') +
            '<button class="btn mic" data-act="edit" data-id="' + esc(m.id) + '">Editează</button>' +
            '<button class="btn mic rosu" data-act="cancel" data-id="' + esc(m.id) + '">Anulează</button></div>' : '') +
          '</div>';
      }).join('') : '<div class="gol">—</div>';
    });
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
      const st = card.dataset.status;
      let galben = false, depasit = false;
      if (bar) {
        const r = (t - Number(bar.dataset.barStart)) / (Number(bar.dataset.barDur) * 60000);
        bar.style.width = Math.min(100, Math.max(2, r * 100)) + '%';
        depasit = r >= 1; galben = !depasit && r >= 0.8;
      }
      if (st === 'TIMP_MORT') {
        const t0el = card.querySelector('[data-t0]');
        depasit = !!t0el && t - Number(t0el.dataset.t0) > (C.PRAG_TIMP_MORT_MIN || 15) * 60000;
      }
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

  /* ---------- Solicitare nouă ---------- */

  function modalSolicitare() {
    const tip0 = S.cfg.tipuri[0];
    const tipLegat0 = (S.cfg.tipuri.find(function (t) { return t.cod === 'SCOS_GOL'; }) || tip0).cod;
    const corp = panouSituatie() +
      '<label>Categorie front</label>' + segmentCategorii('ACTIV') +
      '<div class="grid2"><label>Poziție inițială (de unde)<input name="pozitieInitiala" maxlength="60" placeholder="ex. KE B22-c, RKF, D80"></label>' +
      '<label>Dana destinație *<input name="dana" list="dlDane" maxlength="40" required autocomplete="off"></label></div>' +
      '<div class="grid2"><label>Operator<span class="mut mic"> (propus după dană)</span>' + htmlOperator('operator', '') + '</label>' +
      '<label>Tip manevră<select name="tip">' + optTipuri(tip0 && tip0.cod) + '</select></label></div>' +
      '<div class="grid2"><label>Prioritate<select name="prioritate">' + optPrioritati(tip0 && tip0.prioritate) + '</select></label>' +
      '<label data-doar="FORM_CV" hidden>Nr. convoi<input name="convoiNr" maxlength="20"></label></div>' +
      '<label>Împingător de linie <span class="mut mic">(dacă e cazul — din lista celor aflate în port)</span><input name="impingatorLinie" list="dlLinie" maxlength="60" autocomplete="off"></label>' +
      '<div class="grid2"><label>Marfă<input name="marfa" list="dlMarfa" maxlength="60"></label>' +
      '<label>Barje<input name="barje" maxlength="200" placeholder="ex. 11578, 20068"></label></div>' +
      '<div class="grid2"><label>Sursa solicitării<select name="sursa">' + optiuni(S.cfg.surse.map(function (s) { return { v: s, t: SURSA_ET[s] || s }; }), 'TELEFON') + '</select></label>' +
      '<label data-doar-cat="PASIV" hidden>Ora orientativă<input type="datetime-local" name="tOrientativ"></label></div>' +
      blocOra('Ora solicitării (T0)') +
      blocMotive('ATRIBUIRE') +
      '<label>Notă<textarea name="nota" maxlength="500"></textarea></label>' +
      '<div class="legata"><label class="bifa"><input type="checkbox" data-leg-on> <b>Manevră legată</b> — după acostare, aceeași navă preia o barjă de la dana de destinație</label>' +
      '<div data-leg hidden class="legata-corp">' +
      '<label data-leg-sug-wrap hidden>Barje terminate la această dană (din Situație)<select data-leg-sug></select></label>' +
      '<div class="grid2"><label>Tip manevră legată<select name="l_tip">' + optTipuri(tipLegat0) + '</select></label>' +
      '<label>Dana destinație *<input name="l_dana" list="dlDane" maxlength="40" autocomplete="off"></label></div>' +
      '<div class="grid2"><label>Operator' + htmlOperator('l_operator', '') + '</label>' +
      '<label>Barje<input name="l_barje" maxlength="200"></label></div>' +
      '<div class="grid2"><label>Marfă<input name="l_marfa" maxlength="60"></label>' +
      '<label>Notă<input name="l_nota" maxlength="500"></label></div>' +
      '<p class="mut mic">Pornește automat la ora acostării (T2) primei manevre, cu aceeași navă, fără timp mort între ele: așteptarea ei reflectă direct durata primei manevre.</p>' +
      '</div></div>' +
      LEGENDA + datalistDane('dlDane') + datalist('dlMarfa', 'marfa') +
      '<datalist id="dlLinie">' + listaLinie().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>';

    let citesteMotive = function () { return []; };
    deschideModal('Solicitare nouă (T0)', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Înregistrează', cls: 'primar', fn: async function (fd) {
          const f = $('modalForm');
          const dana = String(fd.get('dana') || '').trim();
          if (!dana) throw new Error('Dana de destinație este obligatorie.');
          const ora = citesteOra(f);
          const op = function (v) { v = String(v || ''); return v === '__ALT__' ? '' : v; };
          const d = {
            categorie: fd.get('categorie'), pozitieInitiala: fd.get('pozitieInitiala'), dana: dana, operator: op(fd.get('operator')),
            tip: fd.get('tip'), prioritate: Number(fd.get('prioritate')), convoiNr: fd.get('tip') === 'FORM_CV' ? fd.get('convoiNr') : '',
            impingatorLinie: fd.get('impingatorLinie'),
            marfa: fd.get('marfa'), barje: fd.get('barje'), sursa: fd.get('sursa'),
            tOrientativ: fd.get('categorie') === 'PASIV' ? dtLocalInMs(fd.get('tOrientativ')) : null,
            motive: citesteMotive(), nota: fd.get('nota')
          };
          if (ora.t) { d.t0 = ora.t; if (ora.motivCorectie) d.motivCorectie = ora.motivCorectie; }
          if (f.querySelector('[data-leg-on]').checked) {
            const lDana = String(fd.get('l_dana') || '').trim();
            if (!lDana) throw new Error('Manevra legată: completează dana de destinație.');
            d.legata = { tip: fd.get('l_tip'), dana: lDana, operator: op(fd.get('l_operator')), barje: fd.get('l_barje'), marfa: fd.get('l_marfa'), nota: fd.get('l_nota') };
          }
          await actiune('newManevra', d, d.legata ? 'Solicitare înregistrată, cu manevra legată.' : 'Solicitare înregistrată.');
          inchideModal();
        }
      }
    ]);
    const f = $('modalForm');
    const sync = function () {
      const tip = f.elements.tip.value;
      f.querySelector('[data-doar="FORM_CV"]').hidden = tip !== 'FORM_CV';
      f.querySelector('[data-doar-cat="PASIV"]').hidden = f.elements.categorie.value !== 'PASIV';
    };
    f.elements.tip.addEventListener('change', function () {
      const t = S.cfg.tipuri.find(function (x) { return x.cod === f.elements.tip.value; });
      if (t) f.elements.prioritate.value = String(t.prioritate);
      sync();
    });
    f.querySelectorAll('input[name=categorie]').forEach(function (r) { r.addEventListener('change', sync); });
    sync();
    urmaresteManual(f, ['pozitieInitiala', 'dana', 'operator', 'marfa', 'barje', 'nota', 'convoiNr', 'impingatorLinie', 'l_dana', 'l_operator', 'l_barje', 'l_marfa']);
    legaOperator(f.elements.operator);
    legaOperator(f.elements.l_operator);
    legaOra(f);
    citesteMotive = legaMotive(f.querySelector('[data-motive-bloc="ATRIBUIRE"]'), []);

    // Dana destinație → operator propus (sugestie modificabilă)
    const propuneOperator = function (campDana, campOp) {
      const op = operatorPentruDana(f.elements[campDana].value);
      if (op) seteazaOperator(f.elements[campOp], op);
      else if (f.elements[campOp].dataset.auto === '1') { f.elements[campOp].value = ''; f.elements[campOp].dataset.auto = ''; }
    };
    f.elements.dana.addEventListener('input', function () { propuneOperator('dana', 'operator'); actualizeazaSugestiiLegata(); });
    f.elements.l_dana.addEventListener('input', function () { propuneOperator('l_dana', 'l_operator'); });

    // Manevra legată
    const legCorp = f.querySelector('[data-leg]');
    f.querySelector('[data-leg-on]').addEventListener('change', function (e) {
      legCorp.hidden = !e.target.checked;
      if (e.target.checked) actualizeazaSugestiiLegata();
    });
    function actualizeazaSugestiiLegata() {
      const sel = f.querySelector('[data-leg-sug]');
      const dana = f.elements.dana.value;
      const sug = [];
      if (S.sit && dana) {
        S.sit.sectiuni.forEach(function (sc, si) {
          if (sc.cod !== 'SUB_DESC' && sc.cod !== 'SUB_INC') return;
          sc.barje.forEach(function (b, bi) { if (aceeasiDana(b.pozitie, dana)) sug.push({ id: si + ':' + bi, s: sc, b: b }); });
        });
      }
      sel.innerHTML = '<option value="">— alege barja de preluat —</option>' + sug.map(function (x) {
        return '<option value="' + x.id + '">' + esc(x.b.barja + ' · ' + x.s.nume + ' · ' + (x.b.info || x.b.sort)) + '</option>';
      }).join('');
      f.querySelector('[data-leg-sug-wrap]').hidden = !sug.length;
    }
    f.querySelector('[data-leg-sug]').addEventListener('change', function (e) {
      if (!e.target.value) return;
      const p = e.target.value.split(':');
      const sc = S.sit.sectiuni[Number(p[0])], b = sc.barje[Number(p[1])];
      auto(f.elements.l_barje, b.barja);
      auto(f.elements.l_marfa, sc.cod === 'SUB_DESC' ? 'GOL' : b.sort);
      if (sc.tipSugerat && S.cfg.tipuri.some(function (t) { return t.cod === sc.tipSugerat; })) f.elements.l_tip.value = sc.tipSugerat;
    });

    legaSituatie(f, function () {
      // după încărcarea Situației: liste complete de dane și operatori
      const dl = f.querySelector('#dlDane');
      if (dl) dl.outerHTML = datalistDane('dlDane');
      const dll = f.querySelector('#dlLinie');
      if (dll) dll.innerHTML = listaLinie().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('');
      reumpleOperator(f.elements.operator);
      reumpleOperator(f.elements.l_operator);
      propuneOperator('dana', 'operator');
      actualizeazaSugestiiLegata();
    });
  }

  /* ---------- Situația dispecer: preluare în formularul de solicitare ---------- */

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

  function panouSituatie() {
    return '<details class="sit" open><summary>Preia din Situația dispecer <span class="mut" data-sit-stare>· se încarcă…</span></summary>' +
      '<div class="sit-bara"><input type="search" data-sit-cauta placeholder="Caută barjă, marfă, dană, poziție…" autocomplete="off">' +
      '<select data-sit-sect><option value="">Toate secțiunile</option></select>' +
      '<button type="button" class="btn mic" data-sit-refresh title="Recitește acum din SitManevre">↻</button></div>' +
      '<div class="sit-lista" data-sit-lista></div>' +
      '<label data-sit-conv hidden>Convoi din Situație<select data-sit-convsel></select></label>' +
      '<label data-sit-mp hidden>Macara plutitoare (TTS Operator)<select data-sit-mpsel></select></label>' +
      '<div class="mut mic" data-sit-ales></div></details>';
  }

  function distincte(lista) { return Array.from(new Set(lista.filter(Boolean))); }

  /** Selecția din Situație completează: poziția inițială, barjele, marfa, tipul propus. Dana de destinație o alege dispecerul. */
  function legaSituatie(f, dupaIncarcare) {
    const q = function (sel) { return f.querySelector(sel); };
    const alese = new Map();
    f.elements.tip.addEventListener('change', function (e) {
      if (e.isTrusted) f.elements.tip.dataset.manual = '1';
      vizibilitate();
    });

    function vizibilitate() {
      const tip = f.elements.tip.value;
      q('[data-sit-conv]').hidden = tip !== 'FORM_CV' || !S.sit || !S.sit.convoaie.length;
      q('[data-sit-mp]').hidden = tip !== 'MUT_MP' || !S.sit || !S.sit.macarale.length;
      q('[data-sit-lista]').hidden = tip === 'MUT_MP';
      q('.sit-bara').hidden = tip === 'MUT_MP';
    }

    function lista() {
      const sit = S.sit;
      if (!sit) return;
      const txt = q('[data-sit-cauta]').value.trim().toUpperCase();
      const sect = q('[data-sit-sect]').value;
      const rez = [];
      sit.sectiuni.forEach(function (sc, si) {
        if (sect && sc.cod !== sect) return;
        sc.barje.forEach(function (b, bi) {
          const id = si + ':' + bi;
          const text = [b.barja, b.cheie, b.info, b.pozitie, b.tipUnitate, b.capace, sc.nume].join(' ').toUpperCase();
          if (txt && text.indexOf(txt) < 0 && !alese.has(id)) return;
          rez.push({ id: id, s: sc, b: b });
        });
      });
      rez.sort(function (a, b) { return (alese.has(b.id) ? 1 : 0) - (alese.has(a.id) ? 1 : 0); });
      const MAX = 80;
      q('[data-sit-lista]').innerHTML = rez.length ? rez.slice(0, MAX).map(function (x) {
        const det = [x.b.tipUnitate, x.b.sort, x.b.cantitate, x.b.regim, x.b.client ? 'cl. ' + x.b.client : '',
          x.b.pozitie ? '@ ' + x.b.pozitie : '', x.b.capace].filter(Boolean).join(' · ');
        return '<label class="sit-rand" title="' + esc(x.b.info) + '"><input type="checkbox" data-sit-id="' + x.id + '"' + (alese.has(x.id) ? ' checked' : '') + '>' +
          '<span class="sit-b">' + esc(x.b.barja) + '</span><span class="sit-s">' + esc(x.s.nume) + '</span>' +
          '<span class="sit-d">' + esc(det || x.b.info) + '</span></label>';
      }).join('') + (rez.length > MAX ? '<div class="gol">… încă ' + (rez.length - MAX) + ' rezultate — restrânge căutarea.</div>' : '')
        : '<div class="gol">Nicio barjă găsită.</div>';
    }

    function aplica() {
      const v = Array.from(alese.values());
      const poz = distincte(v.map(function (x) { return x.b.pozitie; }));
      auto(f.elements.pozitieInitiala, poz.join(', '));
      auto(f.elements.barje, v.map(function (x) { return x.b.barja; }).join(', '));
      auto(f.elements.marfa, distincte(v.map(function (x) { return x.b.sort; })).join(' / '));
      auto(f.elements.nota, poz.length > 1 ? 'Poziții: ' + v.filter(function (x) { return x.b.pozitie; }).map(function (x) { return x.b.barja + ' – ' + x.b.pozitie; }).join('; ') : '');
      if (v.length && f.elements.tip.dataset.manual !== '1') {
        const ts = v[0].s.tipSugerat;
        if (ts && ts !== f.elements.tip.value && S.cfg.tipuri.some(function (t) { return t.cod === ts; })) {
          f.elements.tip.value = ts;
          f.elements.tip.dispatchEvent(new Event('change'));
        }
      }
      q('[data-sit-ales]').textContent = v.length ? v.length + ' ' + pl(v.length, 'barjă selectată', 'barje selectate') + ' din Situație' : '';
    }

    function populeaza() {
      const sit = S.sit;
      const total = sit.sectiuni.reduce(function (n, x) { return n + x.barje.length; }, 0);
      q('[data-sit-stare]').textContent = '· citit la ' + hhmm(sit.generat) + ' · ' + total + ' barje';
      q('[data-sit-sect]').innerHTML = '<option value="">Toate secțiunile</option>' + sit.sectiuni.map(function (x) {
        return '<option value="' + esc(x.cod) + '">' + esc(x.nume) + ' (' + x.barje.length + ')</option>';
      }).join('');
      const conv = sit.convoaie.slice().sort(function (a, b) { return (a.stare === 'DF' ? 0 : 1) - (b.stare === 'DF' ? 0 : 1); });
      q('[data-sit-convsel]').innerHTML = '<option value="">— alege convoiul —</option>' + conv.map(function (c) {
        return '<option value="' + sit.convoaie.indexOf(c) + '">Cv. ' + esc(c.nr) + ' · ' + esc(c.impingator) + ' · ' + esc(c.stare || '?') + ' · ' + c.barje.length + ' barje</option>';
      }).join('');
      q('[data-sit-mpsel]').innerHTML = '<option value="">— alege macaraua —</option>' + sit.macarale.map(function (m, i) {
        return '<option value="' + i + '">' + esc(m.nume) + (m.pozitie ? ' · la ' + esc(m.pozitie) : '') + '</option>';
      }).join('');
      alese.clear();
      aplica();
      lista();
      vizibilitate();
      if (dupaIncarcare) dupaIncarcare();
    }

    async function citeste(fortat) {
      q('[data-sit-stare]').textContent = '· se încarcă…';
      try {
        await incarcaSituatie(fortat);
        if (!document.body.contains(f) || !$('modal').open) return;
        populeaza();
      } catch (err) {
        q('[data-sit-stare]').textContent = '· indisponibil';
        q('[data-sit-lista]').innerHTML = '<div class="gol">' + esc(err.message) + ' Completează formularul manual.</div>';
      }
    }

    q('[data-sit-cauta]').addEventListener('input', lista);
    q('[data-sit-sect]').addEventListener('change', lista);
    q('[data-sit-refresh]').addEventListener('click', function () { citeste(true); });
    q('[data-sit-lista]').addEventListener('change', function (e) {
      const cb = e.target.closest('[data-sit-id]');
      if (!cb) return;
      const p = cb.dataset.sitId.split(':');
      const sc = S.sit.sectiuni[Number(p[0])];
      if (cb.checked) alese.set(cb.dataset.sitId, { s: sc, b: sc.barje[Number(p[1])] });
      else alese.delete(cb.dataset.sitId);
      aplica();
    });
    q('[data-sit-convsel]').addEventListener('change', function (e) {
      const c = S.sit.convoaie[Number(e.target.value)];
      if (!c || e.target.value === '') return;
      alese.clear();
      lista();
      auto(f.elements.convoiNr, c.nr);
      auto(f.elements.impingatorLinie, c.impingator);
      auto(f.elements.pozitieInitiala, distincte(c.barje.map(function (b) { return b.pozitie; })).join(', '));
      auto(f.elements.barje, c.barje.map(function (b) { return b.barja; }).join(', '));
      auto(f.elements.marfa, distincte(c.barje.map(function (b) { return b.sort; })).join(' / '));
      const poz = c.barje.filter(function (b) { return b.pozitie; }).map(function (b) { return b.barja + ' – ' + b.pozitie; });
      auto(f.elements.nota, 'Împingător linie: ' + c.impingator + ' · ' + (c.stare === 'F' ? 'format' : c.stare === 'DF' ? 'de format' : (c.stare || 'stare necunoscută')) +
        (poz.length ? ' · Poziții: ' + poz.join('; ') : ''));
      q('[data-sit-ales]').textContent = 'Convoiul ' + c.nr + ': ' + c.barje.length + ' barje preluate din Situație';
    });
    q('[data-sit-mpsel]').addEventListener('change', function (e) {
      const m = S.sit.macarale[Number(e.target.value)];
      if (!m || e.target.value === '') return;
      auto(f.elements.barje, m.nume);
      auto(f.elements.pozitieInitiala, m.pozitie);
      q('[data-sit-ales]').textContent = 'Macara preluată: ' + m.nume + ' — completează dana de destinație.';
    });

    vizibilitate();
    citeste(false);
  }

  /* ---------- Afișare „de unde → unde” ---------- */

  function traseu(m) { return (m.pozitieInitiala ? m.pozitieInitiala + ' → ' : '') + m.dana; }
  function copilul(m) { return S.snap.manevre.find(function (x) { return x.legataDe === m.id && x.status === 'SOLICITAT'; }); }
  function parintele(m) { return m.legataDe ? manevra(m.legataDe) : null; }
  function asteaptaParintele(m) { const p = parintele(m); return !!p && (p.status === 'SOLICITAT' || p.status === 'IN_CURS'); }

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
    const m = S.snap.manevre.find(function (x) { return x.nave.indexOf(navaId) >= 0 && (x.status === 'IN_CURS' || x.status === 'ACOSTAT'); });
    const corp = '<div class="info"><b>' + esc(nume) + '</b> · la cart acum: <b>' + esc(cdtCurent(navaId) || '—') + '</b>' +
      (m ? '<br>Nava e în manevră (' + esc(m.tipText + ' ' + traseu(m)) + '): schimbul se înregistrează și pe manevră, cu ora lui.' : '') + '</div>' +
      campCdt(navaId, 'Comandantul care intră în cart', '', true) +
      blocOra('Ora schimbului de cart', m ? m.t1 : null, 'începerii manevrei (T1)') + LEGENDA;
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

  /* ---------- T1: pornire ---------- */

  function modalT1(m) {
    const tip = S.cfg.tipuri.find(function (t) { return t.cod === m.tip; }) || { nrNave: 1, denumire: m.tipText };
    const nave = S.snap.nave.filter(function (n) { return n.activTura; });
    const c = copilul(m);
    const corp = '<div class="info"><b>' + esc(traseu(m)) + '</b>' + (m.operator ? ' – ' + esc(m.operator) : '') + ' · ' + esc(m.tipText) +
      '<br>Solicitat la ' + hhmm(m.t0) + ' · așteaptă de ' + durata(acum() - m.t0) +
      (c ? '<br>↳ Apoi, automat: ' + esc(c.tipText) + ' ' + esc(traseu(c)) : '') + '</div>' +
      '<label>Alege ' + (tip.nrNave === 1 ? 'nava' : tip.nrNave + ' nave') + '</label><div class="alegeri">' +
      nave.map(function (n) {
        const ok = n.status === 'DISPONIBIL';
        return '<label class="' + (ok ? '' : 'dez') + '"><input type="' + (tip.nrNave === 1 ? 'radio' : 'checkbox') + '" name="nava" value="' + esc(n.id) + '"' + (ok ? '' : ' disabled') + '>' +
          '<span><b>' + esc(n.nume) + '</b> <span class="mut">· ' + esc(ST_ET[n.status] || n.status) + '</span></span></label>';
      }).join('') + (S.snap.terti || []).filter(function (x) { return (x.status === 'ACCEPTAT' || x.status === 'ACTIV') && !manevraActivaTert(x); }).map(function (x) {
        return '<label class="tert-opt"><input type="' + (tip.nrNave === 1 ? 'radio' : 'checkbox') + '" name="nava" value="T:' + esc(x.id) + '">' +
          '<span><b>TERȚ ' + esc(numeTert(x)) + '</b> <span class="mut">· ' + esc(TERT_ET[x.status]) + '</span></span></label>';
      }).join('') + '</div><div class="grup" data-cdt-zona></div>' + blocOra('Ora pornirii (T1)', m.t0, 'solicitării (T0)');
    deschideModal('Pornire manevră (T1)', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Pornește', cls: 'verde', fn: async function (fd) {
          const alese = fd.getAll('nava');
          if (alese.length !== tip.nrNave) throw new Error('Alege ' + (tip.nrNave === 1 ? 'o navă' : 'exact ' + tip.nrNave + ' nave') + '.');
          const cdt = citesteCdt($('modalForm'));
          alese.forEach(function (id) { if (!cdt[id]) throw new Error('Completează comandantul de cart pentru ' + numeExec(id, S.snap) + '.'); });
          const d = Object.assign({ id: m.id, pas: 'T1', nave: alese, versiune: m.versiune, comandanti: cdt }, citesteOra($('modalForm')));
          await actiune('stamp', d, 'Manevră pornită.');
          inchideModal();
        }
      }
    ]);
    const f = $('modalForm'), zona = f.querySelector('[data-cdt-zona]');
    const scrise = {};
    // la fiecare navă aleasă apare comandantul de cart, completat automat; se poate schimba
    function campuri() {
      zona.querySelectorAll('[data-cdt-nava]').forEach(function (i) { scrise[i.dataset.cdtNava] = i.value; });
      zona.innerHTML = Array.from(f.querySelectorAll('input[name=nava]:checked')).map(function (i) {
        const id = i.value;
        return campCdt(id, 'Comandant de cart – ' + numeExec(id, S.snap), scrise[id] !== undefined ? scrise[id] : cdtCurent(id), true);
      }).join('');
    }
    f.querySelectorAll('input[name=nava]').forEach(function (i) { i.addEventListener('change', campuri); });
    legaOra(f);
  }

  /* ---------- T2 / T3 ---------- */

  function modalPas(m, pas) {
    const c = pas === 'T2' ? copilul(m) : null;
    const etichete = {
      T2: { titlu: 'Acostare (T2)', buton: c ? 'Acostat → pornește manevra legată' : 'Acostat', cls: 'primar', ok: c ? 'Acostat; manevra legată a pornit.' : 'Acostare înregistrată.', ora: 'Ora acostării (T2)', info: 'Pornită la ' + hhmm(m.t1), ancora: m.t1, ancoraEt: 'pornirii (T1)' },
      T3: { titlu: 'Declarat liber (T3)', buton: 'Declarat liber', cls: 'mov', ok: 'Navă eliberată.', ora: 'Ora anunțului comandantului (T3)', info: 'Acostat la ' + hhmm(m.t2) + ' · timp mort ' + durata(acum() - m.t2), ancora: m.t2, ancoraEt: 'acostării (T2)' }
    }[pas];
    const cuDurata = pas === 'T3' || !!c;   // manevra se închide aici → se justifică durata
    const durEf = m.t1 ? ((pas === 'T3' ? m.t2 : acum()) - m.t1) : null;
    const corp = '<div class="info"><b>' + esc(traseu(m)) + '</b> · ' + esc(m.tipText) + ' · ' + esc(m.nave.map(numeNava).join(', ')) + '<br>' + esc(etichete.info) +
      (cuDurata && durEf !== null ? '<br>Manevrare (T2−T1): <b>' + durata(durEf) + '</b>' + (m.durataEst ? ' · estimat ' + durata(m.durataEst * 60000) +
        (durEf > m.durataEst * 60000 ? ' · <span class="depasire">peste estimat cu ' + durata(durEf - m.durataEst * 60000) + '</span>' : '') : '') : '') +
      (c ? '<br>↳ La aceeași oră pornește automat: <b>' + esc(c.tipText) + ' ' + esc(traseu(c)) + '</b> (fără timp mort)' : '') + '</div>' +
      '<div class="grup cdt-zona">' + m.nave.map(function (id) {
        return campCdt(id, 'Comandant de cart – ' + numeExec(id, S.snap) + ' (schimbă doar dacă s-a schimbat cartul)', ultimCdt(m, id) || cdtCurent(id), false);
      }).join('') + '</div>' +
      blocOra(etichete.ora, etichete.ancora, etichete.ancoraEt) + (cuDurata ? blocMotive('DURATA') : '');
    let citesteDurata = null;
    deschideModal(etichete.titlu, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: etichete.buton, cls: etichete.cls, fn: async function () {
          const d = Object.assign({ id: m.id, pas: pas, versiune: m.versiune }, citesteOra($('modalForm')));
          if (citesteDurata) d.motiveDurata = citesteDurata();
          // se trimit doar comandanții schimbați
          const cdt = citesteCdt($('modalForm')), sch = {};
          Object.keys(cdt).forEach(function (id) { if (cdt[id] && cdt[id].toLowerCase() !== (ultimCdt(m, id) || '').toLowerCase()) sch[id] = cdt[id]; });
          if (Object.keys(sch).length) d.comandanti = sch;
          await actiune('stamp', d, etichete.ok);
          inchideModal();
        }
      }
    ]);
    legaOra($('modalForm'));
    if (cuDurata) citesteDurata = legaMotive($('modalForm').querySelector('[data-motive-bloc="DURATA"]'), m.motiveDurata);
  }

  /* ---------- Editare ---------- */

  function modalEditare(m) {
    const solicitat = m.status === 'SOLICITAT';
    const corp =
      '<label>Categorie front</label>' + segmentCategorii(m.categorie) +
      '<div class="grid2"><label>Poziție inițială (de unde)<input name="Pozitie_Initiala" value="' + esc(m.pozitieInitiala) + '" maxlength="60"></label>' +
      '<label>Dana destinație *<input name="Dana" list="dlDane" value="' + esc(m.dana) + '" maxlength="40" required autocomplete="off"></label></div>' +
      '<div class="grid2"><label>Operator' + htmlOperator('Operator', m.operator) + '</label>' +
      '<label>Tip manevră<select name="TipManevra"' + (solicitat ? '' : ' disabled') + '>' + optTipuri(m.tip) + '</select></label></div>' +
      '<div class="grid2"><label>Prioritate<select name="Prioritate">' + optPrioritati(m.prioritate) + '</select></label>' +
      '<label>Nr. convoi<input name="ConvoiNr" value="' + esc(m.convoi) + '" maxlength="20"></label></div>' +
      '<div class="grid2"><label>Marfă<input name="Marfa" value="' + esc(m.marfa) + '" maxlength="60"></label>' +
      '<label>Barje<input name="Barje" value="' + esc(m.barje) + '" maxlength="200"></label></div>' +
      '<div class="grid2"><label>Ora orientativă<input type="datetime-local" name="T_Orientativ" value="' + msInDtLocal(m.tOrientativ) + '"></label>' +
      '<label>Împingător de linie<input name="Impingator_Linie" list="dlLinieE" value="' + esc(m.impingatorLinie) + '" maxlength="60" autocomplete="off"></label></div>' +
      '<datalist id="dlLinieE">' + listaLinie().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>' +
      blocMotive('ATRIBUIRE') + (m.t1 ? blocMotive('DURATA') : '') +
      '<label>Notă (explicația comandantului / dispecerului)<textarea name="Nota" maxlength="500">' + esc(m.nota) + '</textarea></label>' +
      (m.stareFlotaT0 ? '<div class="info"><b>Stare flotă la solicitare:</b><br>' + esc(m.stareFlotaT0) + '</div>' : '') +
      LEGENDA + datalistDane('dlDane');
    let citesteMotive = function () { return m.motive || []; };
    let citesteDurata = null;
    deschideModal('Editare ' + traseu(m) + ' · ' + m.tipText, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Salvează', cls: 'primar', fn: async function (fd) {
          const opv = String(fd.get('Operator') || '');
          const nou = {
            Categorie_Front: fd.get('categorie'), Pozitie_Initiala: fd.get('Pozitie_Initiala'), Dana: String(fd.get('Dana') || '').trim(),
            Operator: opv === '__ALT__' ? '' : opv, Prioritate: Number(fd.get('Prioritate')), Marfa: fd.get('Marfa'), Barje: fd.get('Barje'),
            ConvoiNr: fd.get('ConvoiNr'), Impingator_Linie: fd.get('Impingator_Linie'), T_Orientativ: dtLocalInMs(fd.get('T_Orientativ')), Nota: fd.get('Nota')
          };
          if (!nou.Dana) throw new Error('Dana de destinație este obligatorie.');
          if (solicitat) nou.TipManevra = fd.get('TipManevra');
          const vechi = {
            Categorie_Front: m.categorie, Pozitie_Initiala: m.pozitieInitiala, Dana: m.dana, Operator: m.operator, Prioritate: m.prioritate,
            Marfa: m.marfa, Barje: m.barje, ConvoiNr: m.convoi, Impingator_Linie: m.impingatorLinie, T_Orientativ: m.tOrientativ ? dtLocalInMs(msInDtLocal(m.tOrientativ)) : null,
            Nota: m.nota, TipManevra: m.tip
          };
          const campuri = {};
          Object.keys(nou).forEach(function (k) {
            const a = nou[k] === null || nou[k] === undefined ? '' : String(nou[k]);
            const b = vechi[k] === null || vechi[k] === undefined ? '' : String(vechi[k]);
            if (a !== b) campuri[k] = nou[k] === null ? '' : nou[k];
          });
          const motive = citesteMotive();
          const norm = function (l) { return JSON.stringify((l || []).map(function (x) { return [x.cod, x.min === undefined ? null : x.min, x.nota || '']; })); };
          if (norm(motive) !== norm(m.motive)) campuri.Motive = motive;
          if (citesteDurata) {
            const md = citesteDurata();
            if (norm(md) !== norm(m.motiveDurata)) campuri.Motive_Durata = md;
          }
          if (!Object.keys(campuri).length) { inchideModal(); return; }
          await actiune('updateManevra', { id: m.id, versiune: m.versiune, campuri: campuri }, 'Modificări salvate.');
          inchideModal();
        }
      }
    ]);
    const f = $('modalForm');
    legaOperator(f.elements.Operator);
    citesteMotive = legaMotive(f.querySelector('[data-motive-bloc="ATRIBUIRE"]'), m.motive);
    if (m.t1) citesteDurata = legaMotive(f.querySelector('[data-motive-bloc="DURATA"]'), m.motiveDurata);
    f.elements.Dana.addEventListener('input', function () {
      const op = operatorPentruDana(f.elements.Dana.value);
      if (op && !f.elements.Operator.value) seteazaOperator(f.elements.Operator, op);
    });
    if (!S.sit) incarcaSituatie(false).then(function () {
      if (!document.body.contains(f) || !$('modal').open) return;
      reumpleOperator(f.elements.Operator);
      const dl = f.querySelector('#dlDane');
      if (dl) dl.outerHTML = datalistDane('dlDane');
    }).catch(function () { /* lista rămâne cea din tura curentă */ });
  }

  /* ---------- Anulare ---------- */

  function modalAnulare(m) {
    const c = copilul(m);
    const corp = '<div class="info"><b>' + esc(traseu(m)) + '</b> · ' + esc(m.tipText) + ' · solicitat ' + hhmm(m.t0) +
      (c ? '<br>Manevra legată (' + esc(c.tipText) + ' ' + esc(traseu(c)) + ') rămâne în așteptare și va putea fi pornită separat.' : '') + '</div>' +
      '<label>Motivul anulării *<input name="motiv" maxlength="200" required placeholder="ex. operatorul a renunțat"></label>' + LEGENDA;
    deschideModal('Anulare solicitare', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Anulează solicitarea', cls: 'rosu', fn: async function (fd) {
          const motiv = String(fd.get('motiv') || '').trim();
          if (!motiv) throw new Error('Motivul anulării este obligatoriu.');
          await actiune('cancelManevra', { id: m.id, motiv: motiv, versiune: m.versiune }, 'Solicitare anulată.');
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
    return S.snap.manevre.find(function (m) { return m.nave.indexOf(cheie) >= 0 && (m.status === 'IN_CURS' || m.status === 'ACOSTAT'); });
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
    const st = x.status === 'ACTIV' ? (m ? (m.status === 'ACOSTAT' ? 'TIMP_MORT' : 'IN_MANEVRA') : 'DISPONIBIL') : 'NEOPERATIV';
    const t0 = m ? (m.status === 'ACOSTAT' ? m.t2 : m.t1) : (x.tStart || x.tRaspuns);
    let act = '';
    if (disp) {
      if (x.status === 'ACCEPTAT') act = '<button class="btn mic primar" data-act="tertPas" data-pas="START" data-tert="' + esc(x.id) + '">A început (start)</button>';
      if (x.status === 'ACTIV' && !m) act = '<button class="btn mic mov" data-act="tertPas" data-pas="FINAL" data-tert="' + esc(x.id) + '">Eliberat</button>';
      if (m && m.status === 'IN_CURS') act = '<button class="btn mic primar" data-act="T2" data-id="' + esc(m.id) + '">Acostat (T2)</button>';
      if (m && m.status === 'ACOSTAT') act = '<button class="btn mic mov" data-act="T3" data-id="' + esc(m.id) + '">Declarat liber (T3)</button>';
    }
    return '<article class="nava tert st-' + st + '" data-nava-card="T:' + esc(x.id) + '" data-status="' + st + '">' +
      '<div class="cap"><div><div class="nume">' + esc(x.nava || x.firma) + '</div><div class="prop">TERȚ · ' + esc(x.firma) + '</div></div>' +
      '<span class="badge st-' + st + '">' + esc(m ? (m.status === 'ACOSTAT' ? 'Timp mort' : 'În manevră') : TERT_ET[x.status]) + '</span></div>' +
      '<div class="cdt">Cdt. <b>' + esc(x.comandant || '—') + '</b>' + (disp ? ' <button type="button" class="btn-link" data-act="cart" data-nava="T:' + esc(x.id) + '">schimb cart</button>' : '') + '</div>' +
      (m ? '<div class="ce"><b>' + esc(m.tipText) + '</b> · ' + esc(traseu(m)) + '</div>' : '<div class="ce mut">' + esc(x.motivSolicitare) + '</div>') +
      (t0 ? '<div class="cron"><span class="t" data-t0="' + t0 + '"></span><span class="est">' + (x.status === 'ACCEPTAT' ? 'confirmat la ' + hhmm(x.tRaspuns) : 'lucrează din ' + hhmm(x.tStart)) + '</span></div>' : '') +
      (act ? '<div class="actiuni">' + act + '</div>' : '') + '</article>';
  }

  function modalTertNou(preset) {
    preset = preset || {};
    const fi = firme('IMPINGATOR');
    const coada = S.snap.manevre.filter(function (m) { return m.status === 'SOLICITAT'; });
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
      let s = '- ' + n.nume + (n.comandant ? ' (Cdt. ' + n.comandant + ')' : '') + ': ' + (ST_ET[n.status] || n.status);
      if (m) s += ' – ' + m.tipText + ' ' + traseu(m);
      if (n.status === 'TIMP_MORT' && n.tStart) s += ' (acostat la ' + hhmm(n.tStart) + ', nedeclarat liber de ' + durata(t - n.tStart) + ')';
      else if (n.tStart && n.durataEst && n.status !== 'DISPONIBIL') {
        const sf = n.tStart + n.durataEst * 60000;
        s += sf > t ? ' (liber estimat ' + hhmm(sf) + ')' : ' (depășit cu ' + durata(t - sf) + ')';
      }
      if (n.nota && !m) s += ' – ' + n.nota;
      L.push(s);
    });
    (sn.terti || []).filter(function (x) { return x.status === 'ACTIV' || x.status === 'ACCEPTAT'; }).forEach(function (x) {
      const m = manevraActivaTert(x);
      L.push('- TERȚ ' + numeTert(x) + ': ' + TERT_ET[x.status] + (m ? ' – ' + m.tipText + ' ' + traseu(m) : ''));
    });
    const lin = listaLinie();
    if (lin.length) { L.push(''); L.push(B('Împingătoare de linie în port')); L.push('- ' + lin.join(', ')); }
    L.push('');
    L.push(B('Solicitări în așteptare (' + a.coada.length + ')'));
    if (!a.coada.length) L.push('- nicio solicitare în așteptare');
    a.coada.forEach(function (m) {
      L.push('- ' + traseu(m) + ' · ' + m.tipText + (m.operator ? ' · ' + m.operator : '') + ' · ' + CAT_ET[m.categorie].toLowerCase() +
        ' · așteaptă de ' + durata(t - m.t0) + (m.motivText ? ' · motive: ' + m.motivText : '') + (m.legataDe ? ' · legată, pornește după acostarea celei anterioare' : ''));
    });
    const k = sn.kpi;
    const fin = sn.manevre.filter(function (m) { return m.status === 'FINALIZAT'; });
    L.push('');
    L.push(B('Tura până acum'));
    L.push('- Manevre finalizate: ' + fin.length + ' · în curs: ' + sn.manevre.filter(function (m) { return m.status === 'IN_CURS' || m.status === 'ACOSTAT'; }).length);
    if (k.asteptareMedieMin !== null) L.push('- Așteptare medie la front (T1−T0): ' + durata(k.asteptareMedieMin * 60000));
    L.push('- Timp mort raportare (T3−T2), cumulat: ' + durata((k.timpMortFinalizatMin || 0) * 60000));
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
    const coada = S.snap.manevre.filter(function (m) { return m.status === 'SOLICITAT'; });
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
      '<label>Manevra din coadă<select name="m_manevra">' + optiuni(coada.map(function (m) { return { v: m.id, t: m.tipText + ' · ' + traseu(m) }; }), '', '— completez manual —') + '</select></label></div>' +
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
   * Rândurile registrului: manevre + solicitări către terți, în aceleași coloane.
   * opt: {sursa, actiuni (dispecer, live), cuData, cuDispecer, cronologic}
   */
  function tabelRegistru(manevre, terti, opt) {
    const sursa = opt.sursa;
    const pragA = (C.PRAG_ASTEPTARE_MIN || 60) * 60000, pragM = (C.PRAG_TIMP_MORT_MIN || 15) * 60000;
    const cel = function (val, start, running, prag) {
      if (val !== null) return '<td class="num' + (prag && val > prag ? ' rosu' : '') + '">' + durata(val) + '</td>';
      if (running && start) return '<td class="num"><span data-dur0="' + start + '" data-prag-ms="' + (prag || '') + '"></span></td>';
      return '<td class="num mut">—</td>';
    };
    const ore = function (t) { return '<td class="num">' + hhmm(t) + '</td>'; };
    const colData = function (o) { return opt.cuData ? '<td class="num">' + dataRo(o.dataTura) + ' ' + (o.tura === 'Z' ? 'Zi' : 'N') + '</td>' : ''; };
    const colDisp = function (o) { return opt.cuDispecer ? '<td>' + esc(numeUser(o.creatDe, sursa)) + '</td>' : ''; };
    const randuri = [];

    manevre.forEach(function (m) {
      const w = m.t1 && m.t0 ? m.t1 - m.t0 : null;
      const d = m.t2 && m.t1 ? m.t2 - m.t1 : null;
      const mort = m.t3 && m.t2 ? m.t3 - m.t2 : null;
      const peste = d !== null && m.durataEst && d > m.durataEst * 60000;
      randuri.push({
        t: m.t1 || m.t0,
        html: '<tr class="' + (m.status === 'ANULAT' ? 'anulat' : '') + '">' + colData(m) +
          '<td>' + esc(CAT_ET[m.categorie] || m.categorie) + '</td>' +
          '<td>' + (m.legataDe ? '<span class="leg" title="Legată de ' + esc(m.legataDe) + '">↳ </span>' : '') + '<b>' + esc(traseu(m)) + '</b></td><td>' + esc(m.operator) + '</td>' +
          '<td>' + esc(m.tipText) + (m.convoi ? ' (cv. ' + esc(m.convoi) + ')' : '') + (m.impingatorLinie ? '<br><span class="mut">împ. linie: ' + esc(m.impingatorLinie) + '</span>' : '') +
            (m.barje ? '<br><span class="mut">' + esc(m.barje) + '</span>' : '') + '</td>' +
          '<td>' + esc(m.nave.map(function (id) { return numeExec(id, sursa); }).join(', ') || '—') +
            ((m.comandanti || []).length ? '<br><span class="mut">Cdt. ' + esc(textComandanti(m, sursa)) + '</span>' : '') + '</td>' +
          '<td>' + esc(MAN_ET[m.status] || m.status) + (m.corectat ? ' <span class="corectat" title="Oră corectată manual">corectat</span>' : '') + '</td>' +
          ore(m.t0) + ore(m.t1) + ore(m.t2) + ore(m.t3) +
          cel(w, null, false, pragA) +
          (peste ? '<td class="num rosu" title="Estimat ' + durata(m.durataEst * 60000) + '">' + durata(d) + '</td>' : cel(d, m.t1, m.status === 'IN_CURS', null)) +
          cel(mort, m.t2, m.status === 'ACOSTAT', pragM) +
          '<td class="wrap">' + [m.motivText ? '<b>Atribuire:</b> ' + esc(m.motivText) : '', m.motivDurataText ? '<b>Durată:</b> ' + esc(m.motivDurataText) : '', m.nota ? esc(m.nota) : ''].filter(Boolean).join('<br>') + '</td>' +
          colDisp(m) +
          (opt.actiuni ? '<td><button class="btn mic ghost" data-act="edit" data-id="' + esc(m.id) + '" title="Editează motive / notă">✎</button></td>' : '') +
          '</tr>'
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
          '<td><b>' + esc(x.firma) + '</b>' + (x.nava ? '<br><span class="mut">' + esc(x.nava) + '</span>' : '') + '</td><td></td>' +
          '<td class="wrap">Solicitare împingător: ' + esc(x.motivSolicitare) + '</td><td>—</td>' +
          '<td class="' + (rosu ? 'rosu' : '') + '">' + esc(TERT_ET[x.status] || x.status) + (x.corectat ? ' <span class="corectat">corectat</span>' : '') + '</td>' +
          ore(x.tVerbal) + ore(x.tStart) + '<td class="num mut">—</td>' + ore(x.tFinal) +
          '<td class="num" title="Până la răspuns">' + asteptare + '</td><td class="num" title="Durată lucru">' + lucru + '</td><td class="num mut">—</td>' +
          '<td class="wrap">' + esc([x.tScris ? 'scris ' + hhmm(x.tScris) : 'fără comandă scrisă', x.tRaspuns ? 'răspuns ' + hhmm(x.tRaspuns) : '', x.motivRefuz, x.obs].filter(Boolean).join(' · ')) + '</td>' +
          colDisp(x) + (opt.actiuni ? '<td>' + act + '</td>' : '') + '</tr>'
      });
    });

    randuri.sort(function (a, b) { return opt.cronologic ? (a.t || 0) - (b.t || 0) : (b.t || 0) - (a.t || 0); });
    const cap = '<thead><tr>' + (opt.cuData ? '<th>Data / tura</th>' : '') +
      '<th>Front</th><th>De la → Dana</th><th>Operator</th><th>Manevră</th><th>Executant</th><th>Status</th>' +
      '<th>T0 / cerere</th><th>T1 / start</th><th>T2</th><th>T3 / eliberat</th><th>Așteptare</th><th>Manevrare</th><th>Timp mort</th><th>Motive / notă</th>' +
      (opt.cuDispecer ? '<th>Dispecer</th>' : '') + (opt.actiuni ? '<th></th>' : '') + '</tr></thead>';
    return { cap: cap, corp: randuri.map(function (r) { return r.html; }).join(''), n: randuri.length };
  }

  function randeazaTabel() {
    const sn = S.snap;
    const t = tabelRegistru(
      sn.manevre.filter(function (m) { return m.status !== 'SOLICITAT'; }),
      sn.terti || [],
      { sursa: sn, actiuni: S.mod === 'DISP', cuData: false, cuDispecer: false, cronologic: false }
    );
    $('tabel').innerHTML = t.n ? t.cap + '<tbody>' + t.corp + '</tbody>'
      : '<tbody><tr><td class="mut">Nicio manevră începută și nicio solicitare către terți în această tură.</td></tr></tbody>';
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
    const manevre = r.manevre.filter(function (m) {
      if (tura && m.tura !== tura) return false;
      if (ex === 'TERTI' && !m.nave.some(function (n) { return n.indexOf('T:') === 0; })) return false;
      if (ex && ex !== 'TERTI' && m.nave.indexOf(ex) < 0) return false;
      if (tip && m.tip !== tip) return false;
      if (st === 'FINALIZAT' && m.status !== 'FINALIZAT') return false;
      if (st === 'ANULAT' && m.status !== 'ANULAT') return false;
      if (st === 'ACTIVE' && (m.status === 'FINALIZAT' || m.status === 'ANULAT')) return false;
      if (op && String(m.operator).toUpperCase().indexOf(op) < 0) return false;
      if (dn && (String(m.dana) + ' ' + String(m.pozitieInitiala)).toUpperCase().indexOf(dn) < 0) return false;
      if (cd && !(m.comandanti || []).some(function (c) { return String(c.nume).toUpperCase().indexOf(cd) >= 0; })) return false;
      return true;
    });
    // solicitările către terți nu au tip/operator/dană/status de manevră: apar doar fără acele filtre
    const cuTerti = f.elements.terti.checked && (!ex || ex === 'TERTI') && !tip && !st && !op && !dn;
    const terti = cuTerti ? r.terti.filter(function (x) { return (!tura || x.tura === tura) && (!cd || String(x.comandant).toUpperCase().indexOf(cd) >= 0); }) : [];
    return { manevre: manevre, terti: terti };
  }

  function totaluriPeNava(manevre) {
    const acc = {};
    manevre.forEach(function (m) {
      if (!m.t1) return;
      m.nave.forEach(function (id) {
        const a = acc[id] || (acc[id] = { id: id, n: 0, fin: 0, manevrare: 0, nManevrare: 0, mort: 0, ocupare: 0, depasiri: 0 });
        a.n++;
        if (m.status === 'FINALIZAT') a.fin++;
        if (m.t2) { a.manevrare += m.t2 - m.t1; a.nManevrare++; if (m.durataEst && m.t2 - m.t1 > m.durataEst * 60000) a.depasiri++; }
        if (m.t3 && m.t2) a.mort += m.t3 - m.t2;
        if (m.t3) a.ocupare += m.t3 - m.t1;
      });
    });
    return Object.keys(acc).map(function (k) { return acc[k]; })
      .sort(function (a, b) { return numeExec(a.id, S.reg).localeCompare(numeExec(b.id, S.reg), 'ro'); });
  }

  function randeazaRegistru() {
    const r = S.reg, f = $('formReg');
    const sel = filtreaza();
    const tura = f.elements.tura.value;

    // dispecerii care au lucrat în înregistrările afișate (editabil înainte de tipărire)
    const cine = distincte(sel.manevre.concat(sel.terti).reduce(function (l, o) { return l.concat([o.creatDe, o.modificatDe]); }, []))
      .map(function (u) { return numeUser(u, r); });
    auto(f.elements.dispecer, distincte(cine).join(', '));

    // antetul raportului
    const perioada = f.elements.de.value === f.elements.pana.value && tura
      ? intervalTuraText(f.elements.de.value, tura)
      : 'Perioada ' + dataRo(f.elements.de.value) + (f.elements.pana.value !== f.elements.de.value ? ' – ' + dataRo(f.elements.pana.value) : '') + (tura ? ' · doar ture de ' + (tura === 'Z' ? 'zi' : 'noapte') : ' · toate turele');
    const filtre = [];
    if (f.elements.exec.value) filtre.push('împingător: ' + f.elements.exec.options[f.elements.exec.selectedIndex].text);
    if (f.elements.tip.value) filtre.push('tip: ' + f.elements.tip.options[f.elements.tip.selectedIndex].text);
    if (f.elements.status.value) filtre.push('status: ' + f.elements.status.options[f.elements.status.selectedIndex].text);
    if (f.elements.operator.value.trim()) filtre.push('operator: ' + f.elements.operator.value.trim());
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
    const cuT1 = man.filter(function (m) { return m.t1 && m.t0; });
    const astMed = cuT1.length ? sum(cuT1, function (m) { return m.t1 - m.t0; }) / cuT1.length : null;
    const manevrare = sum(man, function (m) { return m.t2 && m.t1 ? m.t2 - m.t1 : 0; });
    const mort = sum(man, function (m) { return m.t3 && m.t2 ? m.t3 - m.t2 : 0; });
    const tr = sel.terti;
    const kpi = [
      { et: 'Manevre', val: String(man.length), det: fin.length + ' finalizate · ' + man.filter(function (m) { return m.status === 'ANULAT'; }).length + ' anulate' },
      { et: 'Așteptare medie (T1−T0)', val: astMed === null ? '—' : durata(astMed), det: cuT1.length + ' manevre începute' },
      { et: 'Manevrare totală (T2−T1)', val: durata(manevrare), det: (function () {
        const n = man.filter(function (m) { return m.t2 && m.t1; }).length;
        return n ? 'în medie ' + durata(manevrare / n) + ' (' + n + ' ' + pl(n, 'manevră acostată', 'manevre acostate') + ')' : 'nicio manevră acostată';
      })() },
      { et: 'Timp mort total (T3−T2)', val: durata(mort), det: 'raportare către dispecerat' },
      { et: 'Solicitări terți', val: String(tr.length), det: tr.filter(function (x) { return x.status === 'REFUZAT' || x.status === 'FARA_RASPUNS'; }).length + ' refuzate / fără răspuns · ' + tr.filter(function (x) { return x.tStart; }).length + ' au lucrat' }
    ];
    $('regKpi').innerHTML = kpi.map(function (x) {
      return '<div class="kpi"><div class="et">' + esc(x.et) + '</div><div class="val">' + esc(x.val) + '</div><div class="det">' + esc(x.det) + '</div></div>';
    }).join('');

    // pe împingător
    const tn = totaluriPeNava(man);
    $('regNave').innerHTML = tn.length ? '<thead><tr><th>Împingător</th><th>Manevre</th><th>Finalizate</th><th>Manevrare</th><th>Medie / manevră</th><th>Peste estimat</th><th>Timp mort</th><th>Ocupare</th></tr></thead><tbody>' +
      tn.map(function (a) {
        return '<tr><td><b>' + esc(numeExec(a.id, r)) + '</b></td><td class="num">' + a.n + '</td><td class="num">' + a.fin + '</td>' +
          '<td class="num">' + durata(a.manevrare) + '</td><td class="num">' + (a.nManevrare ? durata(a.manevrare / a.nManevrare) : '—') + '</td>' +
          '<td class="num' + (a.depasiri ? ' rosu' : '') + '">' + a.depasiri + '</td><td class="num">' + durata(a.mort) + '</td><td class="num">' + durata(a.ocupare) + '</td></tr>';
      }).join('') + '</tbody>' : '<tbody><tr><td class="mut">Nicio manevră pornită în selecție.</td></tr></tbody>';

    const t = tabelRegistru(man, tr, { sursa: r, actiuni: false, cuData: true, cuDispecer: true, cronologic: true });
    $('regTabel').innerHTML = t.n ? t.cap + '<tbody>' + t.corp + '</tbody>' : '<tbody><tr><td class="mut">Nicio înregistrare în selecție.</td></tr></tbody>';
    $('regNr').textContent = man.length + ' ' + pl(man.length, 'manevră', 'manevre') + (tr.length ? ' · ' + tr.length + ' ' + pl(tr.length, 'solicitare', 'solicitări') + ' către terți' : '');
    $('regStare').textContent = 'Date citite la ' + hhmm(r.generat) + ' · ' + r.manevre.length + ' manevre și ' + r.terti.length + ' solicitări terți în perioadă.';
    tick();
  }

  function exportCsv() {
    if (!S.reg) return;
    const sel = filtreaza(), r = S.reg;
    const dt = function (t) { return t ? fmtData.format(new Date(t)) + ' ' + hhmm(t) : ''; };
    const min = function (a, b) { return a && b ? Math.round((a - b) / 60000) : ''; };
    const q = function (v) { v = String(v === undefined || v === null ? '' : v); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = [['Data tura', 'Tura', 'Înregistrare', 'Front', 'De la', 'Dana', 'Operator', 'Manevră', 'Împingător linie', 'Barje', 'Executant', 'Comandanți', 'Status',
      'T0 / cerere', 'T1 / start', 'T2', 'T3 / eliberat', 'Așteptare (min)', 'Manevrare (min)', 'Timp mort (min)', 'Motive atribuire', 'Motive durată', 'Notă / observații', 'Dispecer']];
    sel.manevre.forEach(function (m) {
      rows.push([dataRo(m.dataTura), m.tura, 'Manevră', CAT_ET[m.categorie] || m.categorie, m.pozitieInitiala, m.dana, m.operator, m.tipText, m.impingatorLinie, m.barje,
        m.nave.map(function (id) { return numeExec(id, r); }).join(', '), textComandanti(m, r), MAN_ET[m.status] || m.status,
        dt(m.t0), dt(m.t1), dt(m.t2), dt(m.t3), min(m.t1, m.t0), min(m.t2, m.t1), min(m.t3, m.t2), m.motivText, m.motivDurataText, m.nota, numeUser(m.creatDe, r)]);
    });
    sel.terti.forEach(function (x) {
      rows.push([dataRo(x.dataTura), x.tura, 'Solicitare terț', '', '', '', '', x.motivSolicitare, '', '', x.firma + (x.nava ? ' – ' + x.nava : ''), x.comandant, TERT_ET[x.status] || x.status,
        dt(x.tVerbal), dt(x.tStart), '', dt(x.tFinal), min(x.tRaspuns, x.tVerbal), min(x.tFinal, x.tStart), '', '', '', [x.motivRefuz, x.obs].filter(Boolean).join(' · '), numeUser(x.creatDe, r)]);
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
    ['tura', 'exec', 'tip', 'status', 'terti'].forEach(function (n) { f.elements[n].addEventListener('change', function () { if (S.reg) randeazaRegistru(); }); });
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
    const m = manevra(b.dataset.id);
    if (!m) { toast('Manevra nu mai există în datele curente. Se reîmprospătează.', 'err'); incarca(false); return; }
    if (act === 'T1') modalT1(m);
    else if (act === 'T2' || act === 'T3') modalPas(m, act);
    else if (act === 'edit') modalEditare(m);
    else if (act === 'cancel') modalAnulare(m);
  });

  $('btnNou').addEventListener('click', function () {
    if (!S.cfg) { toast('Configurația nu s-a încărcat încă.', 'err'); return; }
    modalSolicitare();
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
