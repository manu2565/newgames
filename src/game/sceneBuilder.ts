import * as THREE from 'three';
import { getGroundHeightOutsideTrack, projectOntoTrack, type TrackData } from './track';
import type { ProceduralTextures } from './textures';

export interface SceneEnvironment {
  startLights: THREE.Mesh[];
  boostPadMeshes: THREE.Mesh[];
  updateDynamic: (elapsed: number, countdownState: number) => void;
  dispose: () => void;
}

export function buildCoastalCircuitScene(
  scene: THREE.Scene,
  track: TrackData,
  textures: ProceduralTextures,
  isSoftwareGl: boolean
): SceneEnvironment {
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Rich Golden-Hour Mediterranean Sky Dome (zero deprecation warnings, crisp contrast!)
  const sunDirection = new THREE.Vector3(0.55, 0.28, -0.78).normalize();
  const skyGeo = new THREE.SphereGeometry(1400, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDirection },
      uZenith: { value: new THREE.Color(0x164273) },
      uMidSky: { value: new THREE.Color(0x4b89c7) },
      uHorizon: { value: new THREE.Color(0xf0c28b) },
      uSunColor: { value: new THREE.Color(0xfff1cc) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vWorldDir;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      void main() {
        float h = clamp(vWorldDir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.32, h));
        col = mix(col, uZenith, smoothstep(0.28, 0.92, h));
        float sunAmt = max(dot(normalize(vWorldDir), uSunDir), 0.0);
        col += uSunColor * pow(sunAmt, 14.0) * 0.42;
        col += vec3(1.0, 0.96, 0.85) * smoothstep(0.9965, 0.9992, sunAmt) * 1.1;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);
  disposables.push(skyGeo, skyMat);

  scene.background = new THREE.Color(0xe6b986);
  scene.fog = new THREE.FogExp2(0xdfc09a, 0.00145);

  // 2. Balanced warm/cool lighting rig (1 shadow-casting warm golden key + cool sky/ground fill + rim)
  const hemi = new THREE.HemisphereLight(0x88c0f0, 0x3f4330, 0.62);
  scene.add(hemi);

  const sunLight = new THREE.DirectionalLight(0xffd9a3, 1.65);
  sunLight.position.copy(sunDirection).multiplyScalar(220);
  sunLight.position.x += 65;
  sunLight.position.z += 15;
  sunLight.target.position.set(65, 0, 5);
  scene.add(sunLight.target);

  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 40;
    sunLight.shadow.camera.far = 480;
    const d = 165;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
  }
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x8ec5ff, 0.52);
  rimLight.position.set(-140, 95, 130);
  scene.add(rimLight);

  // 3. Animated Shimmering Coastal Ocean
  const waterUniforms = { uTime: { value: 0 } };
  const oceanGeo = new THREE.PlaneGeometry(1800, 1800, isSoftwareGl ? 18 : 48, isSoftwareGl ? 18 : 48);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.MeshStandardMaterial({
    color: 0x0a5375,
    metalness: 0.68,
    roughness: 0.18,
  });
  oceanMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         transformed.y += sin(position.x * 0.04 + uTime * 1.4) * 0.35 + cos(position.z * 0.05 + uTime * 1.1) * 0.25;`
      );
  };
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.position.set(60, -2.4, 0);
  scene.add(ocean);
  disposables.push(oceanGeo, oceanMat);

  // 4. Sculpted Coastal Island Terrain (carved cleanly below roadbed so asphalt is 100% unobstructed)
  const terrainGeo = new THREE.PlaneGeometry(540, 540, 72, 72);
  terrainGeo.rotateX(-Math.PI / 2);
  const tPos = terrainGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i) + 60;
    const z = tPos.getZ(i) + 5;
    tPos.setX(i, x);
    tPos.setZ(i, z);

    const proj = projectOntoTrack(track, x, z);
    const dist = Math.sqrt(proj.distanceSq);
    let y = getGroundHeightOutsideTrack(x, z);

    if (proj.sample.isBridge && dist < 34) {
      y = -3.8;
    } else if (dist < 16) {
      y = proj.sample.pos.y - 1.25;
    } else if (dist < 34) {
      const blend = (dist - 16) / 18;
      const smooth = blend * blend * (3 - 2 * blend);
      y = (proj.sample.pos.y - 1.25) * (1 - smooth) + y * smooth;
    }
    tPos.setY(i, y);
  }
  terrainGeo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.terrainAlbedo,
    roughness: 0.96,
    metalness: 0.0,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);
  disposables.push(terrainGeo, terrainMat);

  // 5. Ribbon-extruded Asphalt Road (FIXED upward winding order!) + Concrete Deck
  const roadGeo = buildRoadRibbon(track, track.roadWidth + 3.2, 0.0, 0.045);
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.roadAlbedo,
    bumpMap: textures.roadBump,
    bumpScale: 0.045,
    roughness: 0.82,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);
  disposables.push(roadGeo, roadMat);

  // Solid underside concrete roadbed & bridge deck
  const deckGeo = buildRoadRibbon(track, track.roadWidth + 4.2, -0.45, 0.045);
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0x7a8594,
    roughness: 0.88,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const deckMesh = new THREE.Mesh(deckGeo, deckMat);
  deckMesh.receiveShadow = true;
  scene.add(deckMesh);
  disposables.push(deckGeo, deckMat);

  // Metallic double-sided galvanized steel guardrails along outer edges
  const railGeoL = buildGuardrailRibbon(track, -track.guardrailOffset);
  const railGeoR = buildGuardrailRibbon(track, track.guardrailOffset);
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xd1dae6,
    metalness: 0.55,
    roughness: 0.38,
    side: THREE.DoubleSide,
  });
  const railL = new THREE.Mesh(railGeoL, railMat);
  const railR = new THREE.Mesh(railGeoR, railMat);
  scene.add(railL, railR);
  disposables.push(railGeoL, railGeoR, railMat);

  // Guardrail posts (instanced)
  const postGeo = new THREE.BoxGeometry(0.24, 1.05, 0.24);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.5, roughness: 0.48 });
  const postIndices: number[] = [];
  for (let i = 0; i < track.sampleCount; i += 2) postIndices.push(i);
  const postInst = new THREE.InstancedMesh(postGeo, postMat, postIndices.length * 2);
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (const i of postIndices) {
    const s = track.samples[i];
    for (const side of [-1, 1]) {
      const off = track.guardrailOffset + 0.16;
      dummy.position.set(
        s.pos.x + s.right.x * side * off,
        s.pos.y + 0.44,
        s.pos.z + s.right.z * side * off
      );
      dummy.rotation.set(0, Math.atan2(-s.tangent.x, -s.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  postInst.instanceMatrix.needsUpdate = true;
  postInst.computeBoundingSphere();
  scene.add(postInst);
  disposables.push(postGeo, postMat);

  // Bridge concrete support pillars along coastal viaduct
  const pierGeo = new THREE.CylinderGeometry(1.4, 1.9, 12, 10);
  const pierMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd6, roughness: 0.85, metalness: 0.05 });
  const bridgeSamples = track.samples.filter((s, idx) => s.isBridge && idx % 10 === 0);
  for (const s of bridgeSamples) {
    const pier = new THREE.Mesh(pierGeo, pierMat);
    pier.position.set(s.pos.x, s.pos.y - 6.2, s.pos.z);
    pier.castShadow = true;
    pier.receiveShadow = true;
    scene.add(pier);
  }
  disposables.push(pierGeo, pierMat);

  // 6. Start/Finish Checkered Line Decal & Iconic Sunlit Grandstand Gantry
  const startSample = track.samples[0];
  const startHeading = Math.atan2(-startSample.tangent.x, -startSample.tangent.z);
  const sfGeo = new THREE.PlaneGeometry(track.roadWidth + 0.6, 3.8);
  sfGeo.rotateX(-Math.PI / 2);
  const sfMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.startFinishLine,
    roughness: 0.68,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const sfLine = new THREE.Mesh(sfGeo, sfMat);
  sfLine.position.set(startSample.pos.x, startSample.pos.y + 0.04, startSample.pos.z);
  sfLine.rotation.y = startHeading;
  scene.add(sfLine);
  disposables.push(sfGeo, sfMat);

  const gantryGroup = new THREE.Group();
  gantryGroup.position.set(startSample.pos.x, startSample.pos.y, startSample.pos.z);
  gantryGroup.rotation.y = startHeading;

  const trussMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.68, roughness: 0.36 });
  const legGeo = new THREE.BoxGeometry(1.4, 11.2, 1.4);
  const legL = new THREE.Mesh(legGeo, trussMat);
  legL.position.set(-12.4, 5.6, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeo, trussMat);
  legR.position.set(12.4, 5.6, 0);
  legR.castShadow = true;
  gantryGroup.add(legL, legR);

  const beamGeo = new THREE.BoxGeometry(26.8, 2.2, 1.8);
  const beam = new THREE.Mesh(beamGeo, trussMat);
  beam.position.set(0, 10.2, 0);
  beam.castShadow = true;
  gantryGroup.add(beam);

  const bannerGeo = new THREE.PlaneGeometry(21.5, 3.6);
  const bannerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.gantryBanner,
    roughness: 0.45,
    side: THREE.DoubleSide,
  });
  const bannerFront = new THREE.Mesh(bannerGeo, bannerMat);
  bannerFront.position.set(0, 10.2, 0.96);
  const bannerBack = new THREE.Mesh(bannerGeo, bannerMat);
  bannerBack.position.set(0, 10.2, -0.96);
  bannerBack.rotation.y = Math.PI;
  gantryGroup.add(bannerFront, bannerBack);

  const lightBoxGeo = new THREE.BoxGeometry(5.6, 1.25, 0.5);
  const lightBox = new THREE.Mesh(lightBoxGeo, trussMat);
  lightBox.position.set(0, 8.2, 0.4);
  gantryGroup.add(lightBox);

  const startLights: THREE.Mesh[] = [];
  const bulbGeo = new THREE.CircleGeometry(0.42, 16);
  for (let i = 0; i < 4; i++) {
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.2,
    });
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(-1.95 + i * 1.3, 8.2, 0.68);
    gantryGroup.add(bulb);
    startLights.push(bulb);
    disposables.push(bulbMat);
  }
  scene.add(gantryGroup);
  disposables.push(trussMat, legGeo, beamGeo, bannerGeo, bannerMat, lightBoxGeo, bulbGeo);

  // 7. Trackside Grandstand beside the Start/Finish straight
  const standGroup = new THREE.Group();
  standGroup.position.set(startSample.pos.x - 21.5, startSample.pos.y, startSample.pos.z + 2);
  standGroup.rotation.y = startHeading + Math.PI / 2;
  const standMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.78, metalness: 0.08 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.58 });
  const seatColors = [0xb91c1c, 0xd97706, 0xe2e8f0, 0x0369a1];
  for (let tier = 0; tier < 4; tier++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(30, 1.15, 2.2), standMat);
    step.position.set(0, 0.6 + tier * 1.15, -tier * 1.9);
    step.castShadow = true;
    step.receiveShadow = true;
    standGroup.add(step);

    const seats = new THREE.Mesh(
      new THREE.BoxGeometry(28.5, 0.45, 0.9),
      new THREE.MeshStandardMaterial({ color: seatColors[tier], roughness: 0.62 })
    );
    seats.position.set(0, 1.32 + tier * 1.15, -tier * 1.9 + 0.35);
    standGroup.add(seats);
  }
  const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(32, 0.45, 9.8), roofMat);
  canopyRoof.position.set(0, 8.8, -2.5);
  canopyRoof.rotation.x = 0.08;
  canopyRoof.castShadow = true;
  standGroup.add(canopyRoof);
  for (const px of [-14, 0, 14]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 8.6, 8), roofMat);
    col.position.set(px, 4.3, -6.2);
    standGroup.add(col);
  }
  scene.add(standGroup);
  disposables.push(standMat, roofMat);

  // 8. Glowing Boost Pads along straights and corner exits
  const boostPadMeshes: THREE.Mesh[] = [];
  const padGeo = new THREE.PlaneGeometry(4.2, 9.4);
  padGeo.rotateX(-Math.PI / 2);
  for (const pad of track.boostPads) {
    const padMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.boostPad,
      emissive: 0x38bdf8,
      emissiveMap: textures.boostPad,
      emissiveIntensity: 1.4,
      roughness: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(padGeo, padMat);
    mesh.position.set(pad.pos.x, pad.pos.y + 0.02, pad.pos.z);
    mesh.rotation.y = pad.heading;
    scene.add(mesh);
    boostPadMeshes.push(mesh);
    disposables.push(padMat);
  }
  disposables.push(padGeo);

  // 9. High-Visibility Corner Chevron Boards on sharp turns
  const chevGeo = new THREE.PlaneGeometry(3.4, 1.7);
  const chevMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.chevronSign,
    emissive: 0x804b06,
    emissiveIntensity: 0.6,
    roughness: 0.35,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < track.sampleCount; i += 6) {
    const s = track.samples[i];
    if (Math.abs(s.curvature) > 0.032) {
      const outsideSign = -Math.sign(s.curvature);
      const board = new THREE.Mesh(chevGeo, chevMat);
      const dist = track.guardrailOffset + 1.1;
      board.position.set(
        s.pos.x + s.right.x * outsideSign * dist,
        s.pos.y + 2.0,
        s.pos.z + s.right.z * outsideSign * dist
      );
      board.rotation.y = Math.atan2(-s.tangent.x, -s.tangent.z);
      if (outsideSign < 0) board.rotation.y += Math.PI;
      scene.add(board);
    }
  }
  disposables.push(chevGeo, chevMat);

  // 10. Instanced Mediterranean Cypress & Multi-tier Pine Trees
  const treeCoords: Array<{ x: number; y: number; z: number; scale: number; tint: THREE.Color }> = [];
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const treeTints = [0x2d5029, 0x3b6333, 0x244222, 0x4b7038];

  for (let i = 0; i < 240; i++) {
    const x = -110 + rand() * 340;
    const z = -175 + rand() * 355;
    const proj = projectOntoTrack(track, x, z);
    const dist = Math.sqrt(proj.distanceSq);
    if (dist < 22 || dist > 160) continue;
    if (proj.sample.isBridge && dist < 44) continue;
    const y = getGroundHeightOutsideTrack(x, z);
    if (y < 0.2) continue;
    if (Math.hypot(x - (startSample.pos.x - 21.5), z - (startSample.pos.z + 2)) < 25) continue;
    treeCoords.push({
      x,
      y,
      z,
      scale: 0.78 + rand() * 0.65,
      tint: new THREE.Color(treeTints[Math.floor(rand() * treeTints.length)]),
    });
  }

  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.45, 3.2, 6);
  trunkGeo.translate(0, 1.6, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3728, roughness: 0.94 });
  const coneLowGeo = new THREE.ConeGeometry(2.6, 6.2, 7);
  coneLowGeo.translate(0, 4.8, 0);
  const coneHighGeo = new THREE.ConeGeometry(1.85, 6.0, 7);
  coneHighGeo.translate(0, 8.0, 0);
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, flatShading: true });

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCoords.length);
  const foliageLowInst = new THREE.InstancedMesh(coneLowGeo, foliageMat, treeCoords.length);
  const foliageHighInst = new THREE.InstancedMesh(coneHighGeo, foliageMat, treeCoords.length);
  foliageLowInst.castShadow = !isSoftwareGl;
  foliageLowInst.receiveShadow = true;

  treeCoords.forEach((tc, i) => {
    dummy.position.set(tc.x, tc.y - 0.15, tc.z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(tc.scale, tc.scale * (0.9 + rand() * 0.3), tc.scale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    foliageLowInst.setMatrixAt(i, dummy.matrix);
    foliageHighInst.setMatrixAt(i, dummy.matrix);
    foliageLowInst.setColorAt(i, tc.tint);
    foliageHighInst.setColorAt(i, tc.tint.clone().offsetHSL(0, 0, 0.05));
  });
  trunkInst.instanceMatrix.needsUpdate = true;
  foliageLowInst.instanceMatrix.needsUpdate = true;
  foliageHighInst.instanceMatrix.needsUpdate = true;
  if (foliageLowInst.instanceColor) foliageLowInst.instanceColor.needsUpdate = true;
  if (foliageHighInst.instanceColor) foliageHighInst.instanceColor.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  foliageLowInst.computeBoundingSphere();
  foliageHighInst.computeBoundingSphere();
  scene.add(trunkInst, foliageLowInst, foliageHighInst);
  disposables.push(trunkGeo, trunkMat, coneLowGeo, coneHighGeo, foliageMat);

  // 11. Instanced Sculpted Coastal Canyon Rock Formations & Cliffs
  const rockCoords: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; tint: THREE.Color }> = [];
  const rockTints = [0x927c63, 0x856e56, 0xa28c74, 0x76624f];
  for (let i = 0; i < 110; i++) {
    const x = -130 + rand() * 380;
    const z = -190 + rand() * 380;
    const proj = projectOntoTrack(track, x, z);
    const dist = Math.sqrt(proj.distanceSq);
    if (dist < 28 || dist > 185) continue;
    const y = getGroundHeightOutsideTrack(x, z);
    rockCoords.push({
      x,
      y: y - 1.2,
      z,
      sx: 3.5 + rand() * 9.5,
      sy: 3.5 + rand() * 14,
      sz: 3.5 + rand() * 9.5,
      tint: new THREE.Color(rockTints[Math.floor(rand() * rockTints.length)]),
    });
  }

  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, flatShading: true });
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCoords.length);
  rockInst.receiveShadow = true;
  rockCoords.forEach((rc, i) => {
    dummy.position.set(rc.x, rc.y + rc.sy * 0.35, rc.z);
    dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
    dummy.scale.set(rc.sx, rc.sy, rc.sz);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    rockInst.setColorAt(i, rc.tint);
  });
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  scene.add(rockInst);
  disposables.push(rockGeo, rockMat);

  return {
    startLights,
    boostPadMeshes,
    updateDynamic(elapsed: number, countdownState: number) {
      waterUniforms.uTime.value = elapsed;

      const pulse = 1.0 + Math.sin(elapsed * 6.5) * 0.35;
      for (const pad of boostPadMeshes) {
        const mat = pad.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = pulse;
      }

      startLights.forEach((bulb, idx) => {
        const mat = bulb.material as THREE.MeshStandardMaterial;
        if (countdownState === 0) {
          mat.emissive.setHex(0x22c55e);
          mat.emissiveIntensity = 3.2;
        } else if (countdownState > 0 && idx < 4 - countdownState) {
          mat.emissive.setHex(countdownState === 1 ? 0xf59e0b : 0xef4444);
          mat.emissiveIntensity = 3.0;
        } else {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      });
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

function buildRoadRibbon(
  track: TrackData,
  width: number,
  yOffset: number,
  vScale: number
): THREE.BufferGeometry {
  const n = track.sampleCount;
  const halfW = width * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = track.samples[i % n];
    const dist = i === n ? track.totalLength : s.s;

    positions.push(
      s.pos.x - s.right.x * halfW,
      s.pos.y + yOffset,
      s.pos.z - s.right.z * halfW
    );
    positions.push(
      s.pos.x + s.right.x * halfW,
      s.pos.y + yOffset,
      s.pos.z + s.right.z * halfW
    );

    uvs.push(0, dist * vScale);
    uvs.push(1, dist * vScale);

    if (i < n) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Upward-facing normal (+Y) winding order!
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildGuardrailRibbon(track: TrackData, lateralOffset: number): THREE.BufferGeometry {
  const n = track.sampleCount;
  const positions: number[] = [];
  const indices: number[] = [];
  const hLow = 0.42;
  const hHigh = 0.96;

  for (let i = 0; i <= n; i++) {
    const s = track.samples[i % n];
    const x = s.pos.x + s.right.x * lateralOffset;
    const z = s.pos.z + s.right.z * lateralOffset;
    positions.push(x, s.pos.y + hLow, z);
    positions.push(x, s.pos.y + hHigh, z);

    if (i < n) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
