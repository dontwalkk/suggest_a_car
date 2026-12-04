import * as THREE from 'three';

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

function finalizeTexture(canvas, repeatX = 1, repeatY = 1, isColor = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createAsphaltTextures() {
  const size = 512;
  const { canvas: colC, ctx: col } = makeCanvas(size, size);
  const { canvas: roughC, ctx: rough } = makeCanvas(size, size);

  col.fillStyle = '#1b2029';
  col.fillRect(0, 0, size, size);
  rough.fillStyle = '#c8c8c8';
  rough.fillRect(0, 0, size, size);

  // Subtle aggregate grain
  for (let i = 0; i < 14000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const s = Math.random() < 0.85 ? 1 : 2;
    const v = 22 + Math.floor(Math.random() * 28);
    col.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
    col.fillRect(x, y, s, s);

    const rv = 155 + Math.floor(Math.random() * 85);
    rough.fillStyle = `rgb(${rv},${rv},${rv})`;
    rough.fillRect(x, y, s, s);
  }

  // Subtle tire wear tracks along lanes
  for (const tx of [size * 0.28, size * 0.72]) {
    const grad = col.createLinearGradient(tx - 48, 0, tx + 48, 0);
    grad.addColorStop(0, 'rgba(10,12,18,0)');
    grad.addColorStop(0.5, 'rgba(10,12,18,0.28)');
    grad.addColorStop(1, 'rgba(10,12,18,0)');
    col.fillStyle = grad;
    col.fillRect(tx - 48, 0, 96, size);
  }

  return {
    map: finalizeTexture(colC, 1, 1, true),
    roughnessMap: finalizeTexture(roughC, 1, 1, false)
  };
}

export function createSidewalkTexture() {
  const size = 256;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = '#333b48';
  ctx.fillRect(0, 0, size, size);

  // Concrete noise
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 45 + Math.floor(Math.random() * 25);
    ctx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Paver grid lines
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.lineWidth = 3;
  const step = 64;
  for (let p = 0; p <= size; p += step) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  return finalizeTexture(canvas, 12, 12, true);
}

export function createBuildingFacadeTextures(style = 'cyan') {
  const w = 256;
  const h = 512;
  const { canvas: colC, ctx: col } = makeCanvas(w, h);
  const { canvas: emC, ctx: em } = makeCanvas(w, h);

  const baseColors = {
    cyan: '#0f172a',
    warm: '#1e2430',
    violet: '#17152b'
  };
  const litPalettes = {
    cyan: ['#38bdf8', '#7dd3fc', '#bae6fd', '#e0f2fe'],
    warm: ['#fde68a', '#fcd34d', '#fbbf24', '#fef3c7'],
    violet: ['#c084fc', '#e879f9', '#67e8f9', '#f0abfc']
  };

  col.fillStyle = baseColors[style] || '#0f172a';
  col.fillRect(0, 0, w, h);
  em.fillStyle = '#000000';
  em.fillRect(0, 0, w, h);

  const cols = 8;
  const rows = 20;
  const padX = 5;
  const padY = 5;
  const cellW = w / cols;
  const cellH = h / rows;
  const palette = litPalettes[style] || litPalettes.cyan;

  // Deterministic pseudo-random per style
  let seed = style === 'cyan' ? 101 : style === 'warm' ? 202 : 303;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let r = 0; r < rows; r++) {
    // Structural floor spandrel band
    col.fillStyle = '#090d16';
    col.fillRect(0, r * cellH, w, 3);

    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + padX;
      const wy = r * cellH + padY;
      const ww = cellW - padX * 2;
      const wh = cellH - padY * 2;

      const isLit = rand() > 0.42;
      if (isLit) {
        const tint = palette[Math.floor(rand() * palette.length)];
        col.fillStyle = tint;
        col.fillRect(wx, wy, ww, wh);
        em.fillStyle = tint;
        em.fillRect(wx, wy, ww, wh);
      } else {
        col.fillStyle = '#1e293b';
        col.fillRect(wx, wy, ww, wh);
      }
    }
  }

  return {
    map: finalizeTexture(colC, 1, 1, true),
    emissiveMap: finalizeTexture(emC, 1, 1, true)
  };
}

export function createContactShadowTexture() {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
