/* GuardianVision web - 화면·소리·진동·청력 (시연용) */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
  var HZ = [250, 500, 1000, 2000, 4000, 8000];

  var state = {
    running: false, model: null, extra: null, extraNames: [], busy: false, frame: 0,
    user: 'visual',          // visual: 음성+진동 / deafBlind: 주파수+진동
    guide: 'walk',           // walk: 보행용 / explore: 구분별
    simple: true,            // 간단 모드: 소리 2종(위험/알림) · 진동 2종 · 1단계 알림은 신호·횡단보도·점자블록만
    out: 'both',             // both: 소리+진동 / danger: 소리는 위험할 때만 / vib: 진동만
    audio: null, lastSpeech: 0, lastSpoken: '', wakeLock: null,
    profile: null, freqs: { freq1: 880, freq2: 620, freq3: 520 },
    theme: 'default', size: 1,
    tracker: new GV.Tracker(), tracks: [], top: [], lastEvents: [], flash: { left: 0, right: 0, center: 0 }
  };
  function now() { return performance.now() / 1000; }

  /* ---------- 저장 ---------- */
  function loadProfile() {
    try { var p = JSON.parse(localStorage.getItem('gv_profile') || 'null');
      if (p && p.freq1) { state.profile = p; state.freqs = { freq1: p.freq1, freq2: p.freq2, freq3: p.freq3 }; } } catch (e) {}
  }
  function saveProfile() { try { localStorage.setItem('gv_profile', JSON.stringify(state.profile)); } catch (e) {} }
  function clearProfile() { try { localStorage.removeItem('gv_profile'); } catch (e) {} }

  /* ---------- 오디오: 방향 소리 (HRTF 입체음, 안 되면 좌우 패닝) ---------- */
  function ensureAudio() {
    if (!state.audio) { var AC = window.AudioContext || window.webkitAudioContext; state.audio = new AC(); }
    if (state.audio.state === 'suspended') state.audio.resume();
    return state.audio;
  }
  function tone(freq, dur, pan, gainVal) {
    var ac = ensureAudio(), t = ac.currentTime, osc = ac.createOscillator(), g = ac.createGain();
    osc.type = 'sine'; osc.frequency.value = freq;
    var peak = gainVal == null ? 0.35 : gainVal;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + Math.min(0.02, dur / 3));
    g.gain.setValueAtTime(peak, t + dur * 0.7); g.gain.linearRampToValueAtTime(0, t + dur);
    osc.connect(g);
    var p = GV.boostPan(pan || 0);
    if (ac.createPanner) {
      var pn = ac.createPanner(); pn.panningModel = 'HRTF'; pn.distanceModel = 'linear'; pn.refDistance = 1; pn.maxDistance = 100;
      var ang = p * Math.PI / 2.4;                       // 최대 약 ±75도
      if (pn.positionX) { pn.positionX.value = Math.sin(ang); pn.positionY.value = 0; pn.positionZ.value = -Math.cos(ang); }
      else pn.setPosition(Math.sin(ang), 0, -Math.cos(ang));
      g.connect(pn); pn.connect(ac.destination);
    } else if (ac.createStereoPanner) { var sp = ac.createStereoPanner(); sp.pan.value = p; g.connect(sp); sp.connect(ac.destination); }
    else g.connect(ac.destination);
    osc.start(t); osc.stop(t + dur + 0.03);
  }
  /* 한쪽 귀에만 (청력 테스트용) */
  function earTone(freq, dur, ear, gainVal) {
    var ac = ensureAudio(), t = ac.currentTime, osc = ac.createOscillator(), g = ac.createGain(), m = ac.createChannelMerger(2);
    osc.frequency.value = freq; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gainVal, t + 0.05);
    g.gain.setValueAtTime(gainVal, t + dur - 0.05); g.gain.linearRampToValueAtTime(0, t + dur);
    osc.connect(g); g.connect(m, 0, ear === 'left' ? 0 : 1); m.connect(ac.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  }
  function speak(text, force) {
    if (!('speechSynthesis' in window)) return;
    var t = now(), changed = text !== state.lastSpoken;
    if (force && changed) window.speechSynthesis.cancel();          // 새로운 위험만 말을 끊고 바로 안내
    else if (window.speechSynthesis.speaking || t - state.lastSpeech < 1.8) return;
    state.lastSpeech = t; state.lastSpoken = text;
    var u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; u.rate = 1.1; window.speechSynthesis.speak(u);
  }

  /* ---------- 진동: 폰(navigator.vibrate) + 퀘스트 컨트롤러(GVXR) ---------- */
  function vibrate(ev) {
    var used = [];
    if (window.GVXR && window.GVXR.active) { if (window.GVXR.pulse(ev.side, ev.pattern)) used.push('컨트롤러(' + GV.SIDE_KO[ev.side] + ')'); }
    if (navigator.vibrate && navigator.vibrate(ev.pattern.ms)) used.push('폰');
    return used;
  }

  /* ---------- 간단 모드 · 출력 방식 (인터뷰 반영) ---------- */
  var SIMPLE_VIB = { danger: { ms: [100, 80, 100, 80, 100], amp: 1.0, ko: '짧게 반복 (위험)' },
                     notice: { ms: [400], amp: 0.6, ko: '길게 1번 (알림)' } };
  var OUT_KO = { both: '소리+진동', danger: '위험만 소리', vib: '진동만' };
  var SIMPLE_NOTICE = ['signal', 'crosswalk'];          // 간단 모드에서 '가까이' 단계도 알리는 것: 신호·횡단보도·점자블록
  function filterForSimple(tracks) {
    return tracks.filter(function (t) { return t.stage === 2 || SIMPLE_NOTICE.indexOf(t.cat) >= 0; });
  }
  function adapt(ev) {
    if (state.simple) {
      ev.pattern = ev.stage === 2 ? SIMPLE_VIB.danger : SIMPLE_VIB.notice;
      ev.freqGroup = ev.stage === 2 ? 1 : 3;
    }
    if (state.out === 'vib') { ev.vib = true; ev.sound = false; }
    else if (state.out === 'danger') { ev.sound = ev.stage === 2; ev.vib = ev.vib || !ev.sound; }
    return ev;
  }

  /* ---------- 알림 출력 ---------- */
  function output(events) {
    events.forEach(adapt);
    events.forEach(function (ev, i) {
      var outs = [];
      if (ev.vib) outs = outs.concat(vibrate(ev));
      if (ev.sound) {
        var f = GV.frequencyFor(ev.freqGroup, state.profile);
        var dur = ev.stage === 2 ? 0.09 : 0.16, reps = ev.cat === 'person' && !state.simple ? 2 : 1;
        setTimeout(function () {
          for (var r = 0; r < reps; r++) setTimeout(function () { tone(f, dur, ev.pan); }, r * 160);
          if (state.user === 'visual') speak(ev.label, ev.stage === 2 && i === 0);
        }, i * 420);                         // 구분별 안내는 하나씩 차례로
        outs.push(state.user === 'visual' ? '음성+' + Math.round(f) + 'Hz' : Math.round(f) + 'Hz');
      }
      state.flash[ev.side] = now();
      if (i === 0) $('srLive').textContent = ev.label;              // 스크린 리더(TalkBack 등)가 읽음
      $('outState').textContent = '출력 → ' + (outs.join(', ') || '없음') + (ev.vib ? ' · 진동 ' + ev.pattern.ko : '');
    });
    if (events.length) state.lastEvents = events;
    events.forEach(function (ev) {
      var tnow = now(); if (ev.label === state.lastLogLabel && tnow - state.lastLogT < 3) return;   // 같은 알림 반복은 3초에 한 번만 기록
      state.lastLogLabel = ev.label; state.lastLogT = tnow;
      var log = $('log'); if (log.firstChild && log.firstChild.querySelector && log.firstChild.querySelector('.small')) log.innerHTML = '';
      var d = new Date(), li = document.createElement('li');
      li.innerHTML = '<time>' + d.toTimeString().slice(0, 8) + '</time><span></span>';
      li.lastChild.textContent = (ARROW[ev.side] || '') + ' ' + ev.label + (ev.vib ? ' · 진동 ' + ev.pattern.ko : '') + (ev.sound ? ' · 소리' : '');
      log.insertBefore(li, log.firstChild); while (log.children.length > 8) log.removeChild(log.lastChild);
    });
  }
  var ICON = { vehicle: '🚗', person: '🚶', signal: '🚦', crosswalk: '🦯', pole: '┃', building: '🏢', other: '◆' };
  var ARROW = { left: '←', center: '↑', right: '→' };
  function renderAlerts() {
    var box = $('alerts'), card = $('primaryCard'); box.innerHTML = '';
    if (!state.top.length) {
      card.className = 'primary waiting'; $('primaryDir').textContent = '·';
      $('primaryWhat').textContent = '주변 확인 중'; return;
    }
    var p = state.top[0];
    card.className = 'primary' + (p.stage === 2 ? ' danger' : '');
    $('primaryDir').textContent = ARROW[p.side] || '↑';
    $('primaryWhat').innerHTML = '<span class="badge ' + (p.stage === 2 ? 'd' : 'n') + '">' + GV.STAGE_KO[p.stage] + '</span>' +
      (ICON[p.cat] || '') + ' ' + GV.symbolFor(p) + GV.labelFor(p).replace(' 위험', '');
    state.top.slice(1).forEach(function (t) {
      var d = document.createElement('div'); d.className = 'alert';
      d.textContent = (ARROW[t.side] || '') + ' ' + (ICON[t.cat] || '') + ' ' + GV.symbolFor(t) + GV.labelFor(t) + (t.stage === 1 ? ' (가까이)' : '');
      box.appendChild(d);
    });
  }

  /* ---------- 신호등 색 추정 ---------- */
  var probe = document.createElement('canvas'), pctx = probe.getContext('2d', { willReadFrequently: true });
  function trafficSignal(b) {
    try {
      var sw = Math.max(4, Math.min(32, Math.round(b[2]))), sh = Math.max(4, Math.min(64, Math.round(b[3])));
      probe.width = sw; probe.height = sh; pctx.drawImage(video, b[0], b[1], b[2], b[3], 0, 0, sw, sh);
      var d = pctx.getImageData(0, 0, sw, sh).data, red = 0, green = 0;
      for (var i = 0; i < d.length; i += 4) {
        var r = d[i], g = d[i + 1], bl = d[i + 2];
        if (r > 170 && r > g * 1.6 && r > bl * 1.6) red++; else if (g > 150 && g > r * 1.3 && g >= bl * 0.9) green++;
      }
      if (red > green && red >= 3) return 'red'; if (green > red && green >= 3) return 'green';
    } catch (e) {}
    return null;
  }

  /* ---------- 인식 루프 (setTimeout 기반: AR 세션 중에도 계속 동작) ---------- */
  async function tick() {
    if (!state.running) return;
    if (!state.busy && state.model && video.readyState >= 2 && video.videoWidth) {
      state.busy = true;
      try {
        var vw = video.videoWidth, vh = video.videoHeight, t = now();
        var preds = await state.model.detect(video, 25, 0.35), dets = [];
        state.frame++;
        if (state.extra && state.frame % 2 === 0) {          // 추가 모델은 두 번에 한 번 (속도 절약)
          state.extraPreds = await state.extra.detect(video, 15, 0.35);
        }
        if (state.extra && state.extraPreds) preds = preds.concat(state.extraPreds);
        var hasPedSignal = preds.some(function (p) { return p.class.indexOf('ped_signal') === 0; });
        preds.forEach(function (p) {
          if (p.score < 0.35) return;
          if (p.class === 'traffic light' && hasPedSignal) return;   // 보행신호 모델이 잡으면 일반 신호등은 생략
          var b = p.bbox, d = { label: p.class, score: p.score, rect: { x: b[0] / vw, y: b[1] / vh, w: b[2] / vw, h: b[3] / vh }, signal: null };
          if (p.class === 'traffic light') d.signal = trafficSignal(b);
          else if (p.class === 'ped_signal_red') d.signal = 'red';
          else if (p.class === 'ped_signal_green') d.signal = 'green';
          dets.push(d);
        });
        state.tracks = state.tracker.update(dets, t);
        var s = GV.schedule(state.simple ? filterForSimple(state.tracks) : state.tracks, t, state.guide);
        state.top = s.top; renderAlerts(); output(s.events);
      } catch (e) { $('banner').textContent = '인식 오류: ' + e.message; }
      state.busy = false;
    }
    draw();
    setTimeout(tick, 60);
  }

  /* ---------- 그리기 ---------- */
  var stageBox = document.getElementById('stageBox');
  function stageSize() { return { w: stageBox.clientWidth || window.innerWidth, h: stageBox.clientHeight || window.innerHeight }; }
  function resizeCanvas() {
    var dpr = window.devicePixelRatio || 1, z = stageSize();
    canvas.width = Math.round(z.w * dpr); canvas.height = Math.round(z.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (window.ResizeObserver) new ResizeObserver(resizeCanvas).observe(stageBox);
  function boxText(t) {
    var name = t.cat === 'signal' && t.signal ? (t.signal === 'red' ? '빨간불' : '초록불') : GV.koName(t.label);
    return GV.symbolFor(t) + name + ' · ' + GV.STAGE_KO[t.stage] + (t.sideApproach ? ' · 접근' : '');
  }
  var THEME = {
    default:  { halo: '#000', haloW: 2.2, labelBg: 'rgba(0,0,0,.82)', flash: '255,210,63', alpha: 1, hud: 'rgba(0,0,0,0.6)', text: '#fff', accent: '#ffd23f' },
    contrast: { halo: '#000', haloW: 3.2, labelBg: '#000',            flash: '255,230,0',  alpha: 1, hud: 'rgba(0,0,0,0.85)', text: '#fff', accent: '#ffe600' },
    soft:     { halo: 'rgba(0,0,0,.55)', haloW: 1.6, labelBg: 'rgba(38,38,38,.85)', flash: '230,213,138', alpha: 0.75, hud: 'rgba(38,38,38,0.7)', text: '#e8e2c8', accent: '#e6d58a' }
  };
  function theme() { return THEME[state.theme] || THEME.default; }
  /* 공용: (ox,oy) 위치에 scale 배율로 박스 그리기 */
  function drawBoxes(c, ox, oy, sw, sh, lw, fontPx) {
    var th0 = theme(); fontPx = Math.round(fontPx * state.size);
    if (state.theme === 'contrast') lw *= 1.4;
    c.font = '800 ' + fontPx + 'px sans-serif'; c.textBaseline = 'top';
    state.tracks.forEach(function (t) {
      var x = ox + t.rect.x * sw, y = oy + t.rect.y * sh, w = t.rect.w * sw, h = t.rect.h * sh;
      var col = GV.CATS[t.cat].color, bw = t.stage === 2 ? lw * 1.8 : lw;
      c.globalAlpha = th0.alpha;
      c.setLineDash(t.stage === 0 ? [10, 7] : []);
      c.strokeStyle = th0.halo; c.lineWidth = bw + th0.haloW * 2; c.strokeRect(x, y, w, h);   // 검은 외곽선: 어떤 배경에서도 또렷하게
      c.strokeStyle = col; c.lineWidth = bw; c.strokeRect(x, y, w, h); c.setLineDash([]);
      var txt = boxText(t), tw = c.measureText(txt).width + 14, th = fontPx + 10, ty = Math.max(oy, y - th);
      c.fillStyle = th0.labelBg; c.fillRect(x, ty, tw, th);                                       // 어두운 바탕 + 밝은 글씨
      c.fillStyle = col; c.fillRect(x, ty, 5, th);
      c.fillStyle = col; c.fillText(txt, x + 9, ty + 5);
      c.globalAlpha = 1;
    });
  }
  function draw() {
    var z = stageSize(), cw = z.w, ch = z.h; ctx.clearRect(0, 0, cw, ch);
    var vw = video.videoWidth, vh = video.videoHeight; if (!vw) return;
    var s = Math.min(cw / vw, ch / vh), ox = (cw - vw * s) / 2, oy = (ch - vh * s) / 2;   // 영상 전체가 보이게(contain)
    drawBoxes(ctx, ox, oy, vw * s, vh * s, 3, 14);
    drawEdgeFlash(ctx, ox, oy, vw * s, vh * s);
    var tn = now();
    Array.prototype.forEach.call(document.querySelectorAll('#dirBar span'), function (sp) {
      sp.classList.toggle('on', tn - state.flash[sp.dataset.side] < 0.7);
    });
  }
  function drawEdgeFlash(c, x, y, w, h) {
    var t = now();
    ['left', 'right'].forEach(function (side) {
      var a = 1 - (t - state.flash[side]) / 0.6; if (a <= 0) return;
      var gw = w * 0.12, gx = side === 'left' ? x : x + w - gw;
      var g = c.createLinearGradient(gx, 0, gx + gw, 0);
      var rgb = theme().flash, on = 'rgba(' + rgb + ',' + (0.8 * a).toFixed(2) + ')', off = 'rgba(' + rgb + ',0)';   // 노랑 반짝임
      g.addColorStop(0, side === 'left' ? on : off); g.addColorStop(1, side === 'left' ? off : on);
      c.fillStyle = g; c.fillRect(gx, y, gw, h);
    });
  }
  /* AR 모드에서 눈앞 패널에 그릴 화면 (xr.js가 호출) */
  function drawHud(c, W, H) {
    var T = theme(), f = state.size, top = Math.round(76 * f);
    c.fillStyle = T.hud; c.fillRect(0, 0, W, H);
    var vw = video.videoWidth, vh = video.videoHeight, ah = H - top - 10;
    if (vw) {
      var s = Math.min(W / vw, ah / vh), dw = vw * s, dh = vh * s, ox = (W - dw) / 2, oy = top;
      try { c.globalAlpha = 0.9; c.drawImage(video, ox, oy, dw, dh); c.globalAlpha = 1; } catch (e) {}
      drawBoxes(c, ox, oy, dw, dh, 4, 19);
      drawEdgeFlash(c, ox, oy, dw, dh);
    }
    c.fillStyle = T.text; c.font = '800 ' + Math.round(26 * f) + 'px sans-serif'; c.textBaseline = 'top';
    c.fillText((state.simple ? '간단 · ' : '') + (state.guide === 'walk' ? '보행용' : '구분별') + ' · ' + OUT_KO[state.out], 16, 8);
    c.font = '800 ' + Math.round(23 * f) + 'px sans-serif'; c.fillStyle = T.accent;
    c.fillText(state.top.length ? state.top.map(function (t) { return GV.symbolFor(t) + GV.labelFor(t); }).join('  |  ') : '알림 대기 중', 16, 8 + Math.round(34 * f));
  }

  /* ---------- 모델 ---------- */
  async function loadModel() {
    if (window.ort && window.YOLO) {
      try { ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
        return await YOLO.createDetector('yolo11n.onnx', 320);
      } catch (e) { console.warn('YOLO11n 불러오기 실패, COCO-SSD로 대체', e); }
    }
    if (!window.cocoSsd) throw new Error('인식 모델을 불러오지 못했어요 (인터넷 연결 확인)');
    var m = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    return { name: 'COCO-SSD (대체)', detect: function (v, n, c) { return m.detect(v, n, c); } };
  }

  /* 추가 모델(점자블록·횡단보도·보행신호·전봇대): 폴더에 gv_extra.onnx + gv_extra.json 이 있을 때만 */
  async function loadExtra() {
    try {
      var r = await fetch('gv_extra.json', { cache: 'no-store' }); if (!r.ok) return;
      var meta = await r.json();
      if (!window.ort || !window.YOLO || !meta.names) return;
      state.extra = await YOLO.createDetector('gv_extra.onnx', meta.imgsz || 416, meta.names, '추가모델');
      state.extraNames = meta.names; buildLegend();
    } catch (e) { console.warn('추가 모델 없음 또는 불러오기 실패', e); state.extra = null; }
  }

  /* ---------- 시작 ---------- */
  async function begin(sourceName, presetModel) {
    $('start').style.display = 'none'; $('app').hidden = false; $('topBar').hidden = false; $('bottomBar').hidden = false;
    $('sourceInfo').textContent = sourceName; resizeCanvas(); $('log').innerHTML = '<li><span class="small">아직 없음</span></li>';
    $('alertPanel').hidden = false; $('dirBar').hidden = false; updateChip();
    $('banner').textContent = '모델 불러오는 중… (처음엔 몇 초 걸려요)';
    try { if (navigator.wakeLock) state.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
    if (presetModel) state.model = presetModel;
    else {
      try { state.model = await loadModel(); } catch (e) { $('banner').textContent = e.message; return; }
      await loadExtra();
    }
    $('banner').textContent = sourceName + ' · ' + state.model.name + (state.extra ? ' + 추가모델' : '');
    if (window.GVXR) window.GVXR.checkSupport().then(function (ok) { $('arBtn').hidden = !ok; $('arNote').hidden = ok; });
    state.running = true; tick();
  }
  async function startCamera() {
    var msg = $('startMsg'); msg.textContent = ''; ensureAudio();
    try {
      if (!window.isSecureContext) throw new Error('HTTPS 주소로 열어야 카메라를 쓸 수 있어요.');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('이 브라우저는 카메라를 지원하지 않아요.');
      var stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play();
    } catch (e) { msg.textContent = '카메라를 열 수 없어요: ' + (e.message || e.name) + ' → 영상 파일로 시연해 보세요.'; return; }
    begin('카메라');
  }
  async function startVideo(file) {
    ensureAudio();
    video.srcObject = null; video.src = URL.createObjectURL(file); video.loop = true; video.muted = true;
    try { await video.play(); } catch (e) { $('startMsg').textContent = '영상을 재생할 수 없어요: ' + e.message; return; }
    begin('영상: ' + file.name);
  }

  /* ---------- 모드 ---------- */
  function updateChip() {
    $('modeChip').textContent = (state.simple ? '간단 · ' : '') + (state.guide === 'walk' ? '보행용' : '구분별') + ' · ' + (state.user === 'visual' ? '음성' : '주파수') + ' · ' + OUT_KO[state.out];
  }
  function saveOutput() { try { localStorage.setItem('gv_output', JSON.stringify({ out: state.out, simple: state.simple })); } catch (e) {} }
  function setOut(o) {
    state.out = o;
    ['both', 'danger', 'vib'].forEach(function (k) { var b = $('out_' + k); if (b) { b.classList.toggle('on', k === o); b.setAttribute('aria-pressed', k === o); } });
    if (o === 'vib' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    saveOutput(); updateChip();
  }
  function setSimple(v) {
    state.simple = v; $('simpleOn').classList.toggle('on', v); $('simpleOff').classList.toggle('on', !v);
    $('simpleOn').setAttribute('aria-pressed', v); $('simpleOff').setAttribute('aria-pressed', !v);
    state.tracks.forEach(function (t) { t.notified = false; });
    saveOutput(); updateChip(); buildMiniLegend();
  }
  function setUser(m) {
    state.user = m; $('modeVisual').classList.toggle('on', m === 'visual'); $('modeDeafBlind').classList.toggle('on', m === 'deafBlind');
    $('modeVisual').setAttribute('aria-pressed', m === 'visual'); $('modeDeafBlind').setAttribute('aria-pressed', m === 'deafBlind');
    if (m === 'deafBlind' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    updateChip();
  }
  function setGuide(g) {
    state.guide = g; $('guideWalk').classList.toggle('on', g === 'walk'); $('guideExplore').classList.toggle('on', g === 'explore');
    $('guideWalk').setAttribute('aria-pressed', g === 'walk'); $('guideExplore').setAttribute('aria-pressed', g === 'explore');
    state.tracks.forEach(function (t) { t.notified = false; });     // 모드를 바꾸면 다시 안내
    updateChip();
  }

  /* ---------- 차트도표 ---------- */
  function buildLegend() {
    var cats = state.extraNames.map(GV.cat7), NOTE = {};
    ['pole', 'building', 'crosswalk'].forEach(function (k) { if (cats.indexOf(k) < 0) NOTE[k] = ' (모델 필요)'; });
    $('legend').innerHTML = GV.CAT_ORDER.map(function (k) {
      var c = GV.CATS[k]; return '<div><i style="border-color:' + c.color + '"></i>' + c.ko + (NOTE[k] || '') + ' · ' + GV.vibration(k).ko + '</div>';
    }).join('') + '<div class="small">점선 멀리 · 실선 가까이 · 굵은선 위험</div>';
  }
  function buildMiniLegend() {
    if (state.simple) {
      $('legendMini').innerHTML = '<div><b>간단 모드</b></div><div><i style="border-color:#FF5A4E"></i><b>위험</b>&nbsp;<span class="small">높은음 · ' + SIMPLE_VIB.danger.ko + '</span></div>' +
        '<div><i style="border-color:#FFD23F"></i><b>알림</b>&nbsp;<span class="small">낮은음 · ' + SIMPLE_VIB.notice.ko + '</span></div>' +
        '<div class="small">알림은 신호·횡단보도·점자블록만. 나머지는 위험할 때만. 화면 색은 그대로 7가지.</div>';
      fillColorList(); return;
    }
    var html = GV.CAT_ORDER.map(function (k) { var c = GV.CATS[k];
      return '<div><i style="border-color:' + c.color + '"></i><b>' + c.ko + '</b>&nbsp;<span class="small">' + GV.vibration(k).ko + '</span></div>'; }).join('');
    $('legendMini').innerHTML = html + '<div class="small">점선 멀리 · 실선 가까이 · 굵은선+⚠ 위험</div>';
    fillColorList();
  }
  function fillColorList() {
    $('colorList').innerHTML = GV.CAT_ORDER.map(function (k) { var c = GV.CATS[k];
      return '<div><i style="border-color:' + c.color + '"></i>' + c.ko + '<div class="small">' + GV.vibration(k).ko + '</div></div>'; }).join('');
  }


  /* ---------- 청력 시트 ---------- */
  function buildTable() {
    var h = '<tr><th>Hz</th><th>좌 dB</th><th>우 dB</th></tr>';
    HZ.forEach(function (f) { h += '<tr><td>' + f + '</td><td><input type="number" inputmode="numeric" id="l' + f + '"></td><td><input type="number" inputmode="numeric" id="r' + f + '"></td></tr>'; });
    $('audioTable').innerHTML = h;
  }
  function fillTable(points) {
    points.forEach(function (p) { var l = $('l' + p.freqHz), r = $('r' + p.freqHz);
      if (l) l.value = p.leftDb == null ? '' : p.leftDb; if (r) r.value = p.rightDb == null ? '' : p.rightDb; });
  }
  function readTable() {
    return HZ.map(function (f) { var l = parseFloat($('l' + f).value), r = parseFloat($('r' + f).value);
      return { freqHz: f, leftDb: isNaN(l) ? null : l, rightDb: isNaN(r) ? null : r }; });
  }
  function renderTones() {
    var rows = [['1순위 위험 (차량·빨간불·위험 단계)', 'freq1', 0], ['2순위 사람', 'freq2', -0.7], ['3순위 보조 (신호·횡단보도 등)', 'freq3', 0.7]];
    $('toneCard').innerHTML = rows.map(function (r) {
      return '<div class="tone"><div class="t">' + r[0] + '<b>' + Math.round(state.freqs[r[1]]) + ' Hz</b></div><button class="btn" data-k="' + r[1] + '" data-p="' + r[2] + '">▶ 듣기</button></div>';
    }).join('');
    Array.prototype.forEach.call($('toneCard').querySelectorAll('button'), function (b) {
      b.onclick = function () { tone(state.freqs[b.dataset.k], 0.25, parseFloat(b.dataset.p)); };
    });
  }
  function setStatus(t) { $('profileStatus').textContent = t; }
  function recommend(points, label) {
    var rec = GV.recommendFrom(points); if (!rec) { setStatus('값이 3개 주파수 이상 필요해요'); return; }
    state.freqs = rec; renderTones(); setStatus(label);
  }

  /* 앱 안 청력 테스트: 주파수×귀마다 작은 소리부터 1.2초마다 키움, '들려요'를 누른 단계를 기록 */
  var test = null;
  function testStep() {
    if (!test) return;
    var trial = test.trials[test.i];
    if (!trial) { finishTest(); return; }
    if (test.level >= GV.TEST_LEVELS_DB.length) { test.results.push({ f: trial.f, ear: trial.ear, db: null }); nextTrial(); return; }
    $('testInfo').textContent = (test.i + 1) + '/' + test.trials.length + ' · ' + (trial.ear === 'left' ? '왼쪽' : '오른쪽') + ' 귀 · ' + trial.f + ' Hz · ' + (test.level + 1) + '단계';
    earTone(trial.f, 0.8, trial.ear, GV.dbfsToGain(GV.TEST_LEVELS_DB[test.level]));
    test.timer = setTimeout(function () { test.level++; testStep(); }, 1200);
  }
  function nextTrial() { clearTimeout(test.timer); test.i++; test.level = 0; test.timer = setTimeout(testStep, 700); }
  function finishTest() {
    var pts = HZ.map(function (f) {
      var l = test.results.filter(function (r) { return r.f === f && r.ear === 'left'; })[0];
      var r = test.results.filter(function (r) { return r.f === f && r.ear === 'right'; })[0];
      return { freqHz: f, leftDb: l ? l.db : null, rightDb: r ? r.db : null };
    });
    test = null; $('testBox').style.display = 'none'; fillTable(pts); recommend(pts, '앱 안 청력 테스트 결과로 추천 완료');
  }

  /* ---------- 이벤트 ---------- */
  /* 처음 시작할 때 한 번: 출력 방식 고르기 (남은 청력을 쓰는 사람을 위해) */
  function chooseThen(fn) {
    var saved = null; try { saved = JSON.parse(localStorage.getItem('gv_output') || 'null'); } catch (e) {}
    if (saved) { fn(); return; }
    var box = $('outChooser'); box.hidden = false; box.querySelector('button').focus();
    Array.prototype.forEach.call(box.querySelectorAll('[data-out]'), function (b) {
      b.onclick = function () { setOut(b.dataset.out); box.hidden = true; fn(); };
    });
  }
  $('startBtn').onclick = function () { ensureAudio(); chooseThen(startCamera); };
  $('demoBtn').onclick = function () { ensureAudio(); chooseThen(startDemo); };
  async function startDemo() {
    ensureAudio();
    var det = GVDEMO.start(video);
    try { await video.play(); } catch (e) {}
    state.extraNames = ['tactile_paving', 'crosswalk', 'ped_signal_red', 'ped_signal_green', 'pole', 'building']; buildLegend();
    begin('데모 장면', det);
  };
  $('videoBtn').onclick = function () { ensureAudio(); chooseThen(function () { $('videoFile').click(); }); };
  ['both', 'danger', 'vib'].forEach(function (k) { $('out_' + k).onclick = function () { setOut(k); }; });
  $('simpleOn').onclick = function () { setSimple(true); }; $('simpleOff').onclick = function () { setSimple(false); };
  (function loadOutput() {
    var o = null; try { o = JSON.parse(localStorage.getItem('gv_output') || 'null'); } catch (e) {}
    if (o) { state.out = o.out || 'both'; state.simple = o.simple !== false; }
    ['both', 'danger', 'vib'].forEach(function (k) { $('out_' + k).classList.toggle('on', k === state.out); $('out_' + k).setAttribute('aria-pressed', k === state.out); });
    $('simpleOn').classList.toggle('on', state.simple); $('simpleOff').classList.toggle('on', !state.simple);
    $('simpleOn').setAttribute('aria-pressed', state.simple); $('simpleOff').setAttribute('aria-pressed', !state.simple);
  })();
  $('videoFile').onchange = function (e) { if (e.target.files[0]) startVideo(e.target.files[0]); };
  /* ---------- 화면 설정: 대비 모드 · 글자 크기 ---------- */
  function applyDisplay() {
    document.body.classList.remove('contrast', 'soft');
    if (state.theme !== 'default') document.body.classList.add(state.theme);
    document.documentElement.style.setProperty('--fs', state.size);
    Array.prototype.forEach.call(document.querySelectorAll('[data-theme]'), function (b) { var on = b.dataset.theme === state.theme; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-size]'), function (b) { var on = parseFloat(b.dataset.size) === state.size; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    try { localStorage.setItem('gv_display', JSON.stringify({ theme: state.theme, size: state.size })); } catch (e) {}
  }
  (function loadDisplay() {
    var saved = null; try { saved = JSON.parse(localStorage.getItem('gv_display') || 'null'); } catch (e) {}
    if (saved) { state.theme = saved.theme || 'default'; state.size = saved.size || 1; }
    else if (window.matchMedia && matchMedia('(prefers-contrast: more)').matches) state.theme = 'contrast';   // 기기 접근성 설정 따르기
    applyDisplay();
  })();
  Array.prototype.forEach.call(document.querySelectorAll('[data-theme]'), function (b) { b.onclick = function () { state.theme = b.dataset.theme; applyDisplay(); }; });
  Array.prototype.forEach.call(document.querySelectorAll('[data-size]'), function (b) { b.onclick = function () { state.size = parseFloat(b.dataset.size); applyDisplay(); }; });
  /* ---------- 설정 시트 (탭) ---------- */
  function openSettings(tab) {
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
    Array.prototype.forEach.call(document.querySelectorAll('.pane'), function (p) { p.classList.toggle('on', p.dataset.pane === tab); });
    if (tab === 'hearing') renderTones();
    $('sheet').style.display = 'block';
  }
  Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) { b.onclick = function () { openSettings(b.dataset.tab); }; });
  $('settingsBtn').onclick = function () { openSettings('chart'); };
  $('homeHearing').onclick = function () { openSettings('hearing'); };
  $('homeDisplay').onclick = function () { openSettings('display'); };
  $('homeHelp').onclick = function () { openSettings('help'); };
  /* ---------- 정지: 처음 화면으로 ---------- */
  $('stopBtn').onclick = function () {
    state.running = false;
    try { if (video.srcObject && video.srcObject.getTracks) video.srcObject.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    try { video.pause(); } catch (e) {}
    video.srcObject = null; video.removeAttribute('src');
    if (window.GVDEMO && GVDEMO.stop) GVDEMO.stop();
    if (window.GVXR && window.GVXR.session) window.GVXR.session.end();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    state.tracker = new GV.Tracker(); state.tracks = []; state.top = []; renderAlerts();
    ['topBar', 'bottomBar', 'alertPanel', 'dirBar'].forEach(function (id) { $(id).hidden = true; });
    $('app').hidden = true; ['topBar', 'bottomBar', 'alertPanel', 'dirBar'].forEach(function (id) { $(id).hidden = false; });
    $('start').style.display = ''; ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
  $('arBtn').onclick = function () { if (window.GVXR) window.GVXR.start().catch(function (e) { $('banner').textContent = 'AR 시작 실패: ' + e.message; }); };
  $('closeSheet').onclick = function () { $('sheet').style.display = 'none'; };
  $('sampleBtn').onclick = function () { fillTable(GV.SAMPLE); recommend(GV.SAMPLE, '샘플 고주파 난청 프로필 분석 완료'); };
  $('calcBtn').onclick = function () { recommend(readTable(), '입력한 청력 값으로 추천 완료'); };
  $('saveBtn').onclick = function () {
    state.profile = { freq1: state.freqs.freq1, freq2: state.freqs.freq2, freq3: state.freqs.freq3 }; saveProfile();
    setStatus('맞춤 주파수(' + [state.profile.freq1, state.profile.freq2, state.profile.freq3].map(Math.round).join('/') + 'Hz) 적용 중');
    $('sheet').style.display = 'none';
  };
  $('resetBtn').onclick = function () { state.profile = null; state.freqs = { freq1: 880, freq2: 620, freq3: 520 }; clearProfile(); renderTones(); setStatus('기본 주파수 사용 중'); };
  $('testStart').onclick = function () {
    ensureAudio(); if (test) clearTimeout(test.timer);
    var trials = []; ['left', 'right'].forEach(function (ear) { HZ.forEach(function (f) { trials.push({ f: f, ear: ear }); }); });
    test = { trials: trials, i: 0, level: 0, results: [], timer: null }; $('testBox').style.display = 'block'; testStep();
  };
  $('testStop').onclick = function () {
    if (!test) return; clearTimeout(test.timer);
    if (test.results.length) { finishTest(); setStatus('청력 테스트 중단 · 들은 결과까지만 반영'); }   // 중간 결과도 표에 남김
    else { test = null; $('testBox').style.display = 'none'; setStatus('청력 테스트 중단'); }
  };
  $('heardBtn').onclick = function () {
    if (!test) return; var trial = test.trials[test.i];
    test.results.push({ f: trial.f, ear: trial.ear, db: GV.levelToHearingDb(test.level) }); nextTrial();
  };
  $('modeVisual').onclick = function () { setUser('visual'); };
  $('modeDeafBlind').onclick = function () { setUser('deafBlind'); };
  $('guideWalk').onclick = function () { setGuide('walk'); };
  $('guideExplore').onclick = function () { setGuide('explore'); };
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state.running && navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { state.wakeLock = l; }).catch(function () {});
  });
  window.addEventListener('resize', resizeCanvas);

  if (/OculusBrowser|Quest/i.test(navigator.userAgent)) document.body.classList.add('quest');   // 퀘스트 브라우저: 큰 버튼
  if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-ar').then(function (ok) { if (ok) document.body.classList.add('xrok'); }).catch(function () {});
  loadProfile(); buildTable(); buildLegend(); buildMiniLegend(); resizeCanvas();
  /* 홈 미리보기: 데모 장면에 박스까지 그려 보여주기 */
  (function heroPreview() {
    var hc = $('heroCanvas'); if (!hc || !window.GVDEMO) return; var hx = hc.getContext('2d'), t0 = performance.now();
    var MAP = { building: 'building', tactile_paving: 'crosswalk', crosswalk: 'crosswalk', pole: 'pole', person: 'person', car: 'vehicle', ped_signal_red: 'signal', ped_signal_green: 'signal' };
    setInterval(function () {
      if ($('start').style.display === 'none') return;
      var t = (performance.now() - t0) / 1000; GVDEMO.drawScene(hx, t);
      hx.font = '800 36px sans-serif'; hx.textBaseline = 'top';
      GVDEMO.objectsAt(t).forEach(function (o) {
        var col = GV.CATS[MAP[o[0]] || 'other'].color, name = GV.koName(o[0]);
        hx.strokeStyle = '#000'; hx.lineWidth = 12; hx.strokeRect(o[1], o[2], o[3], o[4]);
        hx.strokeStyle = col; hx.lineWidth = 7; hx.strokeRect(o[1], o[2], o[3], o[4]);
        var tw = hx.measureText(name).width + 20; hx.fillStyle = 'rgba(0,0,0,.85)'; hx.fillRect(o[1], Math.max(0, o[2] - 48), tw, 48);
        hx.fillStyle = col; hx.fillText(name, o[1] + 10, Math.max(0, o[2] - 48) + 6);
      });
    }, 66);
  })();
  Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (b) { b.onclick = function () { document.getElementById(b.dataset.go).scrollIntoView({ behavior: 'smooth' }); }; });
  if (state.profile) setStatus('맞춤 주파수(' + [state.profile.freq1, state.profile.freq2, state.profile.freq3].map(Math.round).join('/') + 'Hz) 적용 중');

  /* xr.js가 쓰는 연결점 */
  window.GVAPP = {
    drawHud: drawHud, ensureAudio: ensureAudio,
    toggleGuide: function () { setGuide(state.guide === 'walk' ? 'explore' : 'walk'); speak(state.guide === 'walk' ? '보행용 안내' : '구분별 안내', true); },
    toggleUser: function () { setUser(state.user === 'visual' ? 'deafBlind' : 'visual'); if (state.user === 'visual') speak('음성 안내', true); else tone(state.freqs.freq1, 0.2, 0); },
    setBanner: function (t) { $('banner').textContent = t; }
  };
})();
