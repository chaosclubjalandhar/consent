/* Chaos Club player consent: signature pads, checks, sending, and the done screen.
   The consent is posted to the club's Google Apps Script web app (backend/Code.gs).
   The green "Consent done" screen appears only after that script answers ok:true. */
(() => {
  'use strict';

  // The web app URL of backend/Code.gs ("Deploy > Manage deployments"). Empty = not connected yet.
  const BACKEND_URL = 'https://script.google.com/macros/s/AKfycbyf0w2GP-YeGfDJD-euUVWIahaE2lL_OV7Y0b2aL6VacAiPi81z2FyGPITJocZH99EJ-A/exec';
  const FORM_VERSION = '2026-12-03';
  const SEND_TIMEOUT_MS = 30000;
  const PHONE = /^\+?[0-9][0-9 -]{8,15}[0-9]$/;
  const PHONE_MSG = 'A phone number of 10 to 13 digits, for example 98765 43210.';

  // Never inside another site's frame (GitHub Pages cannot send frame-ancestors).
  if (window.top !== window.self) { document.documentElement.hidden = true; return; }

  const $ = (id) => document.getElementById(id);
  const text = (id) => $(id).value.trim();

  // The desk key travels in the QR link (#k=...). It stays in the address, so "open in browser" from a
  // QR scanner and a link shared within a group keep it; this tab also remembers it.
  const KEY_STORE = 'cc-consent-key';
  const venueKey = (() => {
    const m = /(?:^#|&)k=([A-Za-z0-9_-]{8,64})/.exec(location.hash);
    if (m) { sessionStorage.setItem(KEY_STORE, m[1]); return m[1]; }
    return sessionStorage.getItem(KEY_STORE) || '';
  })();
  if (!venueKey) {
    // no key: say so up front instead of after three minutes of typing
    $('noKey').hidden = false;
    $('consent').classList.add('locked');
  }
  const radio = (name) => (document.querySelector(`input[name="${name}"]:checked`) || {}).value || '';
  const newClientId = () => (crypto.randomUUID ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
  let clientId = newClientId();

  /* ---------- signature pads: strokes kept so a resize redraws them ---------- */
  function makePad(canvas, stateEl) {
    const ctx = canvas.getContext('2d');
    let strokes = [];
    let current = null;
    const inkCount = () => strokes.reduce((n, s) => n + s.length, 0);

    function draw(c, list, colour, scale) {
      c.strokeStyle = colour; c.lineWidth = 2.6 * scale; c.lineCap = 'round'; c.lineJoin = 'round';
      for (const s of list) {
        c.beginPath(); c.moveTo(s[0].x * scale, s[0].y * scale);
        if (s.length === 1) c.lineTo(s[0].x * scale + 0.1, s[0].y * scale);
        for (let i = 1; i < s.length; i++) c.lineTo(s[i].x * scale, s[i].y * scale);
        c.stroke();
      }
    }
    function redraw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      draw(ctx, strokes, '#FFFFFF', 1);
    }
    function size() {
      const r = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (!r.width) return;
      canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    }
    const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault(); canvas.setPointerCapture(e.pointerId);
      current = [pt(e)]; strokes = [...strokes, current]; redraw();
    });
    canvas.addEventListener('pointermove', (e) => { if (current) { current.push(pt(e)); redraw(); } });
    const end = () => { if (current) { current = null; update(); } };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    function update() {
      stateEl.textContent = inkCount() > 8 ? 'Signed' : 'Not signed yet';
      const field = canvas.closest('.field');
      field.classList.remove('is-bad');
      field.querySelector('.err').hidden = true;
    }
    new ResizeObserver(size).observe(canvas);
    return {
      signed: () => inkCount() > 8,
      clear: () => { strokes = []; redraw(); stateEl.textContent = 'Not signed yet'; },
      // stored copy: dark ink on white, at most 600 px wide, so it reads on paper and in Drive
      png: () => {
        const r = canvas.getBoundingClientRect();
        const scale = Math.min(1, 600 / Math.max(1, r.width));
        const out = document.createElement('canvas');
        out.width = Math.round(r.width * scale); out.height = Math.round(r.height * scale);
        const c = out.getContext('2d');
        c.fillStyle = '#FFFFFF'; c.fillRect(0, 0, out.width, out.height);
        draw(c, strokes, '#111418', scale);
        return out.toDataURL('image/png');
      },
    };
  }
  const pads = { sigPad: makePad($('sigPad'), $('sigState')), gSigPad: makePad($('gSigPad'), $('gSigState')) };
  document.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => pads[b.dataset.clear].clear()));

  /* ---------- parts that appear on a choice ---------- */
  function sync() {
    $('nickWrap').hidden = radio('display') !== 'nickname';
    $('p8').hidden = radio('under18') !== 'yes';
  }
  document.querySelectorAll('input[name="display"],input[name="under18"]').forEach((r) => r.addEventListener('change', sync));
  $('age').addEventListener('change', () => {
    const age = Number(text('age'));
    if (Number.isInteger(age) && age >= 3 && age < 18 && !radio('under18')) {
      document.querySelector('input[name="under18"][value="yes"]').checked = true;
      sync();
    }
  });

  /* ---------- checks ---------- */
  function rules() {
    const ageOk = () => /^\d{1,2}$/.test(text('age')) && +text('age') >= 3 && +text('age') <= 99;
    const list = [
      ['name', "Player's full name", () => text('name').length >= 2 || "Type the player's full name."],
      ['age', "Player's age", () => ageOk() || 'Age in years, a number from 3 to 99.'],
      ['phone', 'Phone', () => PHONE.test(text('phone')) || PHONE_MSG],
      ['ecName', 'Emergency contact name', () => text('ecName').length >= 2 || 'Type a name we can call in an emergency.'],
      ['ecPhone', 'Emergency contact phone', () => PHONE.test(text('ecPhone')) || PHONE_MSG],
      ['risks', 'The risks', () => $('risks').checked || 'Tick to accept the risks.'],
      ['health', 'Health', () => document.querySelectorAll('input[name="health"]:checked').length === 4 || 'All four must be true to drive. If one is not, speak to the desk.'],
      ['rules', 'Track rules', () => $('rules').checked || 'Tick to agree to the track rules.'],
      ['resp', 'Responsibility', () => $('resp').checked || 'Tick to agree.'],
      ['display', 'Name on the screens', () => !!radio('display') || 'Choose your name or a nickname.'],
      ['nick', 'Nickname', () => radio('display') !== 'nickname' || text('nick').length >= 1 || 'Type the nickname to show.'],
      ['photos', 'Photos and videos', () => !!radio('photos') || 'Choose yes or no.'],
      ['confirm', 'Confirmation', () => $('confirm').checked || 'Tick to confirm you have read the form.'],
      ['sig', 'Signature', () => pads.sigPad.signed() || 'Sign in the box with your finger.'],
      ['under18', 'Under 18', () => {
        if (!radio('under18')) return 'Choose yes or no.';
        if (ageOk() && +text('age') < 18 && radio('under18') === 'no') return 'The age is under 18, so choose Yes; a parent or guardian signs too.';
        return true;
      }],
    ];
    if (radio('under18') === 'yes') {
      list.push(
        ['gName', "Guardian's name", () => text('gName').length >= 2 || "Type the parent or guardian's full name."],
        ['gRel', 'Relationship', () => text('gRel').length >= 2 || 'For example mother, father or guardian.'],
        ['gPhone', "Guardian's phone", () => PHONE.test(text('gPhone')) || PHONE_MSG],
        ['gAgree', 'Guardian agreement', () => $('gAgree').checked || "Tick to agree on the child's behalf."],
        ['gSig', 'Guardian signature', () => pads.gSigPad.signed() || 'The parent or guardian signs in the box.'],
      );
    }
    return list;
  }
  const fieldEl = (key) => document.querySelector(`[data-field="${key}"]`);
  function show(key, msg) {
    const f = fieldEl(key);
    const e = f.querySelector(':scope > .err');
    f.classList.toggle('is-bad', !!msg);
    e.hidden = !msg; e.textContent = msg || '';
  }
  $('consent').addEventListener('input', (ev) => {
    const f = ev.target.closest('[data-field]');
    if (f && f.classList.contains('is-bad')) show(f.dataset.field, '');
  });

  function checkAll() {
    const bad = [];
    for (const [key, label, test] of rules()) {
      const r = test();
      const msg = r === true ? '' : r;
      show(key, msg);
      if (msg) bad.push([key, label, msg]);
    }
    const sum = $('summary');
    if (!bad.length) { sum.hidden = true; return true; }
    $('summaryList').replaceChildren(...bad.map(([key, label, msg]) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = '#'; a.textContent = `${label}: ${msg}`;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const f = fieldEl(key);
        f.scrollIntoView({ block: 'center' });
        (f.querySelector('input,textarea,canvas') || f).focus({ preventScroll: true });
      });
      li.append(a);
      return li;
    }));
    sum.hidden = false; sum.scrollIntoView({ block: 'start' }); sum.focus({ preventScroll: true });
    return false;
  }

  function record() {
    const under18 = radio('under18') === 'yes';
    return {
      clientId, formVersion: FORM_VERSION, key: venueKey, hp: $('hp_x7').value,
      name: text('name'), age: Number(text('age')), phone: text('phone'),
      emergency: { name: text('ecName'), phone: text('ecPhone') }, notes: text('notes'),
      risks: $('risks').checked, rules: $('rules').checked, responsibility: $('resp').checked, confirm: $('confirm').checked,
      health: Array.from(document.querySelectorAll('input[name="health"]'), (h) => h.checked),
      showAs: radio('display') === 'nickname' ? text('nick') : text('name'),
      photos: radio('photos'), under18,
      signature: pads.sigPad.png(),
      guardian: under18 ? {
        name: text('gName'), relationship: text('gRel'), phone: text('gPhone'),
        agree: $('gAgree').checked, signature: pads.gSigPad.png(),
      } : null,
    };
  }

  /* ---------- sending ---------- */
  const SEND_ERRORS = {
    offline: 'Your phone seems to be offline. Check your internet and press the button again.',
    invalid: 'Something in the form was not accepted. Check your answers and try again, or ask at the desk.',
    busy: 'Many people are signing right now. Wait a few seconds and press the button again.',
    setup: 'The consent form is not connected yet. Please ask at the desk.',
    key: 'This form only works from the QR code on the desk. Scan it again, then press the button.',
    other: 'It did not go through. Press the button again; if it still fails, ask at the desk.',
  };
  function sendError(kind) {
    $('sendErrorText').textContent = SEND_ERRORS[kind] || SEND_ERRORS.other;
    $('sendError').hidden = false;
    $('sendError').scrollIntoView({ block: 'center' });
  }

  async function send(body) {
    if (!BACKEND_URL) return { ok: false, error: 'setup' };
    if (!venueKey) return { ok: false, error: 'key' };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), SEND_TIMEOUT_MS);
    try {
      // text/plain keeps this a "simple" request: Apps Script answers without a CORS preflight
      const res = await fetch(BACKEND_URL, {
        method: 'POST', body: JSON.stringify(body), signal: ctl.signal,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit',
      });
      if (!res.ok) return { ok: false, error: 'other' };
      const answer = await res.json();
      return answer && typeof answer === 'object' ? answer : { ok: false, error: 'other' };
    } catch (err) {
      return { ok: false, error: navigator.onLine === false ? 'offline' : 'other' };
    } finally {
      clearTimeout(timer);
    }
  }

  const btn = $('submitBtn');
  $('consent').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    sync();
    $('sendError').hidden = true;
    if (!checkAll()) return;
    const body = record();
    btn.disabled = true; btn.textContent = 'Sending…';
    const answer = await send(body);
    btn.disabled = false; btn.textContent = 'Sign and finish';
    if (!answer.ok || typeof answer.ref !== 'string') {
      sendError(answer.error === 'bad_request' ? 'invalid' : answer.error);
      return;
    }
    showDone(body, answer);
  });

  /* ---------- done screen ---------- */
  let agoTimer = 0;
  function showDone(body, answer) {
    const signed = answer.signedAtIso ? new Date(answer.signedAtIso) : new Date();
    $('doneDay').textContent = 'Today · ' + signed.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    $('doneName').textContent = body.name;
    $('doneTime').textContent = signed.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    $('doneShow').textContent = body.showAs;
    $('doneGuardian').textContent = body.guardian ? body.guardian.name : 'Not needed (18 or over)';
    $('doneRef').textContent = answer.ref;
    const tick = () => {
      const mins = Math.floor((Date.now() - signed.getTime()) / 60000);
      $('doneAgo').textContent = mins < 1 ? '(just now)' : `(${mins} min ago)`;
    };
    tick(); clearInterval(agoTimer); agoTimer = setInterval(tick, 15000);
    $('formView').hidden = true; $('doneView').hidden = false;
    window.scrollTo(0, 0); $('doneTitle').focus({ preventScroll: true });
  }

  // Next player in the same group: keep the emergency contact and the parent's details.
  $('nextBtn').addEventListener('click', () => {
    const keep = ['ecName', 'ecPhone', 'gName', 'gRel', 'gPhone'].map((id) => [id, $(id).value]);
    $('consent').reset();
    keep.forEach(([id, v]) => { $(id).value = v; });
    pads.sigPad.clear(); pads.gSigPad.clear();
    document.querySelectorAll('.is-bad').forEach((f) => show(f.dataset.field, ''));
    $('summary').hidden = true; $('sendError').hidden = true;
    clientId = newClientId(); clearInterval(agoTimer);
    sync();
    $('doneView').hidden = true; $('formView').hidden = false;
    window.scrollTo(0, 0); $('name').focus();
  });

  sync();
})();
