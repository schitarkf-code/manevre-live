/* Manevre Live — frontend (GitHub Pages)
 * Mod CONDUCERE: ?k=<token> (read-only, refresh la 60 s)
 * Mod DISPECER: autentificare username + PIN (refresh la 20 s + imediat după fiecare acțiune)
 * Forțare ecran de login pe un dispozitiv care are deja linkul conducerii: adaugă #login la adresă.
 */
(function () {
  'use strict';

  const C = window.ML_CONFIG || {};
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
        let s = (m ? m.tipText + ' ' + m.dana + (m.convoi ? ' (cv. ' + m.convoi + ')' : '') : ST_ET[n.status]);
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
        ce = '<div class="ce"><b>' + esc(m.tipText) + '</b> · ' + esc(m.dana) + (m.operator ? ' – ' + esc(m.operator) : '') +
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
      return '<article class="nava st-' + esc(n.status) + (n.activTura ? '' : ' off') + '" data-nava-card="' + esc(n.id) + '" data-status="' + esc(n.status) + '">' +
        '<div class="cap"><div><div class="nume">' + esc(n.nume) + '</div><div class="prop">' + esc(n.tip + (n.proprietar ? ' · ' + n.proprietar : '')) + (n.activTura ? '' : ' · în afara turei') + '</div></div>' +
        '<span class="badge st-' + esc(n.status) + '">' + esc(ST_ET[n.status] || n.status) + '</span></div>' +
        ce + cronHtml + (act ? '<div class="actiuni">' + act + '</div>' : '') + '</article>';
    }).join('');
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
        return '<div class="sol">' +
          '<div class="r1"><span class="dana">' + esc(m.dana) + '</span><span class="varsta" data-t0="' + m.t0 + '" data-prag="' + (C.PRAG_COADA_MIN || 60) + '"></span></div>' +
          '<div><span class="prio p' + m.prioritate + '">' + esc(pr[m.prioritate] || ('P' + m.prioritate)) + '</span> ' + esc(m.tipText) +
          (m.convoi ? ' · cv. ' + esc(m.convoi) : '') + (m.corectat ? ' <span class="corectat" title="Oră corectată manual">corectat</span>' : '') + '</div>' +
          (det ? '<div class="det">' + det + '</div>' : '') +
          '<div class="det">solicitat ' + hhmm(m.t0) + (m.sursa ? ' · ' + esc(SURSA_ET[m.sursa] || m.sursa) : '') +
          (m.tOrientativ ? ' · orientativ ' + hhmm(m.tOrientativ) : '') + '</div>' +
          (m.motivText ? '<div class="motiv">⚠ ' + esc(m.motivText) + '</div>' : '') +
          (m.nota ? '<div class="det">' + esc(m.nota) + '</div>' : '') +
          (disp ? '<div class="actiuni">' +
            '<button class="btn mic verde" data-act="T1" data-id="' + esc(m.id) + '">Pornește (T1)</button>' +
            '<button class="btn mic" data-act="edit" data-id="' + esc(m.id) + '">Editează</button>' +
            '<button class="btn mic rosu" data-act="cancel" data-id="' + esc(m.id) + '">Anulează</button></div>' : '') +
          '</div>';
      }).join('') : '<div class="gol">—</div>';
    });
  }

  function randeazaTabel() {
    const disp = S.mod === 'DISP';
    const lista = S.snap.manevre.filter(function (m) { return m.status !== 'SOLICITAT'; })
      .sort(function (a, b) { return (b.t1 || b.t0) - (a.t1 || a.t0); });
    const pragA = (C.PRAG_ASTEPTARE_MIN || 60) * 60000, pragM = (C.PRAG_TIMP_MORT_MIN || 15) * 60000;
    if (!lista.length) { $('tabel').innerHTML = '<tbody><tr><td class="mut">Nicio manevră începută în această tură.</td></tr></tbody>'; return; }
    const cap = '<thead><tr><th>Front</th><th>Dana</th><th>Operator</th><th>Manevră</th><th>Nave</th><th>Status</th><th>T0</th><th>T1</th><th>T2</th><th>T3</th>' +
      '<th>Așteptare</th><th>Manevră</th><th>Timp mort</th><th>Motiv / notă</th>' + (disp ? '<th></th>' : '') + '</tr></thead>';
    const corp = lista.map(function (m) {
      const w = m.t1 && m.t0 ? m.t1 - m.t0 : null;
      const d = m.t2 && m.t1 ? m.t2 - m.t1 : null;
      const mort = m.t3 && m.t2 ? m.t3 - m.t2 : null;
      const celDurata = function (val, start, running, prag) {
        if (val !== null) return '<td class="num' + (prag && val > prag ? ' rosu' : '') + '">' + durata(val) + '</td>';
        if (running && start) return '<td class="num"><span data-dur0="' + start + '" data-prag-ms="' + (prag || '') + '"></span></td>';
        return '<td class="num mut">—</td>';
      };
      return '<tr class="' + (m.status === 'ANULAT' ? 'anulat' : '') + '">' +
        '<td>' + esc(CAT_ET[m.categorie] || m.categorie) + '</td>' +
        '<td><b>' + esc(m.dana) + '</b></td><td>' + esc(m.operator) + '</td>' +
        '<td>' + esc(m.tipText) + (m.convoi ? ' (cv. ' + esc(m.convoi) + ')' : '') + '</td>' +
        '<td>' + esc(m.nave.map(numeNava).join(', ')) + '</td>' +
        '<td>' + esc(MAN_ET[m.status] || m.status) + (m.corectat ? ' <span class="corectat" title="Oră corectată manual">corectat</span>' : '') + '</td>' +
        '<td class="num">' + hhmm(m.t0) + '</td><td class="num">' + hhmm(m.t1) + '</td><td class="num">' + hhmm(m.t2) + '</td><td class="num">' + hhmm(m.t3) + '</td>' +
        celDurata(w, null, false, pragA) +
        celDurata(d, m.t1, m.status === 'IN_CURS', null) +
        celDurata(mort, m.t2, m.status === 'ACOSTAT', pragM) +
        '<td class="wrap">' + esc([m.motivText, m.nota].filter(Boolean).join(' — ')) + '</td>' +
        (disp ? '<td><button class="btn mic ghost" data-act="edit" data-id="' + esc(m.id) + '" title="Editează motiv / notă">✎</button></td>' : '') +
        '</tr>';
    }).join('');
    $('tabel').innerHTML = cap + '<tbody>' + corp + '</tbody>';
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
  function optMotive(sel) {
    return optiuni((S.cfg ? S.cfg.motive : []).map(function (m) { return { v: m.cod, t: m.text }; }), sel, '— fără —');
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
  function blocCorectie(eticheta) {
    return '<details><summary>' + esc(eticheta) + '</summary>' +
      '<label>Ora reală<input type="datetime-local" name="tCor"></label>' +
      '<label>Motivul corecției (obligatoriu)<input name="motivCor" maxlength="200" placeholder="ex. anunț primit pe stație, introdus ulterior"></label></details>';
  }
  function citesteCorectie(fd) {
    const t = dtLocalInMs(fd.get('tCor'));
    if (!t) return {};
    const motiv = String(fd.get('motivCor') || '').trim();
    if (!motiv) throw new Error('Completează motivul corecției orei.');
    return { t: t, motivCorectie: motiv };
  }

  /* ---------- Solicitare nouă ---------- */

  function modalSolicitare() {
    const tip0 = S.cfg.tipuri[0];
    const corp = panouSituatie() +
      '<label>Categorie front</label>' + segmentCategorii('ACTIV') +
      '<div class="grid2"><label>Dana *<input name="dana" list="dlDana" maxlength="40" required></label>' +
      '<label>Operator<input name="operator" list="dlOp" maxlength="60"></label></div>' +
      '<div class="grid2"><label>Tip manevră<select name="tip">' + optTipuri(tip0 && tip0.cod) + '</select></label>' +
      '<label>Prioritate<select name="prioritate">' + optPrioritati(tip0 && tip0.prioritate) + '</select></label></div>' +
      '<label data-doar="FORM_CV" hidden>Nr. convoi<input name="convoiNr" maxlength="20"></label>' +
      '<div class="grid2"><label>Marfă<input name="marfa" list="dlMarfa" maxlength="60"></label>' +
      '<label>Barje<input name="barje" maxlength="200" placeholder="ex. GRU 11578, 20068"></label></div>' +
      '<div class="grid2"><label>Sursa solicitării<select name="sursa">' + optiuni(S.cfg.surse.map(function (s) { return { v: s, t: SURSA_ET[s] || s }; }), 'TELEFON') + '</select></label>' +
      '<label data-doar-cat="PASIV" hidden>Ora orientativă<input type="datetime-local" name="tOrientativ"></label></div>' +
      '<label>Motiv întârziere anticipat<select name="motivCod">' + optMotive('') + '</select></label>' +
      '<label>Notă<textarea name="nota" maxlength="500"></textarea></label>' +
      blocCorectie('Solicitarea a venit mai devreme (corectează ora T0)') +
      datalist('dlDana', 'dana') + datalist('dlOp', 'operator') + datalist('dlMarfa', 'marfa');

    deschideModal('Solicitare nouă (T0)', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Înregistrează', cls: 'primar', fn: async function (fd) {
          const dana = String(fd.get('dana') || '').trim();
          if (!dana) throw new Error('Dana este obligatorie.');
          const cor = citesteCorectie(fd);
          const d = {
            categorie: fd.get('categorie'), dana: dana, operator: fd.get('operator'), tip: fd.get('tip'),
            prioritate: Number(fd.get('prioritate')), convoiNr: fd.get('tip') === 'FORM_CV' ? fd.get('convoiNr') : '',
            marfa: fd.get('marfa'), barje: fd.get('barje'), sursa: fd.get('sursa'),
            tOrientativ: fd.get('categorie') === 'PASIV' ? dtLocalInMs(fd.get('tOrientativ')) : null,
            motivCod: fd.get('motivCod'), nota: fd.get('nota')
          };
          if (cor.t) { d.t0 = cor.t; d.motivCorectie = cor.motivCorectie; }
          await actiune('newManevra', d, 'Solicitare înregistrată.');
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
    legaSituatie(f);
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

  /**
   * Câmpurile completate din Situație sunt marcate „auto” și se recalculează la fiecare selecție;
   * un câmp scris de mână de dispecer nu mai este suprascris.
   */
  function legaSituatie(f) {
    const q = function (sel) { return f.querySelector(sel); };
    const alese = new Map();
    const auto = function (el, val) {
      if (!el) return;
      if (!el.value || el.dataset.auto === '1') { el.value = val || ''; el.dataset.auto = val ? '1' : ''; }
    };
    ['dana', 'marfa', 'barje', 'nota', 'convoiNr'].forEach(function (n) {
      const el = f.elements[n];
      if (el) el.addEventListener('input', function () { el.dataset.auto = ''; });
    });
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
          x.b.dana ? 'dana ' + x.b.dana : '', x.b.pozitie, x.b.capace].filter(Boolean).join(' · ');
        return '<label class="sit-rand" title="' + esc(x.b.info) + '"><input type="checkbox" data-sit-id="' + x.id + '"' + (alese.has(x.id) ? ' checked' : '') + '>' +
          '<span class="sit-b">' + esc(x.b.barja) + '</span><span class="sit-s">' + esc(x.s.nume) + '</span>' +
          '<span class="sit-d">' + esc(det || x.b.info) + '</span></label>';
      }).join('') + (rez.length > MAX ? '<div class="gol">… încă ' + (rez.length - MAX) + ' rezultate — restrânge căutarea.</div>' : '')
        : '<div class="gol">Nicio barjă găsită.</div>';
    }

    function aplica() {
      const v = Array.from(alese.values());
      auto(f.elements.barje, v.map(function (x) { return x.b.barja; }).join(', '));
      auto(f.elements.marfa, Array.from(new Set(v.map(function (x) { return x.b.sort; }).filter(Boolean))).join(' / '));
      const dane = Array.from(new Set(v.map(function (x) { return x.b.dana; }).filter(Boolean)));
      auto(f.elements.dana, dane.length === 1 ? dane[0] : '');
      const poz = v.filter(function (x) { return x.b.pozitie; }).map(function (x) { return x.b.barja + ' – ' + x.b.pozitie; });
      auto(f.elements.nota, poz.length ? 'Poziții: ' + poz.join('; ') : '');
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
      auto(f.elements.barje, c.barje.map(function (b) { return b.barja; }).join(', '));
      auto(f.elements.marfa, Array.from(new Set(c.barje.map(function (b) { return b.sort; }).filter(Boolean))).join(' / '));
      const poz = c.barje.filter(function (b) { return b.pozitie; }).map(function (b) { return b.barja + ' – ' + b.pozitie; });
      auto(f.elements.nota, 'Împingător linie: ' + c.impingator + ' · ' + (c.stare === 'F' ? 'format' : c.stare === 'DF' ? 'de format' : (c.stare || 'stare necunoscută')) +
        (poz.length ? ' · Poziții: ' + poz.join('; ') : ''));
      q('[data-sit-ales]').textContent = 'Convoiul ' + c.nr + ': ' + c.barje.length + ' barje preluate din Situație';
    });
    q('[data-sit-mpsel]').addEventListener('change', function (e) {
      const m = S.sit.macarale[Number(e.target.value)];
      if (!m || e.target.value === '') return;
      auto(f.elements.barje, m.nume);
      auto(f.elements.nota, m.pozitie ? 'Macara la: ' + m.pozitie : '');
      q('[data-sit-ales]').textContent = 'Macara preluată: ' + m.nume + ' — completează dana de destinație.';
    });

    vizibilitate();
    citeste(false);
  }

  /* ---------- T1: pornire ---------- */

  function modalT1(m) {
    const tip = S.cfg.tipuri.find(function (t) { return t.cod === m.tip; }) || { nrNave: 1, denumire: m.tipText };
    const nave = S.snap.nave.filter(function (n) { return n.activTura; });
    const corp = '<div class="info"><b>' + esc(m.dana) + '</b>' + (m.operator ? ' – ' + esc(m.operator) : '') + ' · ' + esc(m.tipText) +
      '<br>Solicitat la ' + hhmm(m.t0) + ' · așteaptă de ' + durata(acum() - m.t0) + '</div>' +
      '<label>Alege ' + (tip.nrNave === 1 ? 'nava' : tip.nrNave + ' nave') + '</label><div class="alegeri">' +
      nave.map(function (n) {
        const ok = n.status === 'DISPONIBIL';
        return '<label class="' + (ok ? '' : 'dez') + '"><input type="' + (tip.nrNave === 1 ? 'radio' : 'checkbox') + '" name="nava" value="' + esc(n.id) + '"' + (ok ? '' : ' disabled') + '>' +
          '<span><b>' + esc(n.nume) + '</b> <span class="mut">· ' + esc(ST_ET[n.status] || n.status) + '</span></span></label>';
      }).join('') + '</div>' + blocCorectie('Nava a pornit mai devreme (corectează ora T1)');
    deschideModal('Pornire manevră (T1)', corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Pornește acum', cls: 'verde', fn: async function (fd) {
          const alese = fd.getAll('nava');
          if (alese.length !== tip.nrNave) throw new Error('Alege ' + (tip.nrNave === 1 ? 'o navă' : 'exact ' + tip.nrNave + ' nave') + '.');
          const d = Object.assign({ id: m.id, pas: 'T1', nave: alese, versiune: m.versiune }, citesteCorectie(fd));
          await actiune('stamp', d, 'Manevră pornită.');
          inchideModal();
        }
      }
    ]);
  }

  /* ---------- T2 / T3 ---------- */

  function modalPas(m, pas) {
    const etichete = {
      T2: { titlu: 'Acostare (T2)', buton: 'Acostat acum', cls: 'primar', ok: 'Acostare înregistrată.', cor: 'Acostarea a fost mai devreme (corectează ora T2)', info: 'În curs de ' + durata(acum() - m.t1) },
      T3: { titlu: 'Declarat liber (T3)', buton: 'Liber acum', cls: 'mov', ok: 'Navă eliberată.', cor: 'Comandantul a anunțat mai devreme (corectează ora T3)', info: 'Acostat la ' + hhmm(m.t2) + ' · timp mort ' + durata(acum() - m.t2) }
    }[pas];
    const corp = '<div class="info"><b>' + esc(m.dana) + '</b> · ' + esc(m.tipText) + ' · ' + esc(m.nave.map(numeNava).join(', ')) + '<br>' + esc(etichete.info) + '</div>' + blocCorectie(etichete.cor);
    deschideModal(etichete.titlu, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: etichete.buton, cls: etichete.cls, fn: async function (fd) {
          await actiune('stamp', Object.assign({ id: m.id, pas: pas, versiune: m.versiune }, citesteCorectie(fd)), etichete.ok);
          inchideModal();
        }
      }
    ]);
  }

  /* ---------- Editare ---------- */

  function modalEditare(m) {
    const solicitat = m.status === 'SOLICITAT';
    const corp =
      '<label>Categorie front</label>' + segmentCategorii(m.categorie) +
      '<div class="grid2"><label>Dana<input name="Dana" value="' + esc(m.dana) + '" maxlength="40" required></label>' +
      '<label>Operator<input name="Operator" value="' + esc(m.operator) + '" maxlength="60"></label></div>' +
      '<div class="grid2"><label>Tip manevră<select name="TipManevra"' + (solicitat ? '' : ' disabled') + '>' + optTipuri(m.tip) + '</select></label>' +
      '<label>Prioritate<select name="Prioritate">' + optPrioritati(m.prioritate) + '</select></label></div>' +
      '<div class="grid2"><label>Marfă<input name="Marfa" value="' + esc(m.marfa) + '" maxlength="60"></label>' +
      '<label>Barje<input name="Barje" value="' + esc(m.barje) + '" maxlength="200"></label></div>' +
      '<div class="grid2"><label>Nr. convoi<input name="ConvoiNr" value="' + esc(m.convoi) + '" maxlength="20"></label>' +
      '<label>Ora orientativă<input type="datetime-local" name="T_Orientativ" value="' + msInDtLocal(m.tOrientativ) + '"></label></div>' +
      '<label>Motiv întârziere / explicație<select name="MotivCod">' + optMotive(m.motivCod) + '</select></label>' +
      '<label>Notă (explicația comandantului / dispecerului)<textarea name="Nota" maxlength="500">' + esc(m.nota) + '</textarea></label>' +
      (m.stareFlotaT0 ? '<div class="info"><b>Stare flotă la solicitare:</b><br>' + esc(m.stareFlotaT0) + '</div>' : '');
    deschideModal('Editare ' + m.dana + ' · ' + m.tipText, corp, [
      { text: 'Renunță', cls: 'ghost' },
      {
        text: 'Salvează', cls: 'primar', fn: async function (fd) {
          const nou = {
            Categorie_Front: fd.get('categorie'), Dana: String(fd.get('Dana') || '').trim(), Operator: fd.get('Operator'),
            Prioritate: Number(fd.get('Prioritate')), Marfa: fd.get('Marfa'), Barje: fd.get('Barje'), ConvoiNr: fd.get('ConvoiNr'),
            T_Orientativ: dtLocalInMs(fd.get('T_Orientativ')), MotivCod: fd.get('MotivCod'), Nota: fd.get('Nota')
          };
          if (solicitat) nou.TipManevra = fd.get('TipManevra');
          const vechi = {
            Categorie_Front: m.categorie, Dana: m.dana, Operator: m.operator, Prioritate: m.prioritate, Marfa: m.marfa, Barje: m.barje,
            ConvoiNr: m.convoi, T_Orientativ: m.tOrientativ ? dtLocalInMs(msInDtLocal(m.tOrientativ)) : null, MotivCod: m.motivCod, Nota: m.nota, TipManevra: m.tip
          };
          const campuri = {};
          Object.keys(nou).forEach(function (k) {
            const a = nou[k] === null || nou[k] === undefined ? '' : String(nou[k]);
            const b = vechi[k] === null || vechi[k] === undefined ? '' : String(vechi[k]);
            if (a !== b) campuri[k] = nou[k] === null ? '' : nou[k];
          });
          if (!Object.keys(campuri).length) { inchideModal(); return; }
          await actiune('updateManevra', { id: m.id, versiune: m.versiune, campuri: campuri }, 'Modificări salvate.');
          inchideModal();
        }
      }
    ]);
  }

  /* ---------- Anulare ---------- */

  function modalAnulare(m) {
    const corp = '<div class="info"><b>' + esc(m.dana) + '</b> · ' + esc(m.tipText) + ' · solicitat ' + hhmm(m.t0) + '</div>' +
      '<label>Motivul anulării *<input name="motiv" maxlength="200" required placeholder="ex. operatorul a renunțat"></label>';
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
    incarca(true).then(programeaza);
  }

  function arataLogin(mesaj) {
    clearTimeout(S.pollTimer);
    S.mod = null;
    $('app').hidden = true;
    $('login').hidden = false;
    $('btnLogout').hidden = true;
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
      pornesteMod('DISP');
    } catch (err) {
      $('loginErr').textContent = err.message || 'Eroare de conectare.';
      $('loginErr').hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  function init() {
    setInterval(tick, 1000);
    tick();
    if (!C.API || C.API.indexOf('PUNE_AICI') >= 0) {
      arataLogin('Platforma nu este configurată: completează adresa API în config.js.');
      return;
    }
    const params = new URLSearchParams(location.search);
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
