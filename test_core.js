const GV = require('./core.js'); const assert = require('assert');
const R = (x, y, w, h) => ({ x, y, w, h }); const D = (label, rect, signal) => ({ label, score: .9, rect, signal });
// 7구분
assert.strictEqual(GV.cat7('bus'), 'vehicle'); assert.strictEqual(GV.cat7('traffic light'), 'signal');
assert.strictEqual(GV.cat7('tactile_paving'), 'crosswalk'); assert.strictEqual(GV.cat7('chair'), 'other');
assert.strictEqual(Object.keys(GV.CATS).length, 7);
// 거리 3단계
assert.strictEqual(GV.stageOf(D('person', R(.4,.4,.1,.2))), 0);
assert.strictEqual(GV.stageOf(D('person', R(.4,.3,.1,.3))), 1);
assert.strictEqual(GV.stageOf(D('person', R(.4,.2,.2,.6))), 2);
assert.strictEqual(GV.stageOf(D('car', R(.4,.3,.2,.2))), 1);
assert.strictEqual(GV.stageOf(D('car', R(.4,.3,.3,.4))), 2);
assert.strictEqual(GV.stageOf(D('traffic light', R(.8,.1,.05,.1), 'red')), 2);
assert.strictEqual(GV.stageOf(D('traffic light', R(.8,.1,.05,.1), null)), 0);
assert.strictEqual(GV.stageOf(D('suitcase', R(.4,.7,.1,.15))), 2);
assert.strictEqual(GV.stageOf(D('chair', R(.4,.2,.3,.7))), 0);   // 기타는 화면만
// 추적 + 옆 접근
let tr = new GV.Tracker(), out;
out = tr.update([D('person', R(.05,.4,.1,.20))], 0);
assert.strictEqual(out[0].stage, 0);
out = tr.update([D('person', R(.05,.38,.1,.22))], 0.3);
out = tr.update([D('person', R(.04,.35,.11,.26))], 0.7);
assert.strictEqual(out.length, 1); assert.strictEqual(out[0].id, 1);
assert.ok(out[0].sideApproach, 'left approach'); assert.strictEqual(out[0].stage, 2);   // 1단계 -> 2단계로 올라감
assert.ok(GV.labelFor(out[0]).startsWith('왼쪽에서 접근'));
// 정면에서 커지는 건 옆 접근 아님
tr = new GV.Tracker(); tr.update([D('person', R(.45,.4,.1,.26))], 0); out = tr.update([D('person', R(.44,.35,.12,.34))], 0.6);
assert.strictEqual(out[0].sideApproach, false); assert.strictEqual(out[0].stage, 1);
// 오래 안 보이면 추적 삭제
tr.update([], 2.0); assert.strictEqual(tr.tracks.length, 0);
// 알림 스케줄: 가까이는 한 번, 위험은 반복
tr = new GV.Tracker();
let ts = tr.update([D('person', R(.45,.3,.1,.3)), D('car', R(.1,.2,.3,.45)), D('chair', R(.7,.2,.2,.7))], 0);
let s = GV.schedule(ts, 0, 'explore');
assert.deepStrictEqual(s.top.map(t => t.cat), ['vehicle', 'person']);   // 위험 차 > 가까운 사람, 기타 제외
assert.strictEqual(s.events.length, 2); assert.ok(s.events[0].vib); assert.ok(!s.events[1].vib);
s = GV.schedule(ts, 0.1, 'explore'); assert.strictEqual(s.events.length, 0);           // 너무 이르면 없음
s = GV.schedule(ts, 1.0, 'explore'); assert.deepStrictEqual(s.events.map(e => e.cat), ['vehicle']); // 사람은 이미 알림
// 보행용: 1개만, 사람은 진동만
tr = new GV.Tracker(); ts = tr.update([D('person', R(.45,.3,.1,.3))], 0);
s = GV.schedule(ts, 0, 'walk'); assert.strictEqual(s.events.length, 1); assert.ok(s.events[0].vib && !s.events[0].sound);
tr = new GV.Tracker(); ts = tr.update([D('car', R(.1,.2,.3,.45)), D('person', R(.45,.3,.1,.3))], 0);
assert.strictEqual(GV.schedule(ts, 0, 'walk').events.length, 1);
// 진동·주파수
assert.deepStrictEqual(GV.vibration('person').ms, [120, 100, 120]);
assert.strictEqual(GV.frequencyFor(2, null), 620); assert.deepStrictEqual(GV.recommendFrom(GV.SAMPLE), { freq1: 1000, freq2: 500, freq3: 250 });
assert.strictEqual(GV.levelToHearingDb(3), 30); assert.ok(Math.abs(GV.dbfsToGain(-20) - 0.1) < 1e-9);
// 신호가 빨강→초록으로 바뀌면 다시 안내
tr = new GV.Tracker(); let st = tr.update([D('traffic light', R(.5,.1,.05,.1), 'red')], 0); GV.schedule(st, 0, 'walk');
st = tr.update([D('traffic light', R(.5,.1,.05,.1), 'green')], 0.5); s = GV.schedule(st, 0.5, 'walk');
assert.strictEqual(s.events.length, 1); assert.ok(s.events[0].label.includes('초록불'));
// 보행용: 이미 안내한 '가까이' 물체 때문에 다음 물체가 막히지 않음
tr = new GV.Tracker(); st = tr.update([D('person', R(.45,.3,.1,.3))], 0); GV.schedule(st, 0, 'walk');
st = tr.update([D('person', R(.45,.3,.1,.3)), D('pole', R(.8,.2,.03,.6))], 0.3); s = GV.schedule(st, 0.3, 'walk');
assert.strictEqual(s.events.length, 1); assert.strictEqual(s.events[0].cat, 'pole');
console.log('core.js tests passed');
