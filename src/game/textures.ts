import * as THREE from 'three';

export interface ProceduralTextures {
  roadAlbedo: THREE.CanvasTexture;
  roadBump: THREE.CanvasTexture;
  startFinishLine: THREE.CanvasTexture;
  gantryBanner: THREE.CanvasTexture;
  boostPad: THREE.CanvasTexture;
  chevronSign: THREE.CanvasTexture;
  terrainAlbedo: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  const created: THREE.Texture[] = [];
  const register = (tex: THREE.CanvasTexture, isColor: boolean, repeatX = 1, repeatY = 1) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    created.push(tex);
    return tex;
  };

  // 1. Rich high-contrast asphalt road albedo with edge lines, wear grooves & crisp FIA red/white kerbs
  const [roadCanvas, rCtx] = makeCanvas(512, 512);
  rCtx.fillStyle = '#1f252e';
  rCtx.fillRect(0, 0, 512, 512);

  // Asphalt aggregate grain
  for (let i = 0; i < 20000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const shade = 24 + Math.floor(Math.random() * 34);
    const alpha = 0.25 + Math.random() * 0.35;
    rCtx.fillStyle = `rgba(${shade},${shade + 3},${shade + 8},${alpha})`;
    rCtx.fillRect(x, y, 2, 2);
  }

  // Darkened racing tire tracks
  const gradL = rCtx.createLinearGradient(115, 0, 215, 0);
  gradL.addColorStop(0, 'rgba(8,10,14,0)');
  gradL.addColorStop(0.5, 'rgba(8,10,14,0.45)');
  gradL.addColorStop(1, 'rgba(8,10,14,0)');
  rCtx.fillStyle = gradL;
  rCtx.fillRect(115, 0, 100, 512);

  const gradR = rCtx.createLinearGradient(297, 0, 397, 0);
  gradR.addColorStop(0, 'rgba(8,10,14,0)');
  gradR.addColorStop(0.5, 'rgba(8,10,14,0.45)');
  gradR.addColorStop(1, 'rgba(8,10,14,0)');
  rCtx.fillStyle = gradR;
  rCtx.fillRect(297, 0, 100, 512);

  // Outer concrete shoulder
  rCtx.fillStyle = '#39404b';
  rCtx.fillRect(0, 0, 48, 512);
  rCtx.fillRect(464, 0, 48, 512);

  // Crisp red & white FIA apex kerbs
  const stripeH = 64;
  for (let y = 0; y < 512; y += stripeH) {
    const isRed = (y / stripeH) % 2 === 0;
    rCtx.fillStyle = isRed ? '#b91c1c' : '#e2e8f0';
    rCtx.fillRect(16, y, 28, stripeH);
    rCtx.fillRect(468, y, 28, stripeH);
  }

  // Bright white track edge lines
  rCtx.fillStyle = '#e2e8f0';
  rCtx.fillRect(54, 0, 10, 512);
  rCtx.fillRect(448, 0, 10, 512);

  // Amber dashed centerline
  rCtx.fillStyle = '#f59e0b';
  rCtx.fillRect(251, 20, 10, 172);
  rCtx.fillRect(251, 276, 10, 172);

  const roadAlbedo = register(new THREE.CanvasTexture(roadCanvas), true, 1, 1);

  // 2. Road bump map
  const [bumpCanvas, bCtx] = makeCanvas(256, 256);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 14000; i++) {
    const v = 86 + Math.floor(Math.random() * 84);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const roadBump = register(new THREE.CanvasTexture(bumpCanvas), false, 1, 2);

  // 3. Checkered Start/Finish line decal
  const [sfCanvas, sfCtx] = makeCanvas(512, 128);
  const cell = 32;
  for (let y = 0; y < 128; y += cell) {
    for (let x = 0; x < 512; x += cell) {
      const dark = (x / cell + y / cell) % 2 === 0;
      sfCtx.fillStyle = dark ? '#0b1120' : '#f1f5f9';
      sfCtx.fillRect(x, y, cell, cell);
    }
  }
  const startFinishLine = register(new THREE.CanvasTexture(sfCanvas), true, 1, 1);
  startFinishLine.wrapS = THREE.ClampToEdgeWrapping;
  startFinishLine.wrapT = THREE.ClampToEdgeWrapping;

  // 4. Overhead Start/Finish Gantry Banner
  const [banCanvas, banCtx] = makeCanvas(1024, 192);
  banCtx.fillStyle = '#0f172a';
  banCtx.fillRect(0, 0, 1024, 192);
  banCtx.fillStyle = '#f59e0b';
  banCtx.fillRect(0, 0, 1024, 14);
  banCtx.fillRect(0, 178, 1024, 14);
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 4; c++) {
      banCtx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#1e293b';
      banCtx.fillRect(20 + c * 26, 20 + r * 26, 24, 24);
      banCtx.fillRect(898 + c * 26, 20 + r * 26, 24, 24);
    }
  }
  banCtx.fillStyle = '#f8fafc';
  banCtx.font = 'bold 84px sans-serif';
  banCtx.textAlign = 'center';
  banCtx.textBaseline = 'middle';
  banCtx.fillText('APEX HORIZON', 512, 88);
  banCtx.fillStyle = '#fbbf24';
  banCtx.font = 'bold 26px sans-serif';
  banCtx.fillText('COASTAL GRAND PRIX', 512, 148);
  const gantryBanner = register(new THREE.CanvasTexture(banCanvas), true, 1, 1);
  gantryBanner.wrapS = THREE.ClampToEdgeWrapping;
  gantryBanner.wrapT = THREE.ClampToEdgeWrapping;

  // 5. Boost Pad glowing chevron strip
  const [padCanvas, pCtx] = makeCanvas(256, 512);
  pCtx.fillStyle = '#082032';
  pCtx.fillRect(0, 0, 256, 512);
  pCtx.fillStyle = '#38bdf8';
  pCtx.fillRect(0, 0, 20, 512);
  pCtx.fillRect(236, 0, 20, 512);
  for (let i = 0; i < 4; i++) {
    const cy = 38 + i * 124;
    pCtx.fillStyle = i % 2 === 0 ? '#38bdf8' : '#fbbf24';
    pCtx.beginPath();
    pCtx.moveTo(128, cy);
    pCtx.lineTo(220, cy + 72);
    pCtx.lineTo(220, cy + 104);
    pCtx.lineTo(128, cy + 32);
    pCtx.lineTo(36, cy + 104);
    pCtx.lineTo(36, cy + 72);
    pCtx.closePath();
    pCtx.fill();
  }
  const boostPad = register(new THREE.CanvasTexture(padCanvas), true, 1, 1);

  // 6. Corner Chevron Signboard
  const [chevCanvas, cCtx] = makeCanvas(256, 128);
  cCtx.fillStyle = '#0f172a';
  cCtx.fillRect(0, 0, 256, 128);
  cCtx.fillStyle = '#f59e0b';
  cCtx.beginPath();
  cCtx.moveTo(64, 14);
  cCtx.lineTo(132, 14);
  cCtx.lineTo(192, 64);
  cCtx.lineTo(132, 114);
  cCtx.lineTo(64, 114);
  cCtx.lineTo(124, 64);
  cCtx.closePath();
  cCtx.fill();
  const chevronSign = register(new THREE.CanvasTexture(chevCanvas), true, 1, 1);
  chevronSign.wrapS = THREE.ClampToEdgeWrapping;
  chevronSign.wrapT = THREE.ClampToEdgeWrapping;

  // 7. Rich sunlit Mediterranean olive-meadow & limestone soil terrain texture
  const [terrCanvas, tCtx] = makeCanvas(512, 512);
  tCtx.fillStyle = '#4c5e36';
  tCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 2 + Math.random() * 7;
    const palette = ['#566a3d', '#3e4f2c', '#636e42', '#7c6f4f', '#354424'];
    tCtx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
    tCtx.globalAlpha = 0.34;
    tCtx.beginPath();
    tCtx.arc(x, y, r, 0, Math.PI * 2);
    tCtx.fill();
  }
  tCtx.globalAlpha = 1;
  const terrainAlbedo = register(new THREE.CanvasTexture(terrCanvas), true, 28, 28);

  // 8. Soft radial contact shadow disc
  const [shCanvas, shCtx] = makeCanvas(128, 128);
  const shGrad = shCtx.createRadialGradient(64, 64, 10, 64, 64, 62);
  shGrad.addColorStop(0, 'rgba(4, 8, 16, 0.88)');
  shGrad.addColorStop(0.55, 'rgba(4, 8, 16, 0.5)');
  shGrad.addColorStop(1, 'rgba(4, 8, 16, 0)');
  shCtx.fillStyle = shGrad;
  shCtx.fillRect(0, 0, 128, 128);
  const contactShadow = register(new THREE.CanvasTexture(shCanvas), true, 1, 1);
  contactShadow.wrapS = THREE.ClampToEdgeWrapping;
  contactShadow.wrapT = THREE.ClampToEdgeWrapping;

  return {
    roadAlbedo,
    roadBump,
    startFinishLine,
    gantryBanner,
    boostPad,
    chevronSign,
    terrainAlbedo,
    contactShadow,
    dispose: () => {
      for (const tex of created) {
        tex.dispose();
      }
    },
  };
}
