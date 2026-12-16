import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

export interface LunarRoverSectionProps {
  /** მიაწოდე შენი საიტის რელიეფის სიმაღლის ფუნქცია (x, z) => y, რომ რობოტი მოერგოს შენს ზედაპირს */
  getTerrainHeight?: (x: number, z: number) => number;
  className?: string;
}

type CamMode = 'orbit' | 'follow' | 'mast';

const defaultTerrainHeight = (x: number, z: number): number => {
  return Math.sin(x * 0.08) * Math.cos(z * 0.08) * 0.55 + Math.sin(x * 0.22 + z * 0.17) * 0.18;
};

function makeSolarTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f2547';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#60a5fa';
  ctx.lineWidth = 1.5;
  for (let x = 0; x <= 256; x += 32) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 128); ctx.stroke();
  }
  for (let y = 0; y <= 128; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke();
  }
  return new THREE.CanvasTexture(c);
}

function makeFoilTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c89b2b';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,230,130,0.28)' : 'rgba(120,75,10,0.28)';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 4 + Math.random() * 8, 4);
  }
  return new THREE.CanvasTexture(c);
}

export const LunarRoverSection: React.FC<LunarRoverSectionProps> = ({
  getTerrainHeight = defaultTerrainHeight,
  className = '',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [autopilot, setAutopilot] = useState(false);
  const [lightsOn, setLightsOn] = useState(true);
  const [solarDeployed, setSolarDeployed] = useState(true);
  const [armExtended, setArmExtended] = useState(false);
  const [exploded, setExploded] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [camMode, setCamMode] = useState<CamMode>('orbit');
  const [telemetry, setTelemetry] = useState({ speed: '0.00', tilt: '0.0' });

  const stateRef = useRef({
    x: 0, z: 0, yaw: 0, speed: 0, wheelAngle: 0, steerAngle: 0,
    solarProgress: 1, armProgress: 0, explodeProgress: 0,
    autopilot: false, lightsOn: true, solarDeployed: true,
    armExtended: false, exploded: false, wireframe: false,
    camMode: 'orbit' as CamMode,
    keys: { up: false, down: false, left: false, right: false },
  });

  const terrainFnRef = useRef(getTerrainHeight);
  terrainFnRef.current = getTerrainHeight;

  useEffect(() => {
    const s = stateRef.current;
    s.autopilot = autopilot;
    s.lightsOn = lightsOn;
    s.solarDeployed = solarDeployed;
    s.armExtended = armExtended;
    s.exploded = exploded;
    s.wireframe = wireframe;
    s.camMode = camMode;
  }, [autopilot, lightsOn, solarDeployed, armExtended, exploded, wireframe, camMode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x02040a);
    scene.fog = new THREE.FogExp2(0x02040a, 0.012);

    const camera = new THREE.PerspectiveCamera(
      50,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.1,
      250
    );

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);

    // განათება
    scene.add(new THREE.AmbientLight(0x334155, 0.7));
    const sunLight = new THREE.DirectionalLight(0xfffbeb, 2.2);
    sunLight.position.set(25, 32, 18);
    sunLight.castShadow = true;
    scene.add(sunLight);

    // ვარსკვლავები
    const starGeo = new THREE.BufferGeometry();
    const starPos = new Float32Array(1200 * 3);
    for (let i = 0; i < 1200; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 110 + Math.random() * 30;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = Math.abs(r * Math.cos(phi)) + 4;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xe2e8f0, size: 0.4 })));

    // რელიეფი (აგებული გადმოცემული getTerrainHeight-ის მიხედვით)
    const terrainGeo = new THREE.PlaneGeometry(120, 120, 96, 96);
    terrainGeo.rotateX(-Math.PI / 2);
    const posAttr = terrainGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      posAttr.setY(i, terrainFnRef.current(posAttr.getX(i), posAttr.getZ(i)));
    }
    terrainGeo.computeVertexNormals();
    const terrain = new THREE.Mesh(
      terrainGeo,
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.94, metalness: 0.05 })
    );
    terrain.receiveShadow = true;
    scene.add(terrain);

    // რობოტის აწყობა
    const roverRoot = new THREE.Group();
    scene.add(roverRoot);

    const matGoldFoil = new THREE.MeshStandardMaterial({ map: makeFoilTexture(), color: 0xfbbf24, metalness: 0.85, roughness: 0.32 });
    const matChassisDark = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.38 });
    const matTitanium = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.82, roughness: 0.28 });
    const matWheelTire = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.45, roughness: 0.68 });
    const matSolar = new THREE.MeshStandardMaterial({ map: makeSolarTexture(), metalness: 0.35, roughness: 0.22 });
    const matLens = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.6 });
    const matDish = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, side: THREE.DoubleSide });
    const matLed = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 2.0 });
    const toggleMats = [matGoldFoil, matChassisDark, matTitanium, matWheelTire, matSolar, matDish];

    const partGroups = {
      chassis: new THREE.Group(),
      suspension: new THREE.Group(),
      solar: new THREE.Group(),
      mast: new THREE.Group(),
      arm: new THREE.Group(),
      antenna: new THREE.Group(),
    };
    Object.values(partGroups).forEach((g) => roverRoot.add(g));

    // შასი + ფარები
    const chassisBody = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.52, 1.85), matGoldFoil);
    chassisBody.position.set(0, 0.78, 0);
    chassisBody.castShadow = true;
    partGroups.chassis.add(chassisBody);

    const topDeck = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.1, 1.95), matChassisDark);
    topDeck.position.set(0, 1.07, 0);
    topDeck.castShadow = true;
    partGroups.chassis.add(topDeck);

    const headLights: THREE.SpotLight[] = [];
    [-0.42, 0.42].forEach((lx) => {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 12), matLed);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(lx, 0.72, 1.0);
      partGroups.chassis.add(lamp);

      const spot = new THREE.SpotLight(0xe0f2fe, 3.2, 22, Math.PI / 5, 0.45, 1.2);
      spot.position.set(lx, 0.72, 1.02);
      const target = new THREE.Object3D();
      target.position.set(lx * 1.4, -0.3, 8.0);
      roverRoot.add(target);
      spot.target = target;
      roverRoot.add(spot);
      headLights.push(spot);
    });

    // 6 ბორბალი + Rocker-Bogie
    const wheels: { pivot: THREE.Group; mesh: THREE.Group; steer: boolean; isFront: boolean }[] = [];
    [
      { x: -0.98, z: 1.15, steer: true }, { x: 0.98, z: 1.15, steer: true },
      { x: -1.04, z: 0.0, steer: false }, { x: 1.04, z: 0.0, steer: false },
      { x: -0.98, z: -1.15, steer: true }, { x: 0.98, z: -1.15, steer: true },
    ].forEach((wp) => {
      const pivot = new THREE.Group();
      pivot.position.set(wp.x, 0.35, wp.z);
      const wGroup = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.24, 24), matWheelTire);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      wGroup.add(tire);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.26, 16), matTitanium);
      hub.rotation.z = Math.PI / 2;
      wGroup.add(hub);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.035, 0.03), matTitanium);
        cleat.position.set(0, Math.sin(a) * 0.355, Math.cos(a) * 0.355);
        cleat.rotation.x = -a;
        wGroup.add(cleat);
      }
      pivot.add(wGroup);
      partGroups.suspension.add(pivot);
      wheels.push({ pivot, mesh: wGroup, steer: wp.steer, isFront: wp.z > 0 });
    });

    [-1, 1].forEach((side) => {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 2.3), matTitanium);
      strut.position.set(side * 0.82, 0.62, 0);
      partGroups.suspension.add(strut);
    });

    // მზის პანელები
    const solarWings: { pivot: THREE.Group; side: number }[] = [];
    [-1, 1].forEach((side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.72, 1.08, -0.05);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.04, 1.45), matSolar);
      panel.position.set(side * 0.68, 0, 0);
      panel.castShadow = true;
      pivot.add(panel);
      partGroups.solar.add(pivot);
      solarWings.push({ pivot, side });
    });

    // ანძა + LiDAR
    const mastPole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.92, 12), matTitanium);
    mastPole.position.set(0.36, 1.54, 0.62);
    partGroups.mast.add(mastPole);
    const mastHead = new THREE.Group();
    mastHead.position.set(0.36, 2.02, 0.62);
    mastHead.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.24), matChassisDark));
    [-0.12, 0.12].forEach((ex) => {
      const eye = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.06, 14), matLens);
      eye.rotation.x = Math.PI / 2;
      eye.position.set(ex, 0, 0.13);
      mastHead.add(eye);
    });
    partGroups.mast.add(mastHead);

    // რობოტული მკლავი
    const armBase = new THREE.Group();
    armBase.position.set(-0.38, 0.92, 0.95);
    const upperArmPivot = new THREE.Group();
    const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.65), matTitanium);
    upperArm.position.set(0, 0, 0.32);
    upperArmPivot.add(upperArm);
    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, 0, 0.64);
    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.55), matGoldFoil);
    forearm.position.set(0, 0, 0.27);
    forearmPivot.add(forearm);
    upperArmPivot.add(forearmPivot);
    armBase.add(upperArmPivot);
    partGroups.arm.add(armBase);

    // პარაბოლური ანტენა
    const dishPoints = Array.from({ length: 11 }, (_, i) => {
      const t = i / 10;
      return new THREE.Vector2(t * 0.42, t * t * 0.16);
    });
    const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPoints, 24), matDish);
    dish.position.set(-0.36, 1.48, -0.58);
    dish.rotation.x = Math.PI * 0.32;
    partGroups.antenna.add(dish);

    // ორბიტის კონტროლი (მიბმულია მხოლოდ ამ კონტეინერზე)
    let orbitTheta = 0.68;
    let orbitPhi = 1.05;
    let orbitDist = 6.4;
    let dragging = false;
    let prev = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      prev = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      orbitTheta -= (e.clientX - prev.x) * 0.007;
      orbitPhi = Math.max(0.25, Math.min(Math.PI / 2 - 0.05, orbitPhi - (e.clientY - prev.y) * 0.007));
      prev = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = () => { dragging = false; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbitDist = Math.max(3.0, Math.min(18.0, orbitDist + e.deltaY * 0.005));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const k = stateRef.current.keys;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') k.up = true;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') k.down = true;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') k.left = true;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') k.right = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = stateRef.current.keys;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') k.up = false;
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') k.down = false;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') k.left = false;
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') k.right = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(container.clientHeight, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    });
    resizeObs.observe(container);

    // საწყისი კამერა
    const gy0 = terrainFnRef.current(0, 0);
    camera.position.set(
      orbitDist * Math.sin(orbitPhi) * Math.sin(orbitTheta),
      gy0 + 0.9 + orbitDist * Math.cos(orbitPhi),
      orbitDist * Math.sin(orbitPhi) * Math.cos(orbitTheta)
    );
    camera.lookAt(0, gy0 + 0.85, 0);

    let rafId = 0;
    let lastTime = performance.now();
    let autoTime = 0;
    let hudTick = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const s = stateRef.current;

      // ფარები და ბადე
      headLights.forEach((l) => (l.intensity = s.lightsOn ? 3.2 : 0));
      matLed.emissiveIntensity = s.lightsOn ? 2.0 : 0.1;
      toggleMats.forEach((m) => (m.wireframe = s.wireframe));

      // მართვა / ავტო-სვლა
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
      if (Math.abs(s.speed) > 0.05) s.yaw += s.steerAngle * (s.speed / 2.6) * dt;

      const sinY = Math.sin(s.yaw);
      const cosY = Math.cos(s.yaw);
      s.x = THREE.MathUtils.clamp(s.x + sinY * s.speed * dt, -50, 50);
      s.z = THREE.MathUtils.clamp(s.z + cosY * s.speed * dt, -50, 50);

      // რელიეფზე მორგება (4 წერტილით დახრის გამოთვლა)
      const hFn = terrainFnRef.current;
      const hF = hFn(s.x + sinY * 1.15, s.z + cosY * 1.15);
      const hB = hFn(s.x - sinY * 1.15, s.z - cosY * 1.15);
      const hL = hFn(s.x - cosY * 0.98, s.z + sinY * 0.98);
      const hR = hFn(s.x + cosY * 0.98, s.z - sinY * 0.98);
      const groundY = (hF + hB + hL + hR) * 0.25;
      const pitch = Math.atan2(hB - hF, 2.3);
      const roll = Math.atan2(hL - hR, 1.96);

      roverRoot.position.set(s.x, groundY, s.z);
      roverRoot.rotation.order = 'YXZ';
      roverRoot.rotation.y = s.yaw;
      roverRoot.rotation.x = THREE.MathUtils.lerp(roverRoot.rotation.x, pitch, dt * 8);
      roverRoot.rotation.z = THREE.MathUtils.lerp(roverRoot.rotation.z, roll, dt * 8);

      // ბორბლები, პანელები, მკლავი, დაშლილი ხედი
      s.wheelAngle += (s.speed * dt) / 0.35;
      wheels.forEach((w) => {
        w.mesh.rotation.x = s.wheelAngle;
        if (w.steer) w.pivot.rotation.y = w.isFront ? s.steerAngle * 0.65 : -s.steerAngle * 0.65;
      });

      s.solarProgress = THREE.MathUtils.lerp(s.solarProgress, s.solarDeployed ? 1 : 0, dt * 3.5);
      solarWings.forEach((sw) => (sw.pivot.rotation.z = sw.side * (1 - s.solarProgress) * 1.38));

      s.armProgress = THREE.MathUtils.lerp(s.armProgress, s.armExtended ? 1 : 0, dt * 3.0);
      upperArmPivot.rotation.x = -0.35 + s.armProgress * 0.68;
      forearmPivot.rotation.x = 0.75 - s.armProgress * 0.45;
      mastHead.rotation.y = Math.sin(now * 0.0008) * 0.35;

      s.explodeProgress = THREE.MathUtils.lerp(s.explodeProgress, s.exploded ? 1 : 0, dt * 4.5);
      const ep = s.explodeProgress;
      partGroups.chassis.position.set(0, ep * 0.55, 0);
      partGroups.suspension.position.set(0, -ep * 0.35, 0);
      partGroups.solar.position.set(0, ep * 1.15, 0);
      partGroups.mast.position.set(ep * 0.55, ep * 1.25, ep * 0.4);
      partGroups.arm.position.set(-ep * 0.55, ep * 0.35, ep * 0.75);
      partGroups.antenna.position.set(-ep * 0.55, ep * 1.05, -ep * 0.65);

      // კამერის რეჟიმები
      if (s.camMode === 'orbit') {
        const cx = s.x + orbitDist * Math.sin(orbitPhi) * Math.sin(orbitTheta);
        const cy = groundY + 0.9 + orbitDist * Math.cos(orbitPhi);
        const cz = s.z + orbitDist * Math.sin(orbitPhi) * Math.cos(orbitTheta);
        camera.position.lerp(new THREE.Vector3(cx, Math.max(groundY + 0.4, cy), cz), 0.18);
        camera.lookAt(s.x, groundY + 0.85, s.z);
      } else if (s.camMode === 'follow') {
        camera.position.lerp(new THREE.Vector3(s.x - sinY * 5.2, groundY + 2.6, s.z - cosY * 5.2), 0.08);
        camera.lookAt(s.x + sinY * 1.5, groundY + 0.85, s.z + cosY * 1.5);
      } else {
        camera.position.set(s.x + sinY * 0.9, groundY + 2.15, s.z + cosY * 0.9);
        camera.lookAt(s.x + sinY * 8, groundY + 1.0, s.z + cosY * 8);
      }

      if (++hudTick % 6 === 0) {
        setTelemetry({
          speed: Math.abs(s.speed).toFixed(2),
          tilt: (Math.abs(pitch) * 57.3).toFixed(1),
        });
      }
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
    };
  }, []);

  const setKey = (key: 'up' | 'down' | 'left' | 'right', val: boolean) => {
    stateRef.current.keys[key] = val;
  };

  return (
    <section className={`w-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 text-slate-100 ${className}`}>
      <div className="relative w-full h-[540px] md:h-[620px]">
        <div ref={mountRef} className="w-full h-full touch-none" />

        {/* ტელემეტრია */}
        <div className="absolute top-3 left-3 bg-slate-900/80 backdrop-blur border border-slate-700/60 rounded-xl px-3 py-2 text-xs flex gap-4">
          <span>სიჩქარე: <strong className="font-mono">{telemetry.speed} მ/წმ</strong></span>
          <span>დახრა: <strong className="font-mono">{telemetry.tilt}°</strong></span>
        </div>

        {/* ეკრანის მართვის ისრები */}
        <div className="absolute bottom-3 left-3 bg-slate-900/80 backdrop-blur border border-slate-700/60 rounded-xl p-2 grid grid-cols-3 gap-1 w-28">
          <div />
          <button
            onPointerDown={() => setKey('up', true)} onPointerUp={() => setKey('up', false)} onPointerLeave={() => setKey('up', false)}
            className="h-8 rounded bg-slate-800 hover:bg-slate-700 font-bold"
          >▲</button>
          <div />
          <button
            onPointerDown={() => setKey('left', true)} onPointerUp={() => setKey('left', false)} onPointerLeave={() => setKey('left', false)}
            className="h-8 rounded bg-slate-800 hover:bg-slate-700 font-bold"
          >◀</button>
          <button
            onClick={() => { stateRef.current.speed = 0; setAutopilot(false); }}
            className="h-8 rounded bg-rose-950/70 text-rose-300 text-xs font-bold"
          >■</button>
          <button
            onPointerDown={() => setKey('right', true)} onPointerUp={() => setKey('right', false)} onPointerLeave={() => setKey('right', false)}
            className="h-8 rounded bg-slate-800 hover:bg-slate-700 font-bold"
          >▶</button>
          <div />
          <button
            onPointerDown={() => setKey('down', true)} onPointerUp={() => setKey('down', false)} onPointerLeave={() => setKey('down', false)}
            className="h-8 rounded bg-slate-800 hover:bg-slate-700 font-bold"
          >▼</button>
          <div />
        </div>
      </div>

      {/* ცალკე მართვის პანელი სექციის ქვემოთ */}
      <div className="p-3 bg-slate-900/95 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <button onClick={() => setAutopilot((v) => !v)} className={`px-3 py-1.5 rounded-lg border ${autopilot ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800 border-slate-700'}`}>ავტო-სვლა</button>
          <button onClick={() => setLightsOn((v) => !v)} className={`px-3 py-1.5 rounded-lg border ${lightsOn ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800 border-slate-700'}`}>ფარები</button>
          <button onClick={() => setSolarDeployed((v) => !v)} className={`px-3 py-1.5 rounded-lg border ${solarDeployed ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800 border-slate-700'}`}>მზის პანელი</button>
          <button onClick={() => setArmExtended((v) => !v)} className={`px-3 py-1.5 rounded-lg border ${armExtended ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800 border-slate-700'}`}>მკლავი</button>
          <button onClick={() => setExploded((v) => !v)} className={`px-3 py-1.5 rounded-lg border ${exploded ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800 border-slate-700'}`}>დაშლილი ხედი</button>
          <button onClick={() => setWireframe((v) => !v)} className={`px-3 py-1.5 rounded-lg border ${wireframe ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800 border-slate-700'}`}>ბადე (Mesh)</button>
        </div>

        <div className="flex gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
          {(['orbit', 'follow', 'mast'] as CamMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => setCamMode(mode)}
              className={`px-2.5 py-1 rounded ${camMode === mode ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-slate-800'}`}
            >
              {mode === 'orbit' ? 'ორბიტა' : mode === 'follow' ? 'დევნა' : 'ანძა'}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
