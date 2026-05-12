import './style.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import {
  FilesetResolver,
  HandLandmarker,
} from '@mediapipe/tasks-vision';

const canvas = document.querySelector('#scene');
const video = document.querySelector('#webcam');
const statusDot = document.querySelector('#statusDot');
const statusText = document.querySelector('#statusText');
const startButton = document.querySelector('#startButton');
const objectButtons = document.querySelectorAll('[data-object]');
const appBuildId = 'monochrome-webcam-panel-20260511-001';
const publicBaseUrl = new URL(import.meta.env.BASE_URL || './', window.location.href);
const externalShape1Url = new URL('external-data/models/shape1.glb', publicBaseUrl).href;
const externalShape2Url = new URL('external-data/models/shape2.glb', publicBaseUrl).href;
const environmentMapUrl = new URL('HDR/church_meeting_room_2k.hdr', publicBaseUrl).href;

if (window.location.protocol !== 'file:') {
  const currentUrl = new URL(window.location.href);
  if (currentUrl.searchParams.get('v') !== appBuildId) {
    currentUrl.searchParams.set('v', appBuildId);
    window.location.replace(currentUrl);
  }
}
const gltfLoader = new GLTFLoader();
const rgbeLoader = new RGBELoader();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  100,
);
camera.position.set(0, 0, 4);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const shapeMaterials = {
  cube: new THREE.MeshStandardMaterial({
    color: 0x0f7f9f,
    emissive: 0x01080d,
    roughness: 0.34,
    metalness: 0.24,
    envMapIntensity: 0.35,
  }),
  letter: new THREE.MeshPhysicalMaterial({
    color: 0xc9c3b8,
    emissive: 0x0a0a0a,
    roughness: 0.18,
    metalness: 1,
    clearcoat: 0.7,
    clearcoatRoughness: 0.12,
    specularIntensity: 1,
    envMapIntensity: 1.65,
  }),
  knot: new THREE.MeshStandardMaterial({
    color: 0x238f43,
    emissive: 0x010b03,
    roughness: 0.36,
    metalness: 0.22,
    envMapIntensity: 0.32,
  }),
};

let activeKind = 'cube';
let objectCount = 1;
let objectCountDirection = 1;
let objectRoot = new THREE.Group();
let externalShape1Object;
let externalShape2Object;
let isObjectLayoutUpdating = false;
let needsObjectLayoutUpdate = false;
let lastClapAt = 0;
let lastGestureShapeSwitchAt = 0;
let wasOpenHand = false;
let handsWereSeparated = true;
let previousHandDistance = Infinity;
scene.add(objectRoot);
setObject('cube');

const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
keyLight.position.set(3, 4, 5);
scene.add(keyLight);

const fillLight = new THREE.PointLight(0x8a7cff, 3, 10);
fillLight.position.set(-3, -2, 3);
scene.add(fillLight);

function loadEnvironmentMap() {
  rgbeLoader.load(
    `${environmentMapUrl}?build=${appBuildId}`,
    (texture) => {
      texture.mapping = THREE.EquirectangularReflectionMapping;
      scene.environment = texture;
    },
    undefined,
    (error) => {
      console.warn('Environment map could not be loaded', error);
    },
  );
}

loadEnvironmentMap();

scene.add(new THREE.AmbientLight(0xffffff, 0.85));

let handLandmarker;
let lastVideoTime = -1;
let handState = null;
let handDepthReference = null;
let lastSeenAt = 0;
let handControlWeight = 0;
let lastVisionErrorAt = 0;
let isCameraStarting = false;
let isCameraReady = false;
const lostHandDelayMs = 450;

function setStatus(message, mode = 'loading') {
  statusText.textContent = message;
  statusDot.dataset.mode = mode;
}

async function setupCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 640 },
      height: { ideal: 480 },
      facingMode: 'user',
    },
    audio: false,
  });

  video.srcObject = stream;

  await new Promise((resolve) => {
    video.onloadedmetadata = resolve;
  });
  await video.play();
}

