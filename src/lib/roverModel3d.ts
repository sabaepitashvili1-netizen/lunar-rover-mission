import * as THREE from 'three';

export interface ProceduralRoverRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  leftRocker: THREE.Group;
  rightRocker: THREE.Group;
  leftBogie: THREE.Group;
  rightBogie: THREE.Group;
  wheelSpinGroups: THREE.Group[]; // [FL, ML, RL, FR, MR, RR]
  wheelSteerGroups: THREE.Group[]; // [FL, ML, RL, FR, MR, RR]
  mastHead: THREE.Group;
  cockpitAnchor: THREE.Object3D;
  mastCameraMount: THREE.Object3D;
  wheelOffsets: ReadonlyArray<{ x: number; z: number }>;
  dispose: () => void;
}

const WHEEL_RADIUS = 0.36;
const WHEEL_WIDTH = 0.28;

// [FL, ML, RL, FR, MR, RR] relative to rover center (forward is -Z, right is +X)
const WHEEL_POSITIONS: ReadonlyArray<{
  x: number;
  z: number;
  side: 'left' | 'right';
  role: 'front' | 'mid' | 'rear';
}> = [
  { x: -1.02, z: -1.05, side: 'left', role: 'front' },
  { x: -1.04, z: 0.05, side: 'left', role: 'mid' },
  { x: -1.02, z: 1.05, side: 'left', role: 'rear' },
  { x: 1.02, z: -1.05, side: 'right', role: 'front' },
  { x: 1.04, z: 0.05, side: 'right', role: 'mid' },
  { x: 1.02, z: 1.05, side: 'right', role: 'rear' },
];

function createSolarPanelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#182436';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#5c7fa8';
    ctx.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      const x = (i / 4) * 256;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
    for (let j = 0; j <= 6; j++) {
      const y = (j / 6) * 256;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#8aa8cc';
    ctx.lineWidth = 1;
    for (let i = 0; i < 16; i++) {
      const x = (i / 16) * 256;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBodyHullGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  // Top-down octagonal/chamfered silhouette referencing public/assets/rover.png
  shape.moveTo(-0.46, -1.05);
  shape.lineTo(0.46, -1.05);
  shape.lineTo(0.68, -0.68);
  shape.lineTo(0.68, 0.72);
  shape.lineTo(0.46, 1.05);
  shape.lineTo(-0.46, 1.05);
  shape.lineTo(-0.68, 0.72);
  shape.lineTo(-0.68, -0.68);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.05,
    bevelThickness: 0.05,
  });
  // Rotate so extrusion axis (+Z) becomes vertical +Y, and 2D (x, y) sits in XZ plane
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a composite procedural 3D lunar rover (matte white + graphite + amber #F2A541 accents)
 * with 6 ribbed wheels, left/right rocker-bogie arms, stereo camera mast, solar deck, and antenna,
 * anchored at bottom-center (wheel contact plane at y = 0).
 */
export function buildProceduralLunarRover(): ProceduralRoverRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = 0.62;
  root.add(bodyGroup);

  // Materials (varied roughness >= 0.25 and metalness between body, trim, wheels, hubs)
  const hullMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6eaef,
      roughness: 0.62,
      metalness: 0.14,
    })
  );
  const graphiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x282c34,
      roughness: 0.44,
      metalness: 0.58,
    })
  );
  const strutMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa4acb8,
      roughness: 0.28,
      metalness: 0.82,
    })
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x24262b,
      roughness: 0.88,
      metalness: 0.06,
    })
  );
  const amberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf2a541,
      emissive: 0xf2a541,
      emissiveIntensity: 0.55,
      roughness: 0.3,
      metalness: 0.35,
    })
  );
  const solarTex = createSolarPanelTexture();
  textures.push(solarTex);
  const solarMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: solarTex,
      roughness: 0.24,
      metalness: 0.48,
    })
  );

  // 1. Main white chamfered hull
  const hullGeo = trackGeo(createBodyHullGeometry());
  const hullMesh = new THREE.Mesh(hullGeo, hullMat);
  hullMesh.position.y = 0.22;
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  bodyGroup.add(hullMesh);

  // 2. Graphite undertray & side armor skirt
  const tubGeo = trackGeo(new THREE.BoxGeometry(1.18, 0.22, 1.88));
  const tubMesh = new THREE.Mesh(tubGeo, graphiteMat);
  tubMesh.position.y = -0.14;
  tubMesh.castShadow = true;
  tubMesh.receiveShadow = true;
  bodyGroup.add(tubMesh);

  // 3. Front avionics cowl & rear photovoltaic solar deck
  const cowlGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.06, 0.46));
  const cowlMesh = new THREE.Mesh(cowlGeo, graphiteMat);
  cowlMesh.position.set(0, 0.28, -0.58);
  cowlMesh.castShadow = true;
  bodyGroup.add(cowlMesh);

  const solarGeo = trackGeo(new THREE.BoxGeometry(0.86, 0.05, 0.72));
  const solarMesh = new THREE.Mesh(solarGeo, solarMat);
  solarMesh.position.set(0, 0.29, 0.52);
  solarMesh.rotation.x = 0.14;
  solarMesh.castShadow = true;
  bodyGroup.add(solarMesh);

  // 4. Front & rear amber accent light bars (from rover.png)
  const lightBarGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.05, 0.05));
  for (const sx of [-0.24, 0.24]) {
    const frontLed = new THREE.Mesh(lightBarGeo, amberMat);
    frontLed.position.set(sx, 0.05, -1.08);
    bodyGroup.add(frontLed);

    const rearLed = new THREE.Mesh(lightBarGeo, amberMat);
    rearLed.position.set(sx, 0.05, 1.08);
    bodyGroup.add(rearLed);
  }

  // 5. Front-left vertical camera mast + stereo head (from rover.png)
  const mastGroup = new THREE.Group();
  mastGroup.position.set(-0.34, 0.26, -0.66);
  bodyGroup.add(mastGroup);

  const mastPoleGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.055, 0.72, 12));
  const mastPole = new THREE.Mesh(mastPoleGeo, strutMat);
  mastPole.position.y = 0.36;
  mastPole.castShadow = true;
  mastGroup.add(mastPole);

  const mastHead = new THREE.Group();
  mastHead.position.y = 0.76;
  mastGroup.add(mastHead);

  const headBoxGeo = trackGeo(new THREE.BoxGeometry(0.38, 0.18, 0.22));
  const headBox = new THREE.Mesh(headBoxGeo, hullMat);
  headBox.castShadow = true;
  mastHead.add(headBox);

  const mainLensGeo = trackGeo(new THREE.CylinderGeometry(0.065, 0.065, 0.06, 16));
  mainLensGeo.rotateX(Math.PI / 2);
  const mainLens = new THREE.Mesh(mainLensGeo, amberMat);
  mainLens.position.set(0.08, 0, -0.11);
  mastHead.add(mainLens);

  const subLensGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.05, 12));
  subLensGeo.rotateX(Math.PI / 2);
  const subLens = new THREE.Mesh(subLensGeo, graphiteMat);
  subLens.position.set(-0.09, 0.01, -0.11);
  mastHead.add(subLens);

  // Cockpit camera anchor positioned slightly above & ahead of the stereo camera mast
  const cockpitAnchor = new THREE.Object3D();
  cockpitAnchor.position.set(0, 0.16, -0.18);
  mastHead.add(cockpitAnchor);

  // Mast stereo camera optical mount facing forward (-Z) with gentle -5 deg horizon pitch
  const mastCameraMount = new THREE.Object3D();
  mastCameraMount.position.set(0.05, 0.01, -0.16);
  mastCameraMount.rotation.x = -0.085;
  mastHead.add(mastCameraMount);

  // 6. Rear telemetry whip antenna
  const antBaseGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.05, 0.08, 10));
  const antBase = new THREE.Mesh(antBaseGeo, graphiteMat);
  antBase.position.set(0.26, 0.3, 0.12);
  bodyGroup.add(antBase);

  const antRodGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.02, 0.62, 8));
  const antRod = new THREE.Mesh(antRodGeo, strutMat);
  antRod.position.set(0.26, 0.62, 0.12);
  antRod.rotation.z = -0.08;
  antRod.castShadow = true;
  bodyGroup.add(antRod);

  // 7. Rocker-Bogie Suspension + 6 Grooved Wheels
  const wheelGeo = trackGeo(
    new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 20)
  );
  wheelGeo.rotateZ(Math.PI / 2);
  const treadRingGeo = trackGeo(new THREE.TorusGeometry(WHEEL_RADIUS + 0.005, 0.02, 6, 20));
  treadRingGeo.rotateY(Math.PI / 2);
  const hubGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.16, WHEEL_WIDTH + 0.04, 14));
  hubGeo.rotateZ(Math.PI / 2);
  const jointGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.075, 0.12, 12));
  jointGeo.rotateZ(Math.PI / 2);

  const makeWheelAssembly = (): {
    steerGroup: THREE.Group;
    spinGroup: THREE.Group;
  } => {
    const steerGroup = new THREE.Group();
    const spinGroup = new THREE.Group();
    steerGroup.add(spinGroup);

    const tire = new THREE.Mesh(wheelGeo, tireMat);
    tire.castShadow = true;
    tire.receiveShadow = true;
    spinGroup.add(tire);

    for (const offset of [-0.08, 0, 0.08]) {
      const ring = new THREE.Mesh(treadRingGeo, graphiteMat);
      ring.position.x = offset;
      spinGroup.add(ring);
    }

    const hub = new THREE.Mesh(hubGeo, amberMat);
    spinGroup.add(hub);

    return { steerGroup, spinGroup };
  };

  const makeStrut = (
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius = 0.038
  ): THREE.Mesh => {
    const dir = to.clone().sub(from);
    const len = Math.max(0.05, dir.length());
    const g = trackGeo(new THREE.CylinderGeometry(radius, radius, len, 10));
    const m = new THREE.Mesh(g, strutMat);
    m.position.copy(from).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    m.castShadow = true;
    return m;
  };

  // Left & Right Rocker-Bogie Groups
  const buildSideSuspension = (side: 'left' | 'right') => {
    const sx = side === 'left' ? -1 : 1;
    const armX = sx * 0.78;
    const wheelX = sx * 1.02;

    const rocker = new THREE.Group();
    rocker.position.set(0, 0.62, -0.18);
    root.add(rocker);

    // Main rocker pivot joint at chassis wall
    const mainJoint = new THREE.Mesh(jointGeo, graphiteMat);
    mainJoint.position.set(armX, 0, 0);
    rocker.add(mainJoint);

    // Rocker forward leg to front wheel (-1.05 -> relative z = -0.87, y = -0.26)
    rocker.add(
      makeStrut(
        new THREE.Vector3(armX, 0, 0),
        new THREE.Vector3(armX, -0.26, -0.87)
      )
    );
    rocker.add(
      makeStrut(
        new THREE.Vector3(armX, -0.26, -0.87),
        new THREE.Vector3(wheelX, -0.26, -0.87),
        0.032
      )
    );
    const fJoint = new THREE.Mesh(jointGeo, graphiteMat);
    fJoint.position.set(armX, -0.26, -0.87);
    rocker.add(fJoint);

    // Rocker rear leg to bogie pivot (z = +0.55 relative = +0.73)
    rocker.add(
      makeStrut(
        new THREE.Vector3(armX, 0, 0),
        new THREE.Vector3(armX, -0.06, 0.73)
      )
    );

    const bogie = new THREE.Group();
    bogie.position.set(0, -0.06, 0.73);
    rocker.add(bogie);

    const bJoint = new THREE.Mesh(jointGeo, graphiteMat);
    bJoint.position.set(armX, 0, 0);
    bogie.add(bJoint);

    // Bogie legs to mid wheel (world z=+0.05 => rel -0.50) and rear wheel (world z=+1.05 => rel +0.50)
    bogie.add(
      makeStrut(
        new THREE.Vector3(armX, 0, 0),
        new THREE.Vector3(armX, -0.2, -0.5)
      )
    );
    bogie.add(
      makeStrut(
        new THREE.Vector3(armX, -0.2, -0.5),
        new THREE.Vector3(wheelX, -0.2, -0.5),
        0.032
      )
    );

    bogie.add(
      makeStrut(
        new THREE.Vector3(armX, 0, 0),
        new THREE.Vector3(armX, -0.2, 0.5)
      )
    );
    bogie.add(
      makeStrut(
        new THREE.Vector3(armX, -0.2, 0.5),
        new THREE.Vector3(wheelX, -0.2, 0.5),
        0.032
      )
    );

    const frontWheel = makeWheelAssembly();
    frontWheel.steerGroup.position.set(wheelX, -0.26, -0.87);
    rocker.add(frontWheel.steerGroup);

    const midWheel = makeWheelAssembly();
    midWheel.steerGroup.position.set(wheelX, -0.2, -0.5);
    bogie.add(midWheel.steerGroup);

    const rearWheel = makeWheelAssembly();
    rearWheel.steerGroup.position.set(wheelX, -0.2, 0.5);
    bogie.add(rearWheel.steerGroup);

    return {
      rocker,
      bogie,
      wheels: [frontWheel, midWheel, rearWheel],
    };
  };

  const leftSide = buildSideSuspension('left');
  const rightSide = buildSideSuspension('right');

  return {
    root,
    bodyGroup,
    leftRocker: leftSide.rocker,
    rightRocker: rightSide.rocker,
    leftBogie: leftSide.bogie,
    rightBogie: rightSide.bogie,
    wheelSpinGroups: [
      leftSide.wheels[0].spinGroup,
      leftSide.wheels[1].spinGroup,
      leftSide.wheels[2].spinGroup,
      rightSide.wheels[0].spinGroup,
      rightSide.wheels[1].spinGroup,
      rightSide.wheels[2].spinGroup,
    ],
    wheelSteerGroups: [
      leftSide.wheels[0].steerGroup,
      leftSide.wheels[1].steerGroup,
      leftSide.wheels[2].steerGroup,
      rightSide.wheels[0].steerGroup,
      rightSide.wheels[1].steerGroup,
      rightSide.wheels[2].steerGroup,
    ],
    mastHead,
    cockpitAnchor,
    mastCameraMount,
    wheelOffsets: WHEEL_POSITIONS.map((w) => ({ x: w.x, z: w.z })),
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}

