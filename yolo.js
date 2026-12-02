/* GuardianVision web - YOLO11n (ONNX) 인식기. 브라우저에서는 onnxruntime-web(window.ort) 사용.
   출력 형식: [1, 84, N]  (앞 4개 = cx, cy, w, h / 뒤 80개 = COCO 클래스 점수) */
(function (root) {
  'use strict';
  var NAMES = ['person','bicycle','car','motorcycle','airplane','bus','train','truck','boat','traffic light',
    'fire hydrant','stop sign','parking meter','bench','bird','cat','dog','horse','sheep','cow','elephant','bear',
    'zebra','giraffe','backpack','umbrella','handbag','tie','suitcase','frisbee','skis','snowboard','sports ball',
    'kite','baseball bat','baseball glove','skateboard','surfboard','tennis racket','bottle','wine glass','cup',
    'fork','knife','spoon','bowl','banana','apple','sandwich','orange','broccoli','carrot','hot dog','pizza','donut',
    'cake','chair','couch','potted plant','bed','dining table','toilet','tv','laptop','mouse','remote','keyboard',
    'cell phone','microwave','oven','toaster','sink','refrigerator','book','clock','vase','scissors','teddy bear',
    'hair drier','toothbrush'];

  /* 원본(w,h)을 정사각 size로 비율 유지 + 회색 여백(letterbox) */
  function letterbox(w, h, size) {
    var r = Math.min(size / w, size / h);
    var nw = Math.round(w * r), nh = Math.round(h * r);
    return { r: r, nw: nw, nh: nh, dx: (size - nw) / 2, dy: (size - nh) / 2, size: size };
  }

  function iou(a, b) {
    var x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
    var x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]);
    var inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    var u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
    return u > 0 ? inter / u : 0;
  }

  /* data: Float32Array 길이 84*N, lb: letterbox 결과, 원본 크기(w,h) 기준 [{class, score, bbox:[x,y,w,h]}] */
  function postprocess(data, n, lb, w, h, conf, iouThr, maxDet, names) {
    names = names || NAMES;
    conf = conf || 0.35; iouThr = iouThr || 0.45; maxDet = maxDet || 30;
    var nc = data.length / n - 4, cands = [];
    for (var i = 0; i < n; i++) {
      var best = 0, cls = -1;
      for (var c = 0; c < nc; c++) { var s = data[(4 + c) * n + i]; if (s > best) { best = s; cls = c; } }
      if (best < conf) continue;
      var cx = data[i], cy = data[n + i], bw = data[2 * n + i], bh = data[3 * n + i];
      var x1 = (cx - bw / 2 - lb.dx) / lb.r, y1 = (cy - bh / 2 - lb.dy) / lb.r;
      var x2 = (cx + bw / 2 - lb.dx) / lb.r, y2 = (cy + bh / 2 - lb.dy) / lb.r;
      x1 = Math.max(0, Math.min(w, x1)); x2 = Math.max(0, Math.min(w, x2));
      y1 = Math.max(0, Math.min(h, y1)); y2 = Math.max(0, Math.min(h, y2));
      if (x2 - x1 < 1 || y2 - y1 < 1) continue;
      cands.push({ cls: cls, score: best, box: [x1, y1, x2, y2] });
    }
    cands.sort(function (a, b) { return b.score - a.score; });
    var keep = [];
    for (var k = 0; k < cands.length && keep.length < maxDet; k++) {
      var ok = true;
      for (var j = 0; j < keep.length; j++) {
        if (keep[j].cls === cands[k].cls && iou(keep[j].box, cands[k].box) > iouThr) { ok = false; break; }
      }
      if (ok) keep.push(cands[k]);
    }
    return keep.map(function (d) {
      var b = d.box;
      return { class: names[d.cls] || String(d.cls), score: d.score, bbox: [b[0], b[1], b[2] - b[0], b[3] - b[1]] };
    });
  }

  /* RGBA 픽셀(size x size) -> CHW Float32 0~1 */
  function toTensorData(rgba, size) {
    var area = size * size, out = new Float32Array(3 * area);
    for (var p = 0; p < area; p++) {
      out[p] = rgba[p * 4] / 255; out[area + p] = rgba[p * 4 + 1] / 255; out[2 * area + p] = rgba[p * 4 + 2] / 255;
    }
    return out;
  }

  /* ---------- 브라우저 전용 ---------- */
  function createDetector(modelUrl, size, names, label) {
    size = size || 320;
    var cv = document.createElement('canvas'); cv.width = cv.height = size;
    var cx = cv.getContext('2d', { willReadFrequently: true });
    return root.ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
      .then(function (session) {
        var inName = session.inputNames[0], outName = session.outputNames[0];
        return {
          name: label || 'YOLO11n',
          detect: function (video, maxDet, conf) {
            var w = video.videoWidth, h = video.videoHeight, lb = letterbox(w, h, size);
            cx.fillStyle = 'rgb(114,114,114)'; cx.fillRect(0, 0, size, size);
            cx.drawImage(video, 0, 0, w, h, lb.dx, lb.dy, lb.nw, lb.nh);
            var px = cx.getImageData(0, 0, size, size).data;
            var feeds = {}; feeds[inName] = new root.ort.Tensor('float32', toTensorData(px, size), [1, 3, size, size]);
            return session.run(feeds).then(function (res) {
              var o = res[outName];
              return postprocess(o.data, o.dims[2], lb, w, h, conf, 0.45, maxDet, names);
            });
          }
        };
      });
  }

  var api = { NAMES: NAMES, letterbox: letterbox, iou: iou, postprocess: postprocess, toTensorData: toTensorData, createDetector: createDetector };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YOLO = api;
})(typeof window !== 'undefined' ? window : globalThis);
