import * as THREE from 'three';

export interface CarVisual {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  paintMaterial: THREE.MeshPhysicalMaterial;
  taillightMaterial: THREE.MeshStandardMaterial;
  wheelPivots: THREE.Group[]; // [FL, FR, RL, RR]
  wheelMeshes: THREE.Group[];
  flameLeft: THREE.Mesh;
  flameRight: THREE.Mesh;
  shadowDisc: THREE.Mesh;
  setColor: (hex: string) => void;
  setState: (opts: {
    wheelSpin: number;
    steerAngle: number;
    boosting: boolean;
    braking: boolean;
    pitch: number;
    roll: number;
    time: number;
  }) => void;
}

let sharedGeoms: {
  hull: THREE.ExtrudeGeometry;
  carbonUnder: THREE.BoxGeometry;
  splitter: THREE.BoxGeometry;
  sideSkirt: THREE.BoxGeometry;
  intake: THREE.BoxGeometry;
  canopy: THREE.ExtrudeGeometry;
  rearLouver: THREE.BoxGeometry;
  rearPanel: THREE.BoxGeometry;
  diffuserFin: THREE.BoxGeometry;
  hoodVent: THREE.BoxGeometry;
  wingBlade: THREE.BoxGeometry;
  wingPylon: THREE.BoxGeometry;
  wingEndplate: THREE.BoxGeometry;
  tire: THREE.CylinderGeometry;
  rim: THREE.CylinderGeometry;
  spoke: THREE.BoxGeometry;
  caliper: THREE.BoxGeometry;
  headlight: THREE.BoxGeometry;
  taillightStrip: THREE.BoxGeometry;
  exhaust: THREE.CylinderGeometry;
  flame: THREE.ConeGeometry;
  shadow: THREE.PlaneGeometry;
} | null = null;

function getSharedCarGeometries() {
  if (sharedGeoms) return sharedGeoms;

  const hullShape = new THREE.Shape();
  hullShape.moveTo(-2.22, 0.34);
  hullShape.lineTo(-1.92, 0.58);
  hullShape.lineTo(-0.85, 0.76);
  hullShape.lineTo(0.28, 0.9);
  hullShape.lineTo(1.75, 0.92);
  hullShape.lineTo(2.16, 0.76);
  hullShape.lineTo(2.18, 0.34);
  hullShape.lineTo(-2.22, 0.34);

  const hull = new THREE.ExtrudeGeometry(hullShape, {
    depth: 1.82,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.11,
    bevelSegments: 3,
  });
  hull.center();
  hull.rotateY(Math.PI / 2);

  const canopyShape = new THREE.Shape();
  canopyShape.moveTo(-0.98, 0.0);
  canopyShape.lineTo(-0.34, 0.42);
  canopyShape.lineTo(0.56, 0.44);
  canopyShape.lineTo(1.36, 0.08);
  canopyShape.lineTo(1.36, 0.0);
  canopyShape.closePath();

  const canopy = new THREE.ExtrudeGeometry(canopyShape, {
    depth: 1.26,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.07,
    bevelSegments: 2,
  });
  canopy.center();
  canopy.rotateY(Math.PI / 2);

  const tire = new THREE.CylinderGeometry(0.37, 0.37, 0.32, 20);
  tire.rotateZ(Math.PI / 2);

  const rim = new THREE.CylinderGeometry(0.24, 0.24, 0.34, 14);
  rim.rotateZ(Math.PI / 2);

  const exhaust = new THREE.CylinderGeometry(0.085, 0.105, 0.28, 12);
  exhaust.rotateX(Math.PI / 2);

  const flame = new THREE.ConeGeometry(0.14, 1.05, 10);
  flame.rotateX(Math.PI / 2);
  flame.translate(0, 0, 0.52);

  const shadow = new THREE.PlaneGeometry(3.5, 5.8);
  shadow.rotateX(-Math.PI / 2);

  sharedGeoms = {
    hull,
    carbonUnder: new THREE.BoxGeometry(2.02, 0.18, 4.42),
    splitter: new THREE.BoxGeometry(2.16, 0.07, 0.64),
    sideSkirt: new THREE.BoxGeometry(0.16, 0.16, 2.4),
    intake: new THREE.BoxGeometry(0.18, 0.3, 0.92),
    canopy,
    rearLouver: new THREE.BoxGeometry(0.95, 0.05, 0.72),
    rearPanel: new THREE.BoxGeometry(1.88, 0.34, 0.12),
    diffuserFin: new THREE.BoxGeometry(0.05, 0.22, 0.36),
    hoodVent: new THREE.BoxGeometry(0.92, 0.05, 0.64),
    wingBlade: new THREE.BoxGeometry(2.14, 0.065, 0.44),
    wingPylon: new THREE.BoxGeometry(0.07, 0.42, 0.28),
    wingEndplate: new THREE.BoxGeometry(0.05, 0.28, 0.52),
    tire,
    rim,
    spoke: new THREE.BoxGeometry(0.35, 0.045, 0.45),
    caliper: new THREE.BoxGeometry(0.12, 0.2, 0.14),
    headlight: new THREE.BoxGeometry(0.42, 0.09, 0.1),
    taillightStrip: new THREE.BoxGeometry(0.64, 0.085, 0.09),
    exhaust,
    flame,
    shadow,
  };
  return sharedGeoms;
}

