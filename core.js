/* GuardianVision web - 순수 로직 (화면·장치와 무관, node에서 테스트 가능)
   좌표는 0~1 정규화, 원점 왼쪽 위. rect = {x, y, w, h} */
(function (root) {
  'use strict';
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  /* ---------- 7가지 구분 (색·우선순위) ---------- */
  var CATS = {
    vehicle:   { ko: '자동차',            color: '#FFA43B', rank: 1 },
    crosswalk: { ko: '횡단보도·점자블록', color: '#FFD23F', rank: 2 },
    signal:    { ko: '신호등',            color: '#5FD38D', rank: 2 },
    person:    { ko: '사람',              color: '#FF7A6B', rank: 3 },
    pole:      { ko: '전봇대',            color: '#B38CFF', rank: 5 },
    building:  { ko: '건물',              color: '#8FA3BF', rank: 6 },
    other:     { ko: '기타',              color: '#D9D9D9', rank: 7 }
  };
  var CAT_ORDER = ['person', 'pole', 'building', 'signal', 'crosswalk', 'vehicle', 'other'];
  var VEHICLES = ['car', 'motorcycle', 'bicycle', 'bus', 'truck', 'train'];
  var LOW = ['dog', 'suitcase', 'skateboard', 'fire hydrant', 'bench'];
  var KO = { car: '자동차', motorcycle: '오토바이', bicycle: '자전거', bus: '버스', truck: '트럭', train: '기차',
    dog: '반려견', suitcase: '여행가방', skateboard: '스케이트보드', 'fire hydrant': '소화전', bench: '벤치',
    person: '사람', 'traffic light': '신호등', 'stop sign': '정지 표지판', pole: '전봇대', building: '건물',
    crosswalk: '횡단보도', zebra_crossing: '횡단보도', tactile_paving: '점자블록', paving: '점자블록',
    ped_signal_red: '보행신호', ped_signal_green: '보행신호' };
  function koName(label) { var k = String(label).toLowerCase(); return KO[k] || label; }

  /* 모델 라벨 -> 7구분. 전용 모델(점자블록·횡단보도·전봇대·건물)이 붙으면 그 라벨도 여기서 받음 */
  function cat7(label) {
    var n = String(label).toLowerCase();
    if (n === 'person') return 'person';
    if (VEHICLES.indexOf(n) >= 0) return 'vehicle';
    if (n === 'traffic light' || n.indexOf('signal') >= 0) return 'signal';
    if (n.indexOf('zebra') >= 0 || n.indexOf('crosswalk') >= 0 || n.indexOf('paving') >= 0 || n.indexOf('tactile') >= 0) return 'crosswalk';
    if (n.indexOf('pole') >= 0) return 'pole';
    if (n.indexOf('building') >= 0) return 'building';
    return 'other';
  }

  /* ---------- 거리 3단계: 0 멀리(화면만) / 1 가까이(한 번 알림) / 2 위험(반복) ---------- */
  var STAGE_KO = ['멀리', '가까이', '위험'];
  function stageOf(d) {
    var r = d.rect, h = r.h, bottom = r.y + r.h, c = d.cat || cat7(d.label);
    if (c === 'signal') return d.signal ? (d.signal === 'red' ? 2 : 1) : 0;   // 색을 알 때만 알림
    if (c === 'building' || c === 'other' && LOW.indexOf(String(d.label).toLowerCase()) < 0) return 0; // 화면 표시만
    if (c === 'vehicle') return h >= 0.35 ? 2 : h >= 0.15 ? 1 : 0;           // 차량은 더 일찍 경고
    if (LOW.indexOf(String(d.label).toLowerCase()) >= 0) return bottom > 0.8 ? 2 : bottom > 0.65 ? 1 : 0; // 발밑 장애물
    if (c === 'crosswalk') return bottom > 0.5 ? 1 : 0;
    if (c === 'pole') return h >= 0.5 ? 1 : 0;                               // 가까울 때만
    return h >= 0.5 ? 2 : h >= 0.25 ? 1 : 0;                                  // 사람 등
  }
  function proximity(d) { return clamp((d.rect.h - 0.15) / 0.6, 0, 1); }
  function sideOf(midX) { return midX < 0.30 ? 'left' : midX > 0.70 ? 'right' : 'center'; }
  var SIDE_KO = { left: '왼쪽', right: '오른쪽', center: '전방' };

  /* ---------- 추적: 프레임 사이 같은 물체 잇기 + 옆에서 접근 판단 ---------- */
  function iou(a, b) {
    var x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    var x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    var i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1), u = a.w * a.h + b.w * b.h - i;
    return u > 0 ? i / u : 0;
  }
  function Tracker() { this.tracks = []; this.nextId = 1; }
  /* dets: [{label, score, rect, signal}], now: 초 */
  Tracker.prototype.update = function (dets, now) {
    var tracks = this.tracks, used = {}, self = this;
    dets.forEach(function (d) {
      d.cat = cat7(d.label);
      var best = null, bestIou = 0.25;
      tracks.forEach(function (t) {
        if (used[t.id] || t.cat !== d.cat) return;
        var v = iou(t.rect, d.rect); if (v > bestIou) { bestIou = v; best = t; }
      });
      if (!best) { best = { id: self.nextId++, cat: d.cat, hist: [], notified: false, lastEmit: -1e9 }; tracks.push(best); }
      used[best.id] = true;
      if (best.signal !== undefined && (d.signal || null) !== best.signal) best.notified = false;   // 신호가 바뀌면 다시 안내
      best.label = d.label; best.score = d.score; best.rect = d.rect; best.signal = d.signal || null; best.seen = now;
      best.hist.push({ t: now, h: d.rect.h, x: d.rect.x + d.rect.w / 2 });
      while (best.hist.length && now - best.hist[0].t > 1.5) best.hist.shift();
    });
    this.tracks = tracks.filter(function (t) { return now - t.seen <= 1.0; });
    var out = [];
    this.tracks.forEach(function (t) {
      if (t.seen !== now) return;
      var midX = t.rect.x + t.rect.w / 2, side = sideOf(midX), old = null;
      for (var i = 0; i < t.hist.length; i++) { if (now - t.hist[i].t >= 0.5) old = t.hist[i]; }
      var approaching = !!old && t.rect.h / old.h - 1 > 0.2;
      var sideApproach = approaching && side !== 'center' && t.cat !== 'building' && t.cat !== 'signal';
      var st = stageOf(t);
      if (sideApproach && st < 2) st = Math.max(1, st + 1);   // 옆에서 다가오면 한 단계 위로
      t.stage = st; t.side = side; t.pan = (midX - 0.5) * 2; t.sideApproach = sideApproach; t.prox = proximity(t);
      out.push(t);
    });
    return out;
  };

  /* ---------- 진동 패턴 (ms, 켜짐/꺼짐 반복) + 세기 ---------- */
  var VIB = {
    vehicle:   { ms: [80, 60, 80, 60, 80], amp: 1.0, ko: '짧게 빠르게 반복' },
    person:    { ms: [120, 100, 120],      amp: 0.8, ko: '짧게 2번' },
    signal:    { ms: [500],                amp: 0.7, ko: '길게 1번' },
    crosswalk: { ms: [500],                amp: 0.7, ko: '길게 1번' },
    pole:      { ms: [200],                amp: 0.5, ko: '중간 1번' },
    building:  { ms: [60],                 amp: 0.3, ko: '약하게 1번' },
    other:     { ms: [60, 140, 60],        amp: 0.4, ko: '약하게 2번' }
  };
  function vibration(cat) { return VIB[cat] || VIB.other; }
  function dangerInterval(prox) { return Math.max(0.25, 0.9 - clamp(prox, 0, 1) * 0.65); }

  /* ---------- 알림 고르기 ----------
     guide: 'walk' 보행용(가장 급한 1개, 사람·차·횡단보도·신호는 진동 / 나머지는 소리)
            'explore' 구분별(상위 3개를 각각 소리로, 위험만 진동)
     반환: 이번 순간에 낼 알림 목록 */
  function sortForAlert(tracks) {
    return tracks.filter(function (t) { return t.stage >= 1; }).sort(function (a, b) {
      if (a.stage !== b.stage) return b.stage - a.stage;
      if (a.sideApproach !== b.sideApproach) return a.sideApproach ? -1 : 1;
      var ra = CATS[a.cat].rank, rb = CATS[b.cat].rank; if (ra !== rb) return ra - rb;
      return b.prox - a.prox;
    });
  }
  var VIB_CATS = ['vehicle', 'person', 'signal', 'crosswalk'];
  function labelFor(t) {
    var what = t.cat === 'signal' && t.signal ? (t.signal === 'red' ? '빨간불' : '초록불') : koName(t.label);
    return (t.sideApproach ? SIDE_KO[t.side] + '에서 접근 ' : SIDE_KO[t.side] + ' ') + what + (t.stage === 2 ? ' 위험' : '');
  }
  /* 화면 전용 기호 (색만으로 구분하지 않도록). 음성에는 쓰지 않음 */
  function symbolFor(t) {
    if (t.cat === 'signal' && t.signal) return t.signal === 'red' ? '■ ' : '▶ ';
    if (t.stage === 2) return '⚠ ';
    return '';
  }
  function freqGroup(t) {
    if (t.stage === 2 || t.cat === 'vehicle' || (t.cat === 'signal' && t.signal === 'red')) return 1;
    if (t.cat === 'person') return 2;
    return 3;
  }
  function schedule(tracks, now, guide) {
    var ranked = sortForAlert(tracks), top = ranked.slice(0, 3), events = [];
    var limit = guide === 'walk' ? 1 : 3;
    for (var i = 0; i < top.length && events.length < limit; i++) {
      var t = top[i], due = false;
      if (t.stage === 2) due = now - t.lastEmit >= dangerInterval(t.prox);
      else due = !t.notified;
      if (!due) { if (guide === 'walk' && t.stage === 2) break; else continue; }   // 보행용: 위험한 것이 반복 대기 중이면 그것만 기다림
      t.lastEmit = now; t.notified = true;
      var vib, sound;
      if (guide === 'walk') { vib = VIB_CATS.indexOf(t.cat) >= 0 || t.stage === 2; sound = VIB_CATS.indexOf(t.cat) < 0 || t.stage === 2; }
      else { vib = t.stage === 2; sound = true; }
      events.push({ id: t.id, cat: t.cat, stage: t.stage, side: t.side, pan: t.pan, prox: t.prox,
        label: labelFor(t), vib: vib, sound: sound, pattern: vibration(t.cat), freqGroup: freqGroup(t) });
    }
    return { top: top, events: events };
  }

  /* ---------- 소리 ---------- */
  function boostPan(pan) { return clamp(pan * 1.8, -1, 1); }

  /* ---------- 청력 프로필 ---------- */
  function avgDb(pt) {
    var v = [pt.leftDb, pt.rightDb].filter(function (x) { return typeof x === 'number' && !isNaN(x); });
    return v.length ? v.reduce(function (a, b) { return a + b; }, 0) / v.length : 999;
  }
  function recommendFrom(points) {
    var best = points.filter(function (p) { return avgDb(p) < 999; }).sort(function (a, b) { return avgDb(a) - avgDb(b); })
      .slice(0, 3).map(function (p) { return p.freqHz; }).sort(function (a, b) { return b - a; });
    return best.length === 3 ? { freq1: best[0], freq2: best[1], freq3: best[2] } : null;
  }
  var SAMPLE = [
    { freqHz: 250, leftDb: 15, rightDb: 18 }, { freqHz: 500, leftDb: 20, rightDb: 22 },
    { freqHz: 1000, leftDb: 28, rightDb: 30 }, { freqHz: 2000, leftDb: 48, rightDb: 52 },
    { freqHz: 4000, leftDb: 68, rightDb: 72 }, { freqHz: 8000, leftDb: 78, rightDb: 80 }];
  var DEFAULT_FREQ = { freq1: 880, freq2: 620, freq3: 520 };
  function frequencyFor(group, profile) {
    var p = profile || DEFAULT_FREQ; return group === 1 ? p.freq1 : group === 2 ? p.freq2 : p.freq3;
  }
  /* 앱 안 청력 테스트: 음량 단계(0=가장 작음)를 상대 dB로. 단계마다 +10dB, 0단계 = 0dB */
  var TEST_LEVELS_DB = [-70, -60, -50, -40, -30, -20, -10];   // 재생 음량 (dBFS)
  function levelToHearingDb(stepIndex) { return stepIndex == null ? null : stepIndex * 10; }
  function dbfsToGain(db) { return Math.pow(10, db / 20); }

  var api = {
    CATS: CATS, CAT_ORDER: CAT_ORDER, cat7: cat7, koName: koName, stageOf: stageOf, STAGE_KO: STAGE_KO,
    proximity: proximity, sideOf: sideOf, SIDE_KO: SIDE_KO, iou: iou, Tracker: Tracker,
    vibration: vibration, dangerInterval: dangerInterval, sortForAlert: sortForAlert, schedule: schedule,
    labelFor: labelFor, symbolFor: symbolFor, freqGroup: freqGroup, boostPan: boostPan,
    avgDb: avgDb, recommendFrom: recommendFrom, SAMPLE: SAMPLE, DEFAULT_FREQ: DEFAULT_FREQ, frequencyFor: frequencyFor,
    TEST_LEVELS_DB: TEST_LEVELS_DB, levelToHearingDb: levelToHearingDb, dbfsToGain: dbfsToGain
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GV = api;
})(typeof window !== 'undefined' ? window : globalThis);