/**
 * Updates 6 wheel spin rotations, front/rear steering pivots, and rocker-bogie articulation
 * from real wheel ground contact heights relative to the rover's fitted plane.
 */
export function updateRoverSuspensionAndWheels(
  rig: ProceduralRoverRig,
  wheelSpinRad: number,
  steerInput: number,
  wheelHeightDeltas: ReadonlyArray<number>, // [FL, ML, RL, FR, MR, RR] relative to ground center
  dt: number
): void {
  const safeDt = Math.max(0.001, Math.min(0.05, dt));
  const damp = 1 - Math.exp(-14 * safeDt);

  const targetSteerFront = steerInput * 0.34;
  const targetSteerRear = -steerInput * 0.24;

  for (let i = 0; i < 6; i++) {
    rig.wheelSpinGroups[i].rotation.x = -wheelSpinRad;
  }

  // Front wheels: 0 (FL), 3 (FR); Rear wheels: 2 (RL), 5 (RR)
  rig.wheelSteerGroups[0].rotation.y +=
    (targetSteerFront - rig.wheelSteerGroups[0].rotation.y) * damp;
  rig.wheelSteerGroups[3].rotation.y +=
    (targetSteerFront - rig.wheelSteerGroups[3].rotation.y) * damp;
  rig.wheelSteerGroups[2].rotation.y +=
    (targetSteerRear - rig.wheelSteerGroups[2].rotation.y) * damp;
  rig.wheelSteerGroups[5].rotation.y +=
    (targetSteerRear - rig.wheelSteerGroups[5].rotation.y) * damp;

  if (wheelHeightDeltas.length >= 6) {
    // Left rocker pitches from front-left (0) vs rear-bogie average (1,2)
    const leftRearAvg = (wheelHeightDeltas[1] + wheelHeightDeltas[2]) * 0.5;
    const leftRockerTarget = THREE.MathUtils.clamp(
      Math.atan2(wheelHeightDeltas[0] - leftRearAvg, 1.6),
      -0.28,
      0.28
    );
    const leftBogieTarget = THREE.MathUtils.clamp(
      Math.atan2(wheelHeightDeltas[1] - wheelHeightDeltas[2], 1.0),
      -0.32,
      0.32
    );

    // Right rocker pitches from front-right (3) vs rear-bogie average (4,5)
    const rightRearAvg = (wheelHeightDeltas[4] + wheelHeightDeltas[5]) * 0.5;
    const rightRockerTarget = THREE.MathUtils.clamp(
      Math.atan2(wheelHeightDeltas[3] - rightRearAvg, 1.6),
      -0.28,
      0.28
    );
    const rightBogieTarget = THREE.MathUtils.clamp(
      Math.atan2(wheelHeightDeltas[4] - wheelHeightDeltas[5], 1.0),
      -0.32,
      0.32
    );

    rig.leftRocker.rotation.x += (leftRockerTarget - rig.leftRocker.rotation.x) * damp;
    rig.leftBogie.rotation.x += (leftBogieTarget - rig.leftBogie.rotation.x) * damp;
    rig.rightRocker.rotation.x += (rightRockerTarget - rig.rightRocker.rotation.x) * damp;
    rig.rightBogie.rotation.x += (rightBogieTarget - rig.rightBogie.rotation.x) * damp;
  }
}
