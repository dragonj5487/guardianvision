/* GuardianVision web - 카메라 없이 보는 데모 장면 (시연 미리보기용)
   그려진 거리 장면 위에 정해진 시나리오대로 물체가 나타나고, 실제 인식 대신 그 위치를 "인식 결과"로 넘겨줌.
   24초 반복: 점자블록 → 오른쪽 전봇대 접근 → 왼쪽에서 사람 빠르게 접근 → 자동차 → 보행신호 빨강→초록 + 횡단보도 */
(function (root) {
  'use strict';
  var W = 1280, H = 720, LOOP = 24;
  function lerp(a, b, k) { return a + (b - a) * Math.max(0, Math.min(1, k)); }
  function seg(t, a, b) { return (t - a) / (b - a); }

  /* 시간 t(초)에 화면에 있는 물체들: [class, x, y, w, h] (픽셀) */
  function objectsAt(t) {
    t = t % LOOP; var o = [];
    o.push(['building', 0, 60, 300, 360]);                                         // 건물(멀리, 화면 표시만)
    o.push(['tactile_paving', 560, 560, 160, 160]);                                 // 발밑 점자블록
    if (t < 12) { var k = seg(t, 0, 10); var ph = lerp(160, 520, k);                // 오른쪽 전봇대 다가옴
      o.push(['pole', lerp(1000, 1040, k), 560 - ph * 0.9, lerp(18, 46, k), ph]); }
    if (t >= 7.5 && t < 12) { var k2 = seg(t, 7.5, 11); var hh = lerp(150, 430, k2);     // 왼쪽에서 사람 빠르게 접근
      o.push(['person', lerp(20, 110, k2), 620 - hh, hh * 0.38, hh]); }
    if (t >= 12 && t < 18) { var k3 = seg(t, 12, 17); var ch = lerp(90, 330, k3);   // 정면 자동차 다가옴
      o.push(['car', 640 - ch * 1.1, 560 - ch, ch * 2.2, ch]); }
    if (t >= 14) { var red = t < 19.5;                                              // 보행신호 + 횡단보도
      o.push([red ? 'ped_signal_red' : 'ped_signal_green', 840, 150, 46, 96]);
      o.push(['crosswalk', 330, 430, 620, 140]); }
    return o;
  }

  function drawScene(c, t) {
    t = t % LOOP;
    var g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#9cc3e6'); g.addColorStop(0.55, '#dfe9f2'); g.addColorStop(0.56, '#8a8f96'); g.addColorStop(1, '#6d7178');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = '#b9b2a8'; c.beginPath(); c.moveTo(380, 400); c.lineTo(900, 400); c.lineTo(1280, 720); c.lineTo(0, 720); c.closePath(); c.fill(); // 인도
    var LAYER = { building: 0, tactile_paving: 1, crosswalk: 1 };          // 바닥 표시를 먼저, 물체를 나중에
    objectsAt(t).sort(function (p, q) { return (LAYER[p[0]] == null ? 2 : LAYER[p[0]]) - (LAYER[q[0]] == null ? 2 : LAYER[q[0]]); }).forEach(function (ob) {
      var k = ob[0], x = ob[1], y = ob[2], w = ob[3], h = ob[4];
      if (k === 'building') { c.fillStyle = '#c7b9a6'; c.fillRect(x, y, w, h); c.fillStyle = '#7d8fa3';
        for (var i = 0; i < 4; i++) for (var j = 0; j < 5; j++) c.fillRect(x + 25 + i * 68, y + 25 + j * 64, 40, 40); }
      else if (k === 'tactile_paving') { c.fillStyle = '#f2c230'; c.fillRect(x, y, w, h); c.fillStyle = '#d9a91a';
        for (var a = 0; a < 6; a++) for (var b = 0; b < 6; b++) { c.beginPath(); c.arc(x + 14 + a * 26, y + 14 + b * 26, 6, 0, 7); c.fill(); } }
      else if (k === 'crosswalk') { c.fillStyle = '#f4f4f4'; for (var s = 0; s < 7; s++) c.fillRect(x + s * 92, y, 56, h); }
      else if (k === 'pole') { c.fillStyle = '#5b4a3a'; c.fillRect(x, y, w, h); c.fillRect(x - w, y + h * 0.06, w * 3, w * 0.4); }
      else if (k === 'person') { c.fillStyle = '#2f3b52'; c.fillRect(x + w * 0.15, y + h * 0.2, w * 0.7, h * 0.8); c.fillStyle = '#e9b89a';
        c.beginPath(); c.arc(x + w / 2, y + h * 0.1, h * 0.1, 0, 7); c.fill(); }
      else if (k === 'car') { c.fillStyle = '#c0392b'; c.fillRect(x, y + h * 0.35, w, h * 0.5); c.fillRect(x + w * 0.2, y, w * 0.6, h * 0.45);
        c.fillStyle = '#9fd3ff'; c.fillRect(x + w * 0.26, y + h * 0.08, w * 0.48, h * 0.3); c.fillStyle = '#222';
        c.beginPath(); c.arc(x + w * 0.2, y + h * 0.88, h * 0.12, 0, 7); c.arc(x + w * 0.8, y + h * 0.88, h * 0.12, 0, 7); c.fill(); }
      else if (k.indexOf('ped_signal') === 0) { c.fillStyle = '#4b4f55'; c.fillRect(x + w / 2 - 4, y + h, 8, 260); c.fillStyle = '#1c1c1c'; c.fillRect(x, y, w, h);
        var red = k === 'ped_signal_red'; c.fillStyle = red ? '#ff3b30' : '#3a1210'; c.beginPath(); c.arc(x + w / 2, y + h * 0.27, w * 0.34, 0, 7); c.fill();
        c.fillStyle = red ? '#10301a' : '#2ee66b'; c.beginPath(); c.arc(x + w / 2, y + h * 0.73, w * 0.34, 0, 7); c.fill(); }
    });
    c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(W - 250, H - 44, 240, 34); c.fillStyle = '#fff'; c.font = 'bold 18px sans-serif';
    c.fillText('데모 장면 ' + t.toFixed(0) + ' / ' + LOOP + '초', W - 236, H - 20);
  }

  /* video 요소에 장면을 흘려보내고, 인식기 대신 쓸 detector를 돌려줌 */
  var timer = null;
  function stop() { if (timer) clearInterval(timer); timer = null; }
  function start(video) {
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var c = cv.getContext('2d'), t0 = performance.now();
    function now() { return (performance.now() - t0) / 1000; }
    if (timer) clearInterval(timer);
    timer = setInterval(function () { drawScene(c, now()); }, 33); drawScene(c, 0);
    video.srcObject = cv.captureStream(30); video.loop = false;
    return {
      name: '데모 시나리오',
      detect: function () {
        return Promise.resolve(objectsAt(now()).map(function (o) { return { class: o[0], score: 0.9, bbox: [o[1], o[2], o[3], o[4]] }; }));
      }
    };
  }
  var api = { start: start, stop: stop, objectsAt: objectsAt, drawScene: drawScene, LOOP: LOOP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GVDEMO = api;
})(typeof window !== 'undefined' ? window : globalThis);
