/* GuardianVision web - 메타 퀘스트 AR 모드 (WebXR immersive-ar 패스스루)
   - 눈앞(약 1.2m)에 인식 화면 패널, 고개를 돌리면 천천히 따라옴
   - 왼쪽 물체 → 왼쪽 컨트롤러 진동, 오른쪽 → 오른쪽, 정면 → 양쪽
   - 트리거: 보행용/구분별 전환 · 그립: 음성/주파수 전환 */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

const GVXR = { active: false, session: null };
window.GVXR = GVXR;

GVXR.checkSupport = async function () {
  try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch (e) { return false; }
};

/* 진동: pattern = {ms:[켜짐,꺼짐,켜짐...], amp} */
GVXR.pulse = function (side, pattern) {
  const s = GVXR.session; if (!s) return false;
  let fired = false;
  for (const src of s.inputSources) {
    const hand = src.handedness;                 // 'left' | 'right'
    if (side === 'left' && hand !== 'left') continue;
    if (side === 'right' && hand !== 'right') continue;
    const gp = src.gamepad; if (!gp) continue;
    const act = gp.hapticActuators && gp.hapticActuators[0];
    let t = 0;
    pattern.ms.forEach((ms, i) => {
      if (i % 2 === 0) {
        setTimeout(() => {
          try {
            if (act && act.pulse) act.pulse(pattern.amp, ms);
            else if (gp.vibrationActuator) gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: pattern.amp, weakMagnitude: pattern.amp });
          } catch (e) {}
        }, t);
      }
      t += ms;
    });
    fired = true;
  }
  return fired;
};

let renderer, scene, camera, panel, hudCanvas, hudCtx, hudTex;
const W = 1024, H = 640;

function setup() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 0);           // 투명 → 패스스루가 보임
  renderer.xr.enabled = true;
  renderer.domElement.style.display = 'none';
  document.body.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 50);

  hudCanvas = document.createElement('canvas'); hudCanvas.width = W; hudCanvas.height = H;
  hudCtx = hudCanvas.getContext('2d');
  hudTex = new THREE.CanvasTexture(hudCanvas); hudTex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(0.8, 0.8 * H / W);
  panel = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: hudTex, transparent: true }));
  scene.add(panel);
}

const tmpPos = new THREE.Vector3(), tmpQuat = new THREE.Quaternion(), fwd = new THREE.Vector3();
function placePanel(lerp) {
  const cam = renderer.xr.getCamera();
  cam.getWorldPosition(tmpPos); cam.getWorldQuaternion(tmpQuat);
  fwd.set(0, -0.12, -1).applyQuaternion(tmpQuat).normalize();
  const target = tmpPos.clone().addScaledVector(fwd, 1.2);
  panel.position.lerp(target, lerp);
  panel.lookAt(tmpPos);
}

GVXR.start = async function () {
  if (!navigator.xr) throw new Error('WebXR을 지원하지 않는 브라우저예요');
  if (!renderer) setup();
  if (window.GVAPP) window.GVAPP.ensureAudio();
  const session = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor'] });
  GVXR.session = session; GVXR.active = true;
  renderer.xr.setReferenceSpaceType('local');
  await renderer.xr.setSession(session);
  let first = true;

  session.addEventListener('select', () => window.GVAPP && window.GVAPP.toggleGuide());
  session.addEventListener('squeeze', () => window.GVAPP && window.GVAPP.toggleUser());
  session.addEventListener('end', () => {
    GVXR.active = false; GVXR.session = null; renderer.setAnimationLoop(null);
    if (window.GVAPP) window.GVAPP.setBanner('AR 모드 종료');
  });

  renderer.setAnimationLoop(() => {
    hudCtx.clearRect(0, 0, W, H);
    if (window.GVAPP) window.GVAPP.drawHud(hudCtx, W, H);
    hudTex.needsUpdate = true;
    placePanel(first ? 1 : 0.04); first = false;
    renderer.render(scene, camera);
  });
  if (window.GVAPP) window.GVAPP.setBanner('AR 모드 실행 중 (트리거: 안내 방식 · 그립: 음성/주파수)');
};
