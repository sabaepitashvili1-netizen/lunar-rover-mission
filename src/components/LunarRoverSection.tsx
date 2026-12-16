import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Compass,
  Grid,
  Lightbulb,
  Play,
  RotateCcw,
  Square,
  Sun,
  Wrench,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

type StudioCamMode = 'orbit' | 'follow' | 'mast';
type PartKey = 'all' | 'chassis' | 'suspension' | 'solar' | 'mast' | 'arm' | 'antenna';

const PART_DETAILS: Record<PartKey, string> = {
  all: '6-ბორბლიანი მთვარის როვერი: Rocker-Bogie საკიდარი, ოქროსფერი MLI თერმული იზოლაცია, სტერეო ანძა LiDAR-ით და გრუნტის ამღები მკლავი.',
  chassis: 'თერმული შასი (MLI): მრავალფენიანი კაპტონის ოქროსფერი იზოლაცია იცავს ბორტ-კომპიუტერსა და ბატარეებს მთვარის ტემპერატურული რყევებისგან.',
  suspension: 'Rocker-Bogie საკიდარი და 6 ბორბალი: წინა/უკანა 4-ბორბლიანი საჭე და გრუნტის ჩაჭიდების ნაჭდევები.',
  solar: 'მზის პანელების ფრთები: გაშლადი ფოტოელემენტები მთვარის დღის კვებისთვის.',
  mast: 'სტერეო კამერის ანძა და LiDAR: 360°-იანი სკანირება და პირველი პირის ხედი.',
  arm: '3-ღერძიანი რობოტული მკლავი: რეგოლითის ამღები ციცხვით.',
  antenna: 'პარაბოლური ანტენა: მაღალი გაძლიერების კავშირი დედამიწასთან.',
};

const CRATERS = [
  { x: 10, z: 12, r: 5.5, depth: 1.1 },
  { x: -14, z: 8, r: 7.0, depth: 1.4 },
  { x: 16, z: -15, r: 6.2, depth: 1.2 },
  { x: -12, z: -18, r: 4.5, depth: 0.85 },
  { x: 4, z: -9, r: 3.2, depth: 0.55 },
  { x: -25, z: 22, r: 8.5, depth: 1.6 },
  { x: 26, z: 20, r: 6.0, depth: 1.1 },
];

function getTerrainHeight(x: number, z: number): number {
  let h =
    Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.55 +
    Math.sin(x * 0.22 + z * 0.17) * 0.18;
  for (let i = 0; i < CRATERS.length; i++) {
    const c = CRATERS[i];
    const dx = x - c.x;
    const dz = z - c.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < c.r * 1.35) {
      const norm = dist / c.r;
      if (norm < 1.0) {
        h -= c.depth * (1.0 - norm * norm);
      } else {
        const rim = 1.0 - (norm - 1.0) / 0.35;
        h += c.depth * 0.22 * rim;
      }
    }
  }
  return h;
}

function makeSolarTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0f2547';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 1.5;
    for (let x = 0; x <= 256; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 128);
      ctx.stroke();
    }
    for (let y = 0; y <= 128; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.lineWidth = 0.7;
    for (let x = 8; x < 256; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 128);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeFoilTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#c89b2b';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 450; i++) {
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      const s = 4 + Math.random() * 10;
      ctx.fillStyle =
        Math.random() > 0.5 ? 'rgba(255,230,130,0.28)' : 'rgba(120,75,10,0.28)';
      ctx.fillRect(x, y, s, s * 0.6);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeRegolithTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#52565e';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 6000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 0.8 + Math.random() * 2.4;
      const v = 55 + Math.floor(Math.random() * 55);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      ctx.fillRect(x, y, r, r);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

export function LunarRoverSection() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sectionActiveRef = useRef(false);

  const [autopilot, setAutopilot] = useState(false);
  const [lightsOn, setLightsOn] = useState(true);
  const [solarDeployed, setSolarDeployed] = useState(true);
  const [armExtended, setArmExtended] = useState(false);
  const [exploded, setExploded] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [camMode, setCamMode] = useState<StudioCamMode>('orbit');
  const [selectedPart, setSelectedPart] = useState<PartKey>('all');
  const [contextLost, setContextLost] = useState(false);
  const [stats, setStats] = useState({ speed: 0, tiltDeg: 0, distanceM: 0 });

  const stateRef = useRef({
    x: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    distance: 0,
    wheelAngle: 0,
    steerAngle: 0,
    autopilot: false,
    lightsOn: true,
    solarDeployed: true,
    solarProgress: 1,
    armExtended: false,
    armProgress: 0,
    exploded: false,
    explodeProgress: 0,
    wireframe: false,
    camMode: 'orbit' as StudioCamMode,
    selectedPart: 'all' as PartKey,
    keys: { up: false, down: false, left: false, right: false },
  });

  stateRef.current.autopilot = autopilot;
  stateRef.current.lightsOn = lightsOn;
  stateRef.current.solarDeployed = solarDeployed;
  stateRef.current.armExtended = armExtended;
  stateRef.current.exploded = exploded;
  stateRef.current.wireframe = wireframe;
  stateRef.current.camMode = camMode;
  stateRef.current.selectedPart = selectedPart;

  const stopFnRef = useRef<(() => void) | null>(null);
  const resetFnRef = useRef<(() => void) | null>(null);
  const syncLightsFnRef = useRef<((on: boolean) => void) | null>(null);
  const syncWireframeFnRef = useRef<((wf: boolean) => void) | null>(null);
  const syncPartFilterFnRef = useRef<((part: PartKey) => void) | null>(null);

  useEffect(() => {
    syncLightsFnRef.current?.(lightsOn);
  }, [lightsOn]);

  useEffect(() => {
    syncWireframeFnRef.current?.(wireframe);
  }, [wireframe]);

  useEffect(() => {
    syncPartFilterFnRef.current?.(selectedPart);
  }, [selectedPart]);

  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setContextLost(true);
      return;
    }

    const initW = container.clientWidth || 800;
    const initH = container.clientHeight || 550;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const dom = renderer.domElement;

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    dom.addEventListener('webglcontextlost', handleContextLost);
    dom.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x02040a);
    scene.fog = new THREE.FogExp2(0x02040a, 0.011);

    const camera = new THREE.PerspectiveCamera(50, initW / initH, 0.1, 300);

    const ambientLight = new THREE.AmbientLight(0x334155, 0.65);
    scene.add(ambientLight);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 2.2);
    sunLight.position.set(25, 32, 18);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 100;
    const d = 28;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    scene.add(sunLight);

    const earthLight = new THREE.DirectionalLight(0x38bdf8, 0.35);
    earthLight.position.set(-20, 14, -22);
    scene.add(earthLight);

    // Starfield skybox
    const starGeo = new THREE.BufferGeometry();
    const starCount = 1600;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 120 + Math.random() * 40;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = Math.abs(r * Math.cos(phi)) + 5;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xe2e8f0,
      size: 0.45,
      sizeAttenuation: true,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    const earthGeo = new THREE.SphereGeometry(3.8, 32, 32);
    const earthMat = new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      emissive: 0x0f172a,
      roughness: 0.6,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    earthMesh.position.set(-48, 36, -65);
    scene.add(earthMesh);

    // Lunar terrain from getTerrainHeight
    const terrainGeo = new THREE.PlaneGeometry(140, 140, 128, 128);
    terrainGeo.rotateX(-Math.PI / 2);
    const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      posAttr.setY(i, getTerrainHeight(vx, vz));
    }
    terrainGeo.computeVertexNormals();

    const regolithTex = makeRegolithTexture();
    const terrainMat = new THREE.MeshStandardMaterial({
      map: regolithTex,
      roughness: 0.94,
      metalness: 0.04,
      color: 0x94a3b8,
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.receiveShadow = true;
    scene.add(terrain);

    // Minimal scattered terrain rocks
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.9,
      metalness: 0.05,
    });
    const disposableGeos: THREE.BufferGeometry[] = [
      starGeo,
      earthGeo,
      terrainGeo,
    ];
    for (let i = 0; i < 55; i++) {
      const rx = (Math.random() - 0.5) * 90;
      const rz = (Math.random() - 0.5) * 90;
      if (Math.hypot(rx, rz) < 5.5) continue;
      const rScale = 0.2 + Math.random() * 0.65;
      const rGeo = new THREE.DodecahedronGeometry(rScale, 0);
      disposableGeos.push(rGeo);
      const rock = new THREE.Mesh(rGeo, rockMat);
      rock.position.set(rx, getTerrainHeight(rx, rz) + rScale * 0.35, rz);
      rock.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      rock.scale.set(1, 0.65 + Math.random() * 0.4, 0.9 + Math.random() * 0.4);
      rock.castShadow = true;
      rock.receiveShadow = true;
      scene.add(rock);
    }

    // Rover Assembly (roverRoot + 6 partGroups)
    const roverRoot = new THREE.Group();
    roverRoot.name = 'LunarRover';
    scene.add(roverRoot);

    const foilTex = makeFoilTexture();
    const solarTex = makeSolarTexture();

    const matGoldFoil = new THREE.MeshStandardMaterial({
      map: foilTex,
      color: 0xfbbf24,
      metalness: 0.85,
      roughness: 0.32,
    });
    const matChassisDark = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.65,
      roughness: 0.38,
    });
    const matTitanium = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.82,
      roughness: 0.28,
    });
    const matWheelTire = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.45,
      roughness: 0.68,
    });
    const matSolar = new THREE.MeshStandardMaterial({
      map: solarTex,
      metalness: 0.35,
      roughness: 0.22,
    });
    const matLens = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 0.6,
      metalness: 0.9,
      roughness: 0.1,
    });
    const matDish = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      metalness: 0.3,
      roughness: 0.35,
      side: THREE.DoubleSide,
    });
    const matLed = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe0f2fe,
      emissiveIntensity: 2.0,
    });

    const wireframeMaterials = [
      matGoldFoil,
      matChassisDark,
      matTitanium,
      matWheelTire,
      matSolar,
      matDish,
    ];
    const allMaterials: THREE.Material[] = [
      starMat,
      earthMat,
      terrainMat,
      rockMat,
      matGoldFoil,
      matChassisDark,
      matTitanium,
      matWheelTire,
      matSolar,
      matLens,
      matDish,
      matLed,
    ];

    const partGroups: Record<Exclude<PartKey, 'all'>, THREE.Group> = {
      chassis: new THREE.Group(),
      suspension: new THREE.Group(),
      solar: new THREE.Group(),
      mast: new THREE.Group(),
      arm: new THREE.Group(),
      antenna: new THREE.Group(),
    };
    (Object.keys(partGroups) as Array<Exclude<PartKey, 'all'>>).forEach((k) => {
      partGroups[k].name = `part_${k}`;
      roverRoot.add(partGroups[k]);
    });

    // 1. Gold MLI Thermal Chassis + Headlights
    const chassisGeo = new THREE.BoxGeometry(1.32, 0.52, 1.85);
    const chassisBody = new THREE.Mesh(chassisGeo, matGoldFoil);
    chassisBody.position.set(0, 0.78, 0);
    chassisBody.castShadow = true;
    partGroups.chassis.add(chassisBody);

    const topDeckGeo = new THREE.BoxGeometry(1.42, 0.1, 1.95);
    const topDeck = new THREE.Mesh(topDeckGeo, matChassisDark);
    topDeck.position.set(0, 1.07, 0);
    topDeck.castShadow = true;
    partGroups.chassis.add(topDeck);

    const bumperGeo = new THREE.BoxGeometry(1.25, 0.12, 0.14);
    const bumper = new THREE.Mesh(bumperGeo, matTitanium);
    bumper.position.set(0, 0.66, 0.98);
    partGroups.chassis.add(bumper);

    const lampGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.08, 12);
    const headLights: THREE.SpotLight[] = [];
    [-0.42, 0.42].forEach((lx) => {
      const lamp = new THREE.Mesh(lampGeo, matLed);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(lx, 0.72, 1.04);
      partGroups.chassis.add(lamp);

      const spot = new THREE.SpotLight(0xe0f2fe, 3.2, 22, Math.PI / 5, 0.45, 1.2);
      spot.position.set(lx, 0.72, 1.06);
      const target = new THREE.Object3D();
      target.position.set(lx * 1.4, -0.3, 8.0);
      roverRoot.add(target);
      spot.target = target;
      roverRoot.add(spot);
      headLights.push(spot);
    });
    disposableGeos.push(chassisGeo, topDeckGeo, bumperGeo, lampGeo);

    // 2. Rocker-Bogie Suspension & 6 Cleated Wheels
    const tireGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 24);
    const hubGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.26, 16);
    const cleatGeo = new THREE.BoxGeometry(0.25, 0.035, 0.03);
    const mainStrutGeo = new THREE.BoxGeometry(0.08, 0.08, 2.3);
    const crossMountGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.35, 10);
    const legGeo = new THREE.BoxGeometry(0.06, 0.32, 0.07);
    disposableGeos.push(tireGeo, hubGeo, cleatGeo, mainStrutGeo, crossMountGeo, legGeo);

    function createWheel(): THREE.Group {
      const wGroup = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, matWheelTire);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      wGroup.add(tire);

      const hub = new THREE.Mesh(hubGeo, matTitanium);
      hub.rotation.z = Math.PI / 2;
      wGroup.add(hub);

      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2;
        const cleat = new THREE.Mesh(cleatGeo, matTitanium);
        cleat.position.set(0, Math.sin(angle) * 0.355, Math.cos(angle) * 0.355);
        cleat.rotation.x = -angle;
        wGroup.add(cleat);
      }
      return wGroup;
    }

    const wheels: Array<{
      pivot: THREE.Group;
      mesh: THREE.Group;
      steer: boolean;
      isFront: boolean;
    }> = [];
    const wheelPositions = [
      { x: -0.98, z: 1.15, steer: true },
      { x: 0.98, z: 1.15, steer: true },
      { x: -1.04, z: 0.0, steer: false },
      { x: 1.04, z: 0.0, steer: false },
      { x: -0.98, z: -1.15, steer: true },
      { x: 0.98, z: -1.15, steer: true },
    ];
    wheelPositions.forEach((wp) => {
      const steerPivot = new THREE.Group();
      steerPivot.position.set(wp.x, 0.35, wp.z);
      const wheelMesh = createWheel();
      steerPivot.add(wheelMesh);
      partGroups.suspension.add(steerPivot);
      wheels.push({
        pivot: steerPivot,
        mesh: wheelMesh,
        steer: wp.steer,
        isFront: wp.z > 0,
      });
    });

    [-1, 1].forEach((side) => {
      const sx = side * 0.82;
      const mainStrut = new THREE.Mesh(mainStrutGeo, matTitanium);
      mainStrut.position.set(sx, 0.62, 0);
      mainStrut.castShadow = true;
      partGroups.suspension.add(mainStrut);

      const crossMount = new THREE.Mesh(crossMountGeo, matChassisDark);
      crossMount.rotation.z = Math.PI / 2;
      crossMount.position.set(side * 0.72, 0.74, 0);
      partGroups.suspension.add(crossMount);

      [-1.15, 0, 1.15].forEach((wz) => {
        const leg = new THREE.Mesh(legGeo, matTitanium);
        leg.position.set(side * 0.9, 0.49, wz);
        leg.rotation.z = side * -0.25;
        partGroups.suspension.add(leg);
      });
    });

    // 3. Deployable Solar Wings
    const panelGeo = new THREE.BoxGeometry(1.35, 0.04, 1.45);
    const frameGeo = new THREE.BoxGeometry(1.4, 0.03, 1.5);
    disposableGeos.push(panelGeo, frameGeo);
    const solarWings: Array<{ pivot: THREE.Group; side: number }> = [];
    [-1, 1].forEach((side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.72, 1.08, -0.05);
      const panel = new THREE.Mesh(panelGeo, matSolar);
      panel.position.set(side * 0.68, 0, 0);
      panel.castShadow = true;
      pivot.add(panel);

      const frame = new THREE.Mesh(frameGeo, matTitanium);
      frame.position.set(side * 0.68, -0.015, 0);
      pivot.add(frame);

      partGroups.solar.add(pivot);
      solarWings.push({ pivot, side });
    });

    // 4. Stereo Camera Mast + LiDAR
    const mastPoleGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.92, 12);
    const headBoxGeo = new THREE.BoxGeometry(0.42, 0.18, 0.24);
    const eyeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.06, 14);
    const lidarGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.08, 16);
    disposableGeos.push(mastPoleGeo, headBoxGeo, eyeGeo, lidarGeo);

    const mastPole = new THREE.Mesh(mastPoleGeo, matTitanium);
    mastPole.position.set(0.36, 1.54, 0.62);
    mastPole.castShadow = true;
    partGroups.mast.add(mastPole);

    const mastHead = new THREE.Group();
    mastHead.position.set(0.36, 2.02, 0.62);
    const headBox = new THREE.Mesh(headBoxGeo, matChassisDark);
    headBox.castShadow = true;
    mastHead.add(headBox);

    [-0.12, 0.12].forEach((ex) => {
      const eye = new THREE.Mesh(eyeGeo, matLens);
      eye.rotation.x = Math.PI / 2;
      eye.position.set(ex, 0, 0.13);
      mastHead.add(eye);
    });
    const lidar = new THREE.Mesh(lidarGeo, matLens);
    lidar.position.set(0, 0.13, 0);
    mastHead.add(lidar);
    partGroups.mast.add(mastHead);

    // 5. 3-DOF Robotic Arm
    const shoulderGeo = new THREE.CylinderGeometry(0.08, 0.09, 0.14, 12);
    const upperArmGeo = new THREE.BoxGeometry(0.07, 0.07, 0.65);
    const forearmGeo = new THREE.BoxGeometry(0.06, 0.06, 0.55);
    const scoopGeo = new THREE.CylinderGeometry(
      0.08,
      0.04,
      0.18,
      10,
      1,
      false,
      0,
      Math.PI
    );
    disposableGeos.push(shoulderGeo, upperArmGeo, forearmGeo, scoopGeo);

    const armBase = new THREE.Group();
    armBase.position.set(-0.38, 0.92, 0.95);
    armBase.add(new THREE.Mesh(shoulderGeo, matChassisDark));

    const upperArmPivot = new THREE.Group();
    upperArmPivot.position.set(0, 0.05, 0);
    const upperArmMesh = new THREE.Mesh(upperArmGeo, matTitanium);
    upperArmMesh.position.set(0, 0, 0.32);
    upperArmMesh.castShadow = true;
    upperArmPivot.add(upperArmMesh);

    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, 0, 0.64);
    const forearmMesh = new THREE.Mesh(forearmGeo, matGoldFoil);
    forearmMesh.position.set(0, 0, 0.27);
    forearmMesh.castShadow = true;
    forearmPivot.add(forearmMesh);

    const scoop = new THREE.Mesh(scoopGeo, matTitanium);
    scoop.rotation.z = Math.PI / 2;
    scoop.position.set(0, -0.02, 0.58);
    forearmPivot.add(scoop);

    upperArmPivot.add(forearmPivot);
    armBase.add(upperArmPivot);
    partGroups.arm.add(armBase);

    // 6. Parabolic Dish Antenna
    const antBaseGeo = new THREE.CylinderGeometry(0.05, 0.07, 0.35, 10);
    const dishPoints: THREE.Vector2[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      dishPoints.push(new THREE.Vector2(t * 0.42, t * t * 0.16));
    }
    const dishGeo = new THREE.LatheGeometry(dishPoints, 24);
    const feedHornGeo = new THREE.CylinderGeometry(0.015, 0.025, 0.24, 8);
    disposableGeos.push(antBaseGeo, dishGeo, feedHornGeo);

    const antBase = new THREE.Mesh(antBaseGeo, matTitanium);
    antBase.position.set(-0.36, 1.28, -0.58);
    partGroups.antenna.add(antBase);

    const dishPivot = new THREE.Group();
    dishPivot.position.set(-0.36, 1.48, -0.58);
    const dishMesh = new THREE.Mesh(dishGeo, matDish);
    dishMesh.rotation.x = Math.PI * 0.32;
    dishMesh.castShadow = true;
    dishPivot.add(dishMesh);

    const feedHorn = new THREE.Mesh(feedHornGeo, matChassisDark);
    feedHorn.rotation.x = Math.PI * 0.32;
    feedHorn.position.set(0, 0.1, 0.12);
    dishPivot.add(feedHorn);
    partGroups.antenna.add(dishPivot);

    // Runtime callbacks
    syncLightsFnRef.current = (on: boolean) => {
      headLights.forEach((l) => {
        l.intensity = on ? 3.2 : 0;
      });
      matLed.emissiveIntensity = on ? 2.0 : 0.1;
    };

    syncWireframeFnRef.current = (wf: boolean) => {
      wireframeMaterials.forEach((m) => {
        m.wireframe = wf;
      });
    };

    syncPartFilterFnRef.current = (part: PartKey) => {
      (Object.keys(partGroups) as Array<Exclude<PartKey, 'all'>>).forEach((k) => {
        const grp = partGroups[k];
        const isMatch = part === 'all' || part === k;
        grp.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.visible = isMatch;
          }
        });
      });
    };

    stopFnRef.current = () => {
      stateRef.current.speed = 0;
      stateRef.current.keys = { up: false, down: false, left: false, right: false };
    };

    resetFnRef.current = () => {
      stateRef.current.x = 0;
      stateRef.current.z = 0;
      stateRef.current.yaw = 0;
      stateRef.current.speed = 0;
      stateRef.current.distance = 0;
    };

    // Canvas-scoped Orbit drag & wheel zoom
    let orbitTheta = 0.72;
    let orbitPhi = 1.05;
    let orbitDist = 6.2;
    let isDragging = false;
    let prevPointer = { x: 0, y: 0 };

    const initY = getTerrainHeight(0, 0);
    camera.position.set(
      orbitDist * Math.sin(orbitPhi) * Math.sin(orbitTheta),
      Math.max(initY + 0.4, initY + 0.9 + orbitDist * Math.cos(orbitPhi)),
      orbitDist * Math.sin(orbitPhi) * Math.cos(orbitTheta)
    );
    camera.lookAt(0, initY + 0.85, 0);

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      prevPointer = { x: e.clientX, y: e.clientY };
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - prevPointer.x;
      const dy = e.clientY - prevPointer.y;
      prevPointer = { x: e.clientX, y: e.clientY };
      orbitTheta -= dx * 0.007;
      orbitPhi = Math.max(
        0.25,
        Math.min(Math.PI / 2 - 0.05, orbitPhi - dy * 0.007)
      );
    };
    const onPointerUp = (e: PointerEvent) => {
      isDragging = false;
      try {
        if (dom.hasPointerCapture(e.pointerId)) {
          dom.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbitDist = Math.max(3.0, Math.min(18.0, orbitDist + e.deltaY * 0.005));
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    // ResizeObserver updates camera.aspect and renderer.setSize cleanly
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, Math.floor(entry.contentRect.width));
        const h = Math.max(1, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // Keyboard controls active when section is focused or hovered
    const onKeyDown = (e: KeyboardEvent) => {
      if (!sectionActiveRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      let handled = true;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        stateRef.current.keys.up = true;
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        stateRef.current.keys.down = true;
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        stateRef.current.keys.left = true;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        stateRef.current.keys.right = true;
      } else {
        handled = false;
      }
      if (handled) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        stateRef.current.keys.up = false;
      }
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        stateRef.current.keys.down = false;
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        stateRef.current.keys.left = false;
      }
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        stateRef.current.keys.right = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let lastTime = performance.now();
    let autoTime = 0;
    let lastUiPush = 0;
    const desiredCamPos = new THREE.Vector3();

    const animate = (now: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const s = stateRef.current;
      let targetSteer = 0;
      if (s.autopilot) {
        autoTime += dt;
        s.speed = THREE.MathUtils.lerp(s.speed, 2.2, dt * 2.5);
        targetSteer = Math.sin(autoTime * 0.45) * 0.42;
      } else {
        if (s.keys.up) s.speed = THREE.MathUtils.lerp(s.speed, 3.4, dt * 3.0);
        else if (s.keys.down) s.speed = THREE.MathUtils.lerp(s.speed, -2.0, dt * 3.0);
        else s.speed = THREE.MathUtils.lerp(s.speed, 0, dt * 4.0);

        if (s.keys.left) targetSteer = 0.52;
        if (s.keys.right) targetSteer = -0.52;
      }

      s.steerAngle = THREE.MathUtils.lerp(s.steerAngle, targetSteer, dt * 6);
      if (Math.abs(s.speed) > 0.05) {
        s.yaw += s.steerAngle * (s.speed / 2.6) * dt;
      }

      const vx = Math.sin(s.yaw) * s.speed * dt;
      const vz = Math.cos(s.yaw) * s.speed * dt;
      s.x = THREE.MathUtils.clamp(s.x + vx, -52, 52);
      s.z = THREE.MathUtils.clamp(s.z + vz, -52, 52);
      s.distance += Math.hypot(vx, vz);

      const cosY = Math.cos(s.yaw);
      const sinY = Math.sin(s.yaw);
      const hF = getTerrainHeight(s.x + sinY * 1.15, s.z + cosY * 1.15);
      const hB = getTerrainHeight(s.x - sinY * 1.15, s.z - cosY * 1.15);
      const hL = getTerrainHeight(s.x - cosY * 0.98, s.z + sinY * 0.98);
      const hR = getTerrainHeight(s.x + cosY * 0.98, s.z - sinY * 0.98);

      const groundY = (hF + hB + hL + hR) * 0.25;
      const pitch = Math.atan2(hB - hF, 2.3);
      const roll = Math.atan2(hL - hR, 1.96);

      roverRoot.position.set(s.x, groundY, s.z);
      roverRoot.rotation.order = 'YXZ';
      roverRoot.rotation.y = s.yaw;
      roverRoot.rotation.x = THREE.MathUtils.lerp(roverRoot.rotation.x, pitch, dt * 8);
      roverRoot.rotation.z = THREE.MathUtils.lerp(roverRoot.rotation.z, roll, dt * 8);

      s.wheelAngle += (s.speed * dt) / 0.35;
      wheels.forEach((w) => {
        w.mesh.rotation.x = s.wheelAngle;
        if (w.steer) {
          w.pivot.rotation.y = w.isFront
            ? s.steerAngle * 0.65
            : -s.steerAngle * 0.65;
        }
      });

      s.solarProgress = THREE.MathUtils.lerp(
        s.solarProgress,
        s.solarDeployed ? 1 : 0,
        dt * 3.5
      );
      solarWings.forEach((sw) => {
        sw.pivot.rotation.z = sw.side * (1 - s.solarProgress) * 1.38;
      });

      s.armProgress = THREE.MathUtils.lerp(
        s.armProgress,
        s.armExtended ? 1 : 0,
        dt * 3.0
      );
      upperArmPivot.rotation.x = -0.35 + s.armProgress * 0.68;
      forearmPivot.rotation.x = 0.75 - s.armProgress * 0.45;
      armBase.rotation.y = Math.sin(now * 0.001) * 0.12 * s.armProgress;

      mastHead.rotation.y = Math.sin(now * 0.0008) * 0.35;

      s.explodeProgress = THREE.MathUtils.lerp(
        s.explodeProgress,
        s.exploded ? 1 : 0,
        dt * 4.5
      );
      const ep = s.explodeProgress;
      partGroups.chassis.position.set(0, ep * 0.55, 0);
      partGroups.suspension.position.set(0, -ep * 0.35, 0);
      partGroups.solar.position.set(0, ep * 1.15, 0);
      partGroups.mast.position.set(ep * 0.55, ep * 1.25, ep * 0.4);
      partGroups.arm.position.set(-ep * 0.55, ep * 0.35, ep * 0.75);
      partGroups.antenna.position.set(-ep * 0.55, ep * 1.05, -ep * 0.65);

      if (s.camMode === 'orbit') {
        const cx = s.x + orbitDist * Math.sin(orbitPhi) * Math.sin(orbitTheta);
        const cy = groundY + 0.9 + orbitDist * Math.cos(orbitPhi);
        const cz = s.z + orbitDist * Math.sin(orbitPhi) * Math.cos(orbitTheta);
        desiredCamPos.set(cx, Math.max(groundY + 0.4, cy), cz);
        camera.position.lerp(desiredCamPos, 0.18);
        camera.lookAt(s.x, groundY + 0.85, s.z);
      } else if (s.camMode === 'follow') {
        const fx = s.x - sinY * 5.2;
        const fz = s.z - cosY * 5.2;
        const fy = groundY + 2.6;
        desiredCamPos.set(fx, fy, fz);
        camera.position.lerp(desiredCamPos, 0.08);
        camera.lookAt(s.x + sinY * 1.5, groundY + 0.85, s.z + cosY * 1.5);
      } else {
        const mx = s.x + sinY * 0.9;
        const mz = s.z + cosY * 0.9;
        camera.position.set(mx, groundY + 2.15, mz);
        camera.lookAt(s.x + sinY * 8, groundY + 1.0, s.z + cosY * 8);
      }

      if (now - lastUiPush > 90) {
        lastUiPush = now;
        setStats({
          speed: Math.abs(s.speed),
          tiltDeg: Math.abs(pitch) * 57.3,
          distanceM: s.distance,
        });
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('webglcontextlost', handleContextLost);
      dom.removeEventListener('webglcontextrestored', handleContextRestored);

      disposableGeos.forEach((g) => g.dispose());
      allMaterials.forEach((m) => m.dispose());
      foilTex.dispose();
      solarTex.dispose();
      regolithTex.dispose();
      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    };
  }, []);

  const bindHold = (dir: 'up' | 'down' | 'left' | 'right') => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      stateRef.current.keys[dir] = true;
    },
    onPointerUp: () => {
      stateRef.current.keys[dir] = false;
    },
    onPointerCancel: () => {
      stateRef.current.keys[dir] = false;
    },
    onPointerLeave: () => {
      stateRef.current.keys[dir] = false;
    },
  });

  return (
    <section
      ref={sectionRef}
      tabIndex={0}
      aria-label="3D მთვარის როვერის ინტერაქტიული სტუდია"
      onMouseEnter={() => {
        sectionActiveRef.current = true;
      }}
      onMouseLeave={() => {
        sectionActiveRef.current = false;
        stateRef.current.keys = { up: false, down: false, left: false, right: false };
      }}
      onFocus={() => {
        sectionActiveRef.current = true;
      }}
      onBlur={() => {
        sectionActiveRef.current = false;
        stateRef.current.keys = { up: false, down: false, left: false, right: false };
      }}
      className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5 outline-none"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#8C8A86]/25 pb-4">
        <div className="space-y-1">
          <p className="text-xs text-[#8C8A86]">
            6-ბორბლიანი როკერ-ბოგი აწყობა · კინემატიკური სიმულაცია
          </p>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#E8EEF5] [text-wrap:balance]">
            მთვარის როვერის 3D მოდელი („სელენა-3D“)
          </h1>
        </div>

        <div className="flex items-center gap-5 text-xs">
          <div>
            <span className="text-[#8C8A86] block">სიჩქარე</span>
            <span className="font-mono tabular-nums text-sm font-semibold text-[#E8EEF5]">
              {stats.speed.toFixed(2)} მ/წმ
            </span>
          </div>
          <div>
            <span className="text-[#8C8A86] block">დახრა</span>
            <span className="font-mono tabular-nums text-sm font-semibold text-[#F2A541]">
              {stats.tiltDeg.toFixed(1)}°
            </span>
          </div>
          <div>
            <span className="text-[#8C8A86] block">მანძილი</span>
            <span className="font-mono tabular-nums text-sm font-semibold text-[#5FD0C5]">
              {stats.distanceM.toFixed(1)} მ
            </span>
          </div>
        </div>
      </div>

      {/* Self-contained Three.js Viewport */}
      <div className="w-full h-[550px] md:h-[650px] relative overflow-hidden rounded-2xl border border-[#8C8A86]/30 bg-[#02040a]">
        <div
          ref={canvasHostRef}
          className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
        />

        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#05070D]/90 px-4 text-center">
            <p className="text-sm text-[#E8EEF5]">
              WebGL 3D კონტექსტი ამჟამად მიუწვდომელია. სცადეთ გვერდის განახლება.
            </p>
          </div>
        )}

        {/* Lightweight Subsystem Inspector Overlay */}
        <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
          <div className="pointer-events-auto max-w-xs bg-[#05070D]/80 backdrop-blur-sm border border-white/10 px-3 py-2 text-xs text-[#E8EEF5]/90 leading-relaxed">
            {PART_DETAILS[selectedPart]}
          </div>

          <div className="pointer-events-auto hidden md:flex items-center gap-1 bg-[#05070D]/80 backdrop-blur-sm border border-white/10 p-1">
            {(
              [
                ['all', 'სრული'],
                ['chassis', 'შასი'],
                ['suspension', 'საკიდარი'],
                ['solar', 'პანელები'],
                ['mast', 'ანძა'],
                ['arm', 'მკლავი'],
                ['antenna', 'ანტენა'],
              ] as Array<[PartKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedPart(key)}
                className={`px-2 py-1 text-[11px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  selectedPart === key
                    ? 'bg-[#F2A541] text-[#05070D] font-semibold'
                    : 'text-[#8C8A86] hover:text-[#E8EEF5]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Responsive Control Bar */}
      <div className="bg-[#05070D] border border-[#8C8A86]/30 p-3.5 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        {/* Directional Pad + Auto-Patrol */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid grid-cols-3 gap-1 w-[132px]" role="group" aria-label="როვერის მართვის პანელი">
            <div />
            <button
              type="button"
              aria-label="წინ"
              title="წინ (W / ↑)"
              className="h-9 border border-[#8C8A86]/40 bg-[#070B14] text-[#E8EEF5] hover:border-[#F2A541] flex items-center justify-center rounded-sm select-none touch-none cursor-pointer"
              {...bindHold('up')}
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <div />
            <button
              type="button"
              aria-label="მარცხნივ"
              title="მარცხნივ (A / ←)"
              className="h-9 border border-[#8C8A86]/40 bg-[#070B14] text-[#E8EEF5] hover:border-[#F2A541] flex items-center justify-center rounded-sm select-none touch-none cursor-pointer"
              {...bindHold('left')}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="გაჩერება"
              title="გაჩერება"
              onClick={() => {
                setAutopilot(false);
                stopFnRef.current?.();
              }}
              className="h-9 border border-[#E5533D]/60 bg-[#E5533D]/15 text-[#E5533D] hover:bg-[#E5533D]/25 flex items-center justify-center rounded-sm cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="მარჯვნივ"
              title="მარჯვნივ (D / →)"
              className="h-9 border border-[#8C8A86]/40 bg-[#070B14] text-[#E8EEF5] hover:border-[#F2A541] flex items-center justify-center rounded-sm select-none touch-none cursor-pointer"
              {...bindHold('right')}
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <div />
            <button
              type="button"
              aria-label="უკან"
              title="უკან (S / ↓)"
              className="h-9 border border-[#8C8A86]/40 bg-[#070B14] text-[#E8EEF5] hover:border-[#F2A541] flex items-center justify-center rounded-sm select-none touch-none cursor-pointer"
              {...bindHold('down')}
            >
              <ArrowDown className="w-4 h-4" />
            </button>
            <div />
          </div>

          <div className="text-xs text-[#8C8A86] space-y-1">
            <p className="text-[#E8EEF5] font-medium">კლავიატურა და მაუსი</p>
            <p>WASD / ისრები · სექციაზე ფოკუსისას</p>
            <p>მაუსით ტრიალი და ზუმი ტილოზე</p>
          </div>
        </div>

        {/* Mechanism & Inspection Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={autopilot}
            onClick={() => setAutopilot((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${
              autopilot
                ? 'border-[#5FD0C5] bg-[#5FD0C5]/15 text-[#5FD0C5]'
                : 'border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#E8EEF5]'
            }`}
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ავტო-პატრულირება</span>
          </button>

          <button
            type="button"
            aria-pressed={lightsOn}
            onClick={() => setLightsOn((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${
              lightsOn
                ? 'border-[#F2A541] bg-[#F2A541]/15 text-[#F2A541]'
                : 'border-[#8C8A86]/40 text-[#8C8A86] hover:text-[#E8EEF5]'
            }`}
          >
            <Lightbulb className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ფარები</span>
          </button>

          <button
            type="button"
            aria-pressed={exploded}
            onClick={() => setExploded((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${
              exploded
                ? 'border-[#5FD0C5] bg-[#5FD0C5]/15 text-[#5FD0C5]'
                : 'border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#E8EEF5]'
            }`}
          >
            <Box className="w-3.5 h-3.5" aria-hidden="true" />
            <span>დაშლილი ხედი</span>
          </button>

          <button
            type="button"
            aria-pressed={wireframe}
            onClick={() => setWireframe((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${
              wireframe
                ? 'border-[#F2A541] bg-[#F2A541]/15 text-[#F2A541]'
                : 'border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#E8EEF5]'
            }`}
          >
            <Grid className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ბადე / Mesh</span>
          </button>

          <button
            type="button"
            aria-pressed={solarDeployed}
            onClick={() => setSolarDeployed((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${
              solarDeployed
                ? 'border-[#5FD0C5]/60 text-[#5FD0C5]'
                : 'border-[#8C8A86]/40 text-[#8C8A86] hover:text-[#E8EEF5]'
            }`}
          >
            <Sun className="w-3.5 h-3.5" aria-hidden="true" />
            <span>პანელები</span>
          </button>

          <button
            type="button"
            aria-pressed={armExtended}
            onClick={() => setArmExtended((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${
              armExtended
                ? 'border-[#F2A541]/70 text-[#F2A541]'
                : 'border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#E8EEF5]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
            <span>მკლავი</span>
          </button>

          <button
            type="button"
            onClick={() => resetFnRef.current?.()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>განულება</span>
          </button>
        </div>

        {/* Camera Mode Segmented Control */}
        <div className="flex items-center gap-1 border border-[#8C8A86]/35 p-1 self-start lg:self-auto">
          <Compass className="w-3.5 h-3.5 text-[#8C8A86] mx-1.5 shrink-0" aria-hidden="true" />
          {(
            [
              ['orbit', 'ორბიტა'],
              ['follow', 'დევნა'],
              ['mast', 'ანძა'],
            ] as Array<[StudioCamMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setCamMode(mode)}
              className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 rounded-sm cursor-pointer transition-colors ${
                camMode === mode
                  ? 'bg-[#F2A541] text-[#05070D] font-semibold'
                  : 'text-[#8C8A86] hover:text-[#E8EEF5]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
export default LunarRoverSection;