async function setupHandLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm',
  );

  const options = {
    baseOptions: {
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.55,
  };

  try {
    handLandmarker = await HandLandmarker.createFromOptions(vision, options);
  } catch (error) {
    console.warn('GPU hand tracking setup failed, retrying with CPU', error);
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      ...options,
      baseOptions: {
        ...options.baseOptions,
        delegate: 'CPU',
      },
    });
  }
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function readHand() {
  if (!isCameraReady || !handLandmarker || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    return;
  }

  if (video.currentTime === lastVideoTime) {
    return;
  }

  lastVideoTime = video.currentTime;

  let result;
  try {
    result = handLandmarker.detectForVideo(video, performance.now());
  } catch (error) {
    const now = performance.now();
    handState = null;

    if (now - lastVisionErrorAt > 1000) {
      console.warn('Hand tracking skipped this frame', error);
      lastVisionErrorAt = now;
    }

    return;
  }

  const landmarks = result.landmarks?.[0];

  if (!landmarks) {
    handState = null;
    return;
  }

  const indexTip = landmarks[8];
  const handScale = Math.max(distance(landmarks[0], landmarks[9]), 0.001);

  if (!handDepthReference) {
    handDepthReference = handScale;
  } else {
    const depthRatio = handScale / handDepthReference;

    if (Math.abs(depthRatio - 1) < 0.18) {
      handDepthReference = THREE.MathUtils.lerp(handDepthReference, handScale, 0.02);
    }
  }

  handState = {
    x: indexTip.x,
    y: indexTip.y,
    depthRatio: handScale / handDepthReference,
  };
  lastSeenAt = performance.now();

  try {
    detectOpenFistCountCycle(landmarks);
    detectClap(result.landmarks);
  } catch (error) {
    console.warn('Hand gesture detection skipped this frame', error);
  }
}

function createCubeFallback() {
  return new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), shapeMaterials.cube);
}