export function createCarVisual(colorHex: string, contactShadowTex: THREE.Texture): CarVisual {
  const g = getSharedCarGeometries();
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(colorHex),
    metalness: 0.62,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.09,
  });

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x11161f,
    metalness: 0.3,
    roughness: 0.55,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x091322,
    metalness: 0.2,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x14161a,
    metalness: 0.04,
    roughness: 0.92,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xc8d1dd,
    metalness: 0.88,
    roughness: 0.22,
  });

  const caliperMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    metalness: 0.4,
    roughness: 0.32,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xfff3c4,
    emissiveIntensity: 2.0,
    roughness: 0.15,
  });

  const taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0x991b1b,
    emissive: 0xff1f1f,
    emissiveIntensity: 1.85,
    roughness: 0.18,
  });

  const flameMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // 1. Primary sculpted hull
  const hull = new THREE.Mesh(g.hull, paintMaterial);
  hull.position.set(0, 0.72, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);

  // 2. Underbody carbon chassis, front splitter, side skirts & side intakes
  const under = new THREE.Mesh(g.carbonUnder, carbonMat);
  under.position.set(0, 0.34, 0);
  under.castShadow = true;
  bodyGroup.add(under);

  const splitter = new THREE.Mesh(g.splitter, carbonMat);
  splitter.position.set(0, 0.29, -2.1);
  bodyGroup.add(splitter);

  const skirtL = new THREE.Mesh(g.sideSkirt, carbonMat);
  skirtL.position.set(-1.05, 0.34, 0.08);
  const skirtR = new THREE.Mesh(g.sideSkirt, carbonMat);
  skirtR.position.set(1.05, 0.34, 0.08);
  bodyGroup.add(skirtL, skirtR);

  const intakeL = new THREE.Mesh(g.intake, carbonMat);
  intakeL.position.set(-1.03, 0.68, 0.48);
  const intakeR = new THREE.Mesh(g.intake, carbonMat);
  intakeR.position.set(1.03, 0.68, 0.48);
  bodyGroup.add(intakeL, intakeR);

  // 3. Tinted cockpit canopy, hood vent & rear engine glass louvers
  const canopy = new THREE.Mesh(g.canopy, glassMat);
  canopy.position.set(0, 1.13, 0.14);
  canopy.castShadow = true;
  bodyGroup.add(canopy);

  const vent = new THREE.Mesh(g.hoodVent, carbonMat);
  vent.position.set(0, 0.89, -1.28);
  vent.rotation.x = 0.14;
  bodyGroup.add(vent);

  const louver = new THREE.Mesh(g.rearLouver, carbonMat);
  louver.position.set(0, 0.99, 1.25);
  louver.rotation.x = -0.14;
  bodyGroup.add(louver);

  // 4. Blacked-out Rear Fascia + Diffuser Fins + Glowing Twin LED Taillights
  const rearPanel = new THREE.Mesh(g.rearPanel, carbonMat);
  rearPanel.position.set(0, 0.68, 2.24);
  bodyGroup.add(rearPanel);

  for (const fx of [-0.62, -0.22, 0.22, 0.62]) {
    const fin = new THREE.Mesh(g.diffuserFin, carbonMat);
    fin.position.set(fx, 0.35, 2.18);
    bodyGroup.add(fin);
  }

  const tailL = new THREE.Mesh(g.taillightStrip, taillightMaterial);
  tailL.position.set(-0.56, 0.78, 2.31);
  const tailR = new THREE.Mesh(g.taillightStrip, taillightMaterial);
  tailR.position.set(0.56, 0.78, 2.31);
  bodyGroup.add(tailL, tailR);

  // 5. Twin-pylon GT Rear Wing
  const wingBlade = new THREE.Mesh(g.wingBlade, paintMaterial);
  wingBlade.position.set(0, 1.38, 1.98);
  wingBlade.rotation.x = 0.12;
  wingBlade.castShadow = true;
  bodyGroup.add(wingBlade);

  const pylonL = new THREE.Mesh(g.wingPylon, carbonMat);
  pylonL.position.set(-0.56, 1.15, 1.92);
  const pylonR = new THREE.Mesh(g.wingPylon, carbonMat);
  pylonR.position.set(0.56, 1.15, 1.92);
  bodyGroup.add(pylonL, pylonR);

  const endL = new THREE.Mesh(g.wingEndplate, carbonMat);
  endL.position.set(-1.08, 1.36, 1.98);
  const endR = new THREE.Mesh(g.wingEndplate, carbonMat);
  endR.position.set(1.08, 1.36, 1.98);
  bodyGroup.add(endL, endR);

  // 6. Headlights
  const hlL = new THREE.Mesh(g.headlight, headlightMat);
  hlL.position.set(-0.68, 0.68, -2.26);
  hlL.rotation.y = 0.18;
  const hlR = new THREE.Mesh(g.headlight, headlightMat);
  hlR.position.set(0.68, 0.68, -2.26);
  hlR.rotation.y = -0.18;
  bodyGroup.add(hlL, hlR);

  // 7. Twin Titanium Exhausts + Boost Flames
  const exL = new THREE.Mesh(g.exhaust, rimMat);
  exL.position.set(-0.36, 0.42, 2.27);
  const exR = new THREE.Mesh(g.exhaust, rimMat);
  exR.position.set(0.36, 0.42, 2.27);
  bodyGroup.add(exL, exR);

  const flameLeft = new THREE.Mesh(g.flame, flameMat);
  flameLeft.position.set(-0.36, 0.42, 2.34);
  flameLeft.visible = false;
  const flameRight = new THREE.Mesh(g.flame, flameMat);
  flameRight.position.set(0.36, 0.42, 2.34);
  flameRight.visible = false;
  bodyGroup.add(flameLeft, flameRight);

  // 8. Articulated Wheels with wider rear stance
  const wheelCoords: Array<[number, number, number, number]> = [
    [-1.0, 0.37, -1.36, 0.94],
    [1.0, 0.37, -1.36, 0.94],
    [-1.05, 0.37, 1.38, 1.08],
    [1.05, 0.37, 1.38, 1.08],
  ];

  const wheelPivots: THREE.Group[] = [];
  const wheelMeshes: THREE.Group[] = [];

  wheelCoords.forEach(([wx, wy, wz, wScale]) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    pivot.scale.set(wScale, 1, 1);
    root.add(pivot);

    const spinGroup = new THREE.Group();
    pivot.add(spinGroup);

    const tire = new THREE.Mesh(g.tire, tireMat);
    tire.castShadow = true;
    spinGroup.add(tire);

    const rim = new THREE.Mesh(g.rim, rimMat);
    spinGroup.add(rim);

    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(g.spoke, rimMat);
      spoke.rotation.x = (s * Math.PI) / 3;
      spinGroup.add(spoke);
    }

    const caliper = new THREE.Mesh(g.caliper, caliperMat);
    caliper.position.set(wx < 0 ? 0.09 : -0.09, 0.04, 0.14);
    pivot.add(caliper);

    wheelPivots.push(pivot);
    wheelMeshes.push(spinGroup);
  });

  // 9. Soft radial contact shadow plane directly beneath chassis
  const shadowDisc = new THREE.Mesh(
    g.shadow,
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    })
  );
  shadowDisc.position.set(0, 0.04, 0);
  root.add(shadowDisc);

  return {
    root,
    bodyGroup,
    paintMaterial,
    taillightMaterial,
    wheelPivots,
    wheelMeshes,
    flameLeft,
    flameRight,
    shadowDisc,
    setColor(hex: string) {
      paintMaterial.color.set(hex);
    },
    setState(opts) {
      bodyGroup.rotation.x = opts.pitch;
      bodyGroup.rotation.z = opts.roll;
      wheelPivots[0].rotation.y = opts.steerAngle;
      wheelPivots[1].rotation.y = opts.steerAngle;
      for (let i = 0; i < 4; i++) {
        wheelMeshes[i].rotation.x = -opts.wheelSpin;
      }
      taillightMaterial.emissiveIntensity = opts.braking ? 4.4 : 1.85;
      flameLeft.visible = opts.boosting;
      flameRight.visible = opts.boosting;
      if (opts.boosting) {
        const flicker = 0.8 + Math.sin(opts.time * 48) * 0.25;
        flameLeft.scale.set(1, 1, flicker);
        flameRight.scale.set(1, 1, flicker * 1.05);
      }
    },
  };
}