async function loadExternalShape1Object() {
  if (externalShape1Object) {
    return externalShape1Object.clone(true);
  }

  const response = await fetch(`${externalShape1Url}?build=${appBuildId}&t=${Date.now()}`, {
    cache: 'reload',
    headers: {
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to load ${externalShape1Url}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const gltf = await new Promise((resolve, reject) => {
    gltfLoader.parse(arrayBuffer, new URL('.', externalShape1Url).href, resolve, reject);
  });

  externalShape1Object = normalizeLoadedObject(gltf.scene, { preserveOriginalData: true });
  prepareShape1OriginalShading(externalShape1Object);
  return externalShape1Object.clone(true);
}

async function loadExternalShape2Object() {
  if (externalShape2Object) {
    return externalShape2Object.clone(true);
  }

  const response = await fetch(`${externalShape2Url}?build=${appBuildId}&t=${Date.now()}`, {
    cache: 'reload',
    headers: {
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to load ${externalShape2Url}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const gltf = await new Promise((resolve, reject) => {
    gltfLoader.parse(arrayBuffer, new URL('.', externalShape2Url).href, resolve, reject);
  });

  externalShape2Object = normalizeLoadedObject(gltf.scene);
  applyShape2GlassMaterial(externalShape2Object);
  return externalShape2Object.clone(true);
}

function applyShape2GlassMaterial(object) {
  object.traverse((child) => {
    if (!child.isMesh) {
      return;
    }

    child.material = shapeMaterials.letter;
    child.renderOrder = 2;
  });
}

function prepareShape1OriginalShading(object) {
  object.traverse((child) => {
    if (!child.isMesh) {
      return;
    }

    const materials = Array.isArray(child.material) ? child.material : [child.material];

    materials.forEach((material) => {
      if (!material) {
        return;
      }

      if (child.geometry?.hasAttribute('color')) {
        material.vertexColors = true;
      }

      material.needsUpdate = true;
    });
  });
}

function normalizeLoadedObject(object, options = {}) {
  const { preserveOriginalData = false } = options;
  const wrapper = new THREE.Group();
  const content = preserveOriginalData ? new THREE.Group() : object;

  if (preserveOriginalData) {
    content.add(object);
    wrapper.add(content);
  } else {
    wrapper.add(object);
  }

  const box = new THREE.Box3().setFromObject(wrapper);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxSize = Math.max(size.x, size.y, size.z, 0.001);

  content.position.sub(center);
  wrapper.scale.setScalar(1.7 / maxSize);

  if (!preserveOriginalData) {
    wrapper.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
  }

  return wrapper;
}

function createKnot() {
  const geometry = new THREE.TorusKnotGeometry(0.82, 0.22, 160, 24, 2, 3);
  const mesh = new THREE.Mesh(geometry, shapeMaterials.knot);
  mesh.scale.setScalar(0.8);
  return mesh;
}

function createShape2Fallback() {
  const group = new THREE.Group();
  const legGeometry = new THREE.BoxGeometry(0.28, 1.95, 0.42);
  const barGeometry = new THREE.BoxGeometry(0.98, 0.24, 0.44);

  const leftLeg = new THREE.Mesh(legGeometry, shapeMaterials.letter);
  leftLeg.position.set(-0.36, 0, 0);
  leftLeg.rotation.z = -0.22;

  const rightLeg = new THREE.Mesh(legGeometry, shapeMaterials.letter);
  rightLeg.position.set(0.36, 0, 0);
  rightLeg.rotation.z = 0.22;

  const crossBar = new THREE.Mesh(barGeometry, shapeMaterials.letter);
  crossBar.position.set(0, -0.18, 0.02);

  group.add(leftLeg, rightLeg, crossBar);
  group.scale.setScalar(1.15);
  return group;
}

async function createObjectInstance(kind) {
  if (kind === 'cube') {
    try {
      return await loadExternalShape1Object();
    } catch (error) {
      console.warn('Using Shape 1 fallback', error);
      return createCubeFallback();
    }
  }

  if (kind === 'letter') {
    try {
      return await loadExternalShape2Object();
    } catch (error) {
      console.warn('Using Shape 2 fallback', error);
      return createShape2Fallback();
    }
  }

  if (kind === 'knot') {
    return createKnot();
  }

  return createCubeFallback();
}

async function rebuildObjects() {
  if (isObjectLayoutUpdating) {
    needsObjectLayoutUpdate = true;
    return;
  }

  isObjectLayoutUpdating = true;
  needsObjectLayoutUpdate = false;
  const requestedKind = activeKind;
  const requestedCount = objectCount;

  try {
    const layout = getObjectLayout(requestedCount);
    const nextObjects = [];

    for (let index = 0; index < requestedCount; index += 1) {
      const object = await createObjectInstance(requestedKind);
      const position = layout.positions[index];
      object.position.set(position.x, position.y, 0);
      object.scale.multiplyScalar(layout.itemScale);
      nextObjects.push(object);
    }

    if (requestedKind === activeKind && requestedCount === objectCount) {
      objectRoot.clear();
      nextObjects.forEach((object) => objectRoot.add(object));
    } else {
      needsObjectLayoutUpdate = true;
    }
  } catch (error) {
    console.error(error);
    setStatus('Object rebuild failed; keeping previous objects', 'error');
  } finally {
    isObjectLayoutUpdating = false;
  }

  if (needsObjectLayoutUpdate) {
    void rebuildObjects();
  }
}

function getObjectLayout(count) {
  const layouts = {
    1: { columns: 1, rows: 1 },
    2: { columns: 2, rows: 2 },
    4: { columns: 2, rows: 2 },
    8: { columns: 4, rows: 2 },
    16: { columns: 4, rows: 4 },
  };
  const layout = layouts[count] ?? layouts[1];
  const baseSpacing = 1.9;
  const spacingMultiplier = count === 16 ? 2 : 1;
  const spacing = count <= 1 ? 0 : baseSpacing * (2 / count) * spacingMultiplier;
  const usableWidth = 3.45;
  const usableHeight = 2.75;
  const baseItemScale = Math.min(
    1,
    usableWidth / Math.max(1, layout.columns * spacing),
    usableHeight / Math.max(1, layout.rows * spacing),
  );
  const maxObjectExtent = 1.7;
  const noTouchScale = count === 1 ? 1 : (spacing * 0.72) / maxObjectExtent;
  const countScaleMultiplier = count === 16 ? 2 : 1;
  const itemScale = count === 1
    ? baseItemScale
    : Math.min(baseItemScale * 0.72 * countScaleMultiplier, noTouchScale);

  if (count === 1) {
    return { ...layout, itemScale, positions: [{ x: 0, y: 0 }] };
  }

  if (count === 2) {
    return {
      ...layout,
      itemScale,
      positions: [
        { x: -spacing / 2, y: 0 },
        { x: spacing / 2, y: 0 },
      ],
    };
  }

  const positions = [];

  for (let row = 0; row < layout.rows; row += 1) {
    for (let column = 0; column < layout.columns; column += 1) {
      if (positions.length >= count) {
        break;
      }

      positions.push({
        x: (column - (layout.columns - 1) / 2) * spacing,
        y: ((layout.rows - 1) / 2 - row) * spacing,
      });
    }
  }

  return { ...layout, itemScale, positions };
}

async function setObject(kind) {
  activeKind = kind;
  objectRoot.rotation.set(0, 0, 0);
  objectRoot.scale.setScalar(1);

  objectButtons.forEach((button) => {
    button.classList.toggle('is-active', button.dataset.object === kind);
  });

  if (kind === 'letter') {
    try {
      externalShape2Object = undefined;
      setStatus('Loading Shape 2 GLB...', 'loading');
      await loadExternalShape2Object();
    } catch (error) {
      console.error(error);
      setStatus('Using Shape 2 fallback', 'idle');
    }
  } else if (kind === 'cube') {
    try {
      externalShape1Object = undefined;
      setStatus('Loading Shape 1 GLB...', 'loading');
      await loadExternalShape1Object();
    } catch (error) {
      console.error(error);
      setStatus('Using Shape 1 fallback', 'idle');
    }
  }

  await rebuildObjects();

  if (!isCameraReady) {
    setStatus('Press WebCam ON', 'idle');
  }
}

function getPalmCenter(landmarks) {
  const indices = [0, 5, 9, 13, 17];
  return indices.reduce(
    (center, index) => ({
      x: center.x + landmarks[index].x / indices.length,
      y: center.y + landmarks[index].y / indices.length,
      z: center.z + landmarks[index].z / indices.length,
    }),
    { x: 0, y: 0, z: 0 },
  );
}

function isFingerExtended(landmarks, tipIndex, pipIndex) {
  return landmarks[tipIndex].y < landmarks[pipIndex].y - 0.015;
}

function detectOpenFistCountCycle(landmarks) {
  const now = performance.now();
  const indexExtended = isFingerExtended(landmarks, 8, 6);
  const middleExtended = isFingerExtended(landmarks, 12, 10);
  const ringExtended = isFingerExtended(landmarks, 16, 14);
  const pinkyExtended = isFingerExtended(landmarks, 20, 18);
  const extendedCount = [indexExtended, middleExtended, ringExtended, pinkyExtended].filter(Boolean).length;
  const isOpenHand = extendedCount >= 3;
  const isFist = extendedCount <= 1;

  if (isOpenHand) {
    wasOpenHand = true;
    return;
  }

  if (!wasOpenHand || !isFist || now - lastGestureShapeSwitchAt < 500) {
    return;
  }

  lastGestureShapeSwitchAt = now;
  wasOpenHand = false;
  cycleObjectCount();
  rebuildObjects();
}

function cycleShape() {
  const shapeCycle = ['cube', 'letter', 'knot'];
  const currentIndex = Math.max(0, shapeCycle.indexOf(activeKind));
  const nextKind = shapeCycle[(currentIndex + 1) % shapeCycle.length];

  void setObject(nextKind);
}

function detectClap(hands) {
  if (!hands || hands.length < 2) {
    handsWereSeparated = true;
    previousHandDistance = Infinity;
    return;
  }

  const firstPalm = getPalmCenter(hands[0]);
  const secondPalm = getPalmCenter(hands[1]);
  const palmDistance = Math.hypot(firstPalm.x - secondPalm.x, firstPalm.y - secondPalm.y);
  const wristDistance = Math.hypot(hands[0][0].x - hands[1][0].x, hands[0][0].y - hands[1][0].y);
  const indexBaseDistance = Math.hypot(hands[0][5].x - hands[1][5].x, hands[0][5].y - hands[1][5].y);
  const handScaleA = distance(hands[0][0], hands[0][9]);
  const handScaleB = distance(hands[1][0], hands[1][9]);
  const adaptiveThreshold = Math.max(0.24, (handScaleA + handScaleB) * 1.25);
  const closestHandDistance = Math.min(palmDistance, wristDistance, indexBaseDistance);
  const contactThreshold = adaptiveThreshold;
  const separationThreshold = adaptiveThreshold * 1.25;
  const isHandsTogether = closestHandDistance < contactThreshold;
  const isHandsSeparated = closestHandDistance > separationThreshold;
  const now = performance.now();

  if (isHandsTogether && handsWereSeparated && now - lastClapAt > 1000) {
    lastClapAt = now;
    cycleShape();
    handsWereSeparated = false;
  }

  if (isHandsSeparated) {
    handsWereSeparated = true;
  }

  previousHandDistance = closestHandDistance;
}

function cycleObjectCount() {
  if (objectCount >= 16) {
    objectCountDirection = -1;
  } else if (objectCount <= 1) {
    objectCountDirection = 1;
  }

  objectCount = objectCountDirection > 0 ? objectCount * 2 : objectCount / 2;

  if (objectCount >= 16) {
    objectCount = 16;
    objectCountDirection = -1;
  } else if (objectCount <= 1) {
    objectCount = 1;
    objectCountDirection = 1;
  }
}

function updateObject(delta) {
  const handIsVisible = handState && performance.now() - lastSeenAt < lostHandDelayMs;
  const targetHandWeight = handIsVisible ? 1 : 0;
  const blendSpeed = targetHandWeight > handControlWeight ? 5.5 : 2.8;
  const blendAmount = 1 - Math.exp(-delta * blendSpeed);

  handControlWeight = THREE.MathUtils.lerp(handControlWeight, targetHandWeight, blendAmount);

  if (handIsVisible) {
    const targetY = THREE.MathUtils.mapLinear(handState.x, 0, 1, Math.PI, -Math.PI);
    const targetX = THREE.MathUtils.mapLinear(handState.y, 0, 1, -Math.PI * 0.75, Math.PI * 0.75);
    const expandScaleByCount = {
      1: 1.45,
      2: 1.75,
      4: 2.1,
      8: 2.65,
      16: 3.35,
    };
    const maxScale = expandScaleByCount[objectCount] ?? 2.25;
    const targetScale = THREE.MathUtils.clamp(1 / (handState.depthRatio ** 1.35), 0.55, maxScale);
    const handLerp = 0.18 * handControlWeight;

    objectRoot.rotation.y = THREE.MathUtils.lerp(objectRoot.rotation.y, targetY, handLerp);
    objectRoot.rotation.x = THREE.MathUtils.lerp(objectRoot.rotation.x, targetX, handLerp);
    objectRoot.scale.setScalar(THREE.MathUtils.lerp(objectRoot.scale.x, targetScale, 0.18));

    setStatus(
      handState.depthRatio > 1.12
        ? 'Hand closer: scaling down'
        : handState.depthRatio < 0.9
          ? 'Hand farther: scaling up'
          : 'Hand detected: move your hand to rotate',
      'active',
    );
  }

  if (handControlWeight < 0.99) {
    const autoWeight = 1 - handControlWeight;
    objectRoot.rotation.x += delta * 0.45 * autoWeight;
    objectRoot.rotation.y += delta * 0.65 * autoWeight;
  }

  if (!handIsVisible) {
    objectRoot.scale.setScalar(THREE.MathUtils.lerp(objectRoot.scale.x, 1, 0.08));
    if (isCameraReady) {
      setStatus('No hand detected: auto rotating', 'idle');
    }
  }
}

function animate(previousTime = performance.now()) {
  const currentTime = performance.now();
  const delta = (currentTime - previousTime) / 1000;

  try {
    readHand();
    updateObject(delta);
    renderer.render(scene, camera);
  } catch (error) {
    console.warn('Animation frame skipped', error);
  } finally {
    requestAnimationFrame(() => animate(currentTime));
  }
}

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

window.addEventListener('resize', resize);

async function start() {
  if (isCameraStarting || isCameraReady) {
    return;
  }

  isCameraStarting = true;
  startButton.disabled = true;

  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('Camera API is not available in this browser', 'error');
    isCameraStarting = false;
    startButton.hidden = false;
    startButton.disabled = false;
    return;
  }

  try {
    setStatus('Checking camera permission...', 'loading');
    await setupCamera();
    setStatus('Loading hand tracking model...', 'loading');
    await setupHandLandmarker();
    isCameraReady = true;
    setStatus('Ready: show your hand to the camera', 'active');
    startButton.textContent = 'WebCam OFF';
    startButton.hidden = false;
    startButton.disabled = false;
  } catch (error) {
    console.error(error);
    const message = error?.name === 'NotAllowedError'
      ? 'Camera permission was denied. Check browser camera settings and try again.'
      : 'Failed to load the hand tracking model. Check your network and try again.';

    setStatus(message, 'error');
    startButton.hidden = false;
    startButton.disabled = false;
  } finally {
    isCameraStarting = false;
  }
}

function stopCamera() {
  if (!isCameraReady && !isCameraStarting) {
    return;
  }

  const stream = video.srcObject;

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
  }

  video.srcObject = null;
  handState = null;
  handDepthReference = null;
  isCameraReady = false;
  isCameraStarting = false;
  handControlWeight = 0;
  startButton.textContent = 'WebCam ON';
  startButton.hidden = false;
  startButton.disabled = false;
  setStatus('Press WebCam ON', 'idle');
}

setStatus('Press WebCam ON', 'idle');
startButton.addEventListener('click', () => {
  if (isCameraReady || isCameraStarting) {
    stopCamera();
  } else {
    start();
  }
});
objectButtons.forEach((button) => {
  button.addEventListener('click', () => setObject(button.dataset.object));
});
animate();
