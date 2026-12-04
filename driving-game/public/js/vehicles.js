import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { VEHICLE_MAP, defaultCustomization } from '/shared/catalog.js';
import { createContactShadowTexture } from './textures.js';

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('/vendor/three/examples/jsm/libs/draco/gltf/');

const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);
const glbCache = new Map();
let contactShadowTex = null;

function makePaintMaterial(primaryColor, finish) {
  const finishProps = {
    gloss: { roughness: 0.14, metalness: 0.42, clearcoat: 1.0, clearcoatRoughness: 0.06, emissiveIntensity: 0 },
    metallic: { roughness: 0.22, metalness: 0.82, clearcoat: 1.0, clearcoatRoughness: 0.08, emissiveIntensity: 0.04 },
    matte: { roughness: 0.86, metalness: 0.10, clearcoat: 0.0, clearcoatRoughness: 0.5, emissiveIntensity: 0 },
    neon: { roughness: 0.18, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.06, emissiveIntensity: 0.28 }
  }[finish] || { roughness: 0.20, metalness: 0.72, clearcoat: 1.0, clearcoatRoughness: 0.08, emissiveIntensity: 0 };

  return new THREE.MeshPhysicalMaterial({
    color: primaryColor,
    emissive: finishProps.emissiveIntensity > 0 ? primaryColor : 0x000000,
    emissiveIntensity: finishProps.emissiveIntensity,
    roughness: finishProps.roughness,
    metalness: finishProps.metalness,
    clearcoat: finishProps.clearcoat,
    clearcoatRoughness: finishProps.clearcoatRoughness,
    envMapIntensity: 1.35
  });
}

function loadGlbVehicle(root, carId, custom, spec, proceduralBody, proceduralWheels) {
  const modelUrl = `/models/cars/${carId}.glb`;

  function applyGltf(gltf) {
    if (!root) return;

    // Clone scene cleanly as-is
    const model = gltf.scene.clone(true);
    model.name = `glb_${carId}`;

    // Automatically check overall bounding box; only rotate if the root scene itself is wider than long (X-forward unrotated export)
    const bbox = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    bbox.getSize(size);
    const needsRootYaw = size.x > size.z * 1.15;
    if (needsRootYaw) {
      model.rotation.y = -Math.PI / 2;
    }

    const primaryColor = custom.color || spec.defaultColor;
    const isCustomColor = Boolean(
      custom.color &&
      spec.defaultColor &&
      custom.color.toLowerCase() !== spec.defaultColor.toLowerCase()
    );
    const paintMat = makePaintMaterial(primaryColor, custom.finish);
    const tailLights = [];
    const isProceduralBlender = Boolean(model.getObjectByName('Vehicle_Root'));

    model.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;

      const nameLower = (child.name || '').toLowerCase();
      const matName = (child.material?.name || '').toLowerCase();

      if (isProceduralBlender) {
        // Apply procedural car material overrides for generated Blender models
        if (
          nameLower.includes('body') ||
          nameLower.includes('hood') ||
          nameLower.includes('roof') ||
          nameLower.includes('spoiler') ||
          matName.includes('body_paint') ||
          matName.includes('paint')
        ) {
          child.material = paintMat;
        } else if (nameLower.includes('rim') || matName.includes('rim')) {
          if (custom.rimColor) {
            child.material = new THREE.MeshStandardMaterial({
              color: custom.rimColor,
              roughness: 0.2,
              metalness: 0.9,
              envMapIntensity: 1.3
            });
          }
        } else if (nameLower.includes('glass') || matName.includes('glass')) {
          child.material = new THREE.MeshPhysicalMaterial({
            color: 0x0b1322,
            roughness: 0.06,
            metalness: 0.88,
            clearcoat: 1.0,
            clearcoatRoughness: 0.05,
            transparent: true,
            opacity: 0.84,
            envMapIntensity: 1.6
          });
        } else if (nameLower.includes('headlight') || matName.includes('headlight')) {
          child.material = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: 0xe0f2fe,
            emissiveIntensity: 2.2
          });
        } else if (nameLower.includes('taillight') || matName.includes('taillight')) {
          const tlMat = new THREE.MeshStandardMaterial({
            color: 0xff2a4a,
            emissive: 0xef4444,
            emissiveIntensity: 1.8
          });
          child.material = tlMat;
          tailLights.push(child);
        }
      } else {
        // Complete uploaded GLB (e.g. Audi RS Q8): keep original materials & details intact!
        if (matName.includes('ascariblue') || matName === 'body_paint') {
          if (isCustomColor || (custom.finish && custom.finish !== 'metallic')) {
            child.material = paintMat;
          } else if (child.material) {
            child.material = child.material.clone();
            child.material.envMapIntensity = 1.4;
          }
        } else if (matName === 'tail_led' || nameLower === 'tail_leds') {
          if (child.material) {
            child.material = child.material.clone();
            tailLights.push(child);
          }
        } else if (child.material && 'envMapIntensity' in child.material) {
          child.material.envMapIntensity = 1.25;
        }
      }
    });

    // Wrap the 4 wheels IN-PLACE so they stay at exact GLB arch coordinates & orientations
    const hasNamedFrontLeft = Boolean(model.getObjectByName('Wheel_Front_L'));
    const wheelConfigs = hasNamedFrontLeft
      ? [
          { name: 'Wheel_Front_R', isFront: true },
          { name: 'Wheel_Front_L', isFront: true },
          { name: 'Wheel_Rear_R', isFront: false },
          { name: 'Wheel_Rear_L', isFront: false }
        ]
      : [
          { name: 'Wheel_FL', isFront: true },
          { name: 'Wheel_FR', isFront: true },
          { name: 'Wheel_RL', isFront: false },
          { name: 'Wheel_RR', isFront: false }
        ];

    const glbWheels = [];
    let foundWheelsCount = 0;

    for (const cfg of wheelConfigs) {
      const wheelObj = model.getObjectByName(cfg.name);
      if (wheelObj && wheelObj.parent) {
        foundWheelsCount++;
        const parent = wheelObj.parent;

        // Check if parent (e.g. Audi_RSQ8) is rotated -90° Y (meaning local +X is car forward -> axle is Z)
        const parentRotY = Math.abs(parent.rotation?.y || 0);
        const axleIsLocalZ = parentRotY > 0.7 && parentRotY < 2.4;

        const steerPivot = new THREE.Group();
        steerPivot.name = `pivot_${cfg.name}`;
        steerPivot.position.copy(wheelObj.position);
        steerPivot.userData.baseY = steerPivot.position.y;

        const spinGroup = new THREE.Group();
        steerPivot.add(spinGroup);
        parent.add(steerPivot);

        // Preserve wheelObj's exact local rotation & scale (e.g. 180° flip on right wheels) while zeroing offset
        wheelObj.position.set(0, 0, 0);
        spinGroup.add(wheelObj);

        glbWheels.push({
          steerPivot,
          spinGroup,
          isFront: cfg.isFront,
          spinAxis: axleIsLocalZ ? 'z' : 'x',
          spinSign: axleIsLocalZ ? -1 : 1
        });
      }
    }

    // Hide procedural placeholder body
    proceduralBody.visible = false;

    // If all 4 wheels exist in GLB, switch wheel controls and hide procedural wheels
    if (foundWheelsCount === 4) {
      for (const pw of proceduralWheels) {
        if (pw.steerPivot) pw.steerPivot.visible = false;
      }
      root.userData.wheels = glbWheels;
    }

    if (tailLights.length > 0) {
      root.userData.tailLights = tailLights;
    }

    root.add(model);
    root.userData.isGlbLoaded = true;
    root.userData.glbModel = model;
  }

  if (glbCache.has(modelUrl)) {
    applyGltf(glbCache.get(modelUrl));
  } else {
    gltfLoader.load(
      modelUrl,
      (gltf) => {
        glbCache.set(modelUrl, gltf);
        applyGltf(gltf);
      },
      undefined,
      () => {
        // Procedural model remains active seamlessly
      }
    );
  }
}

export function buildVehicleMesh(carId, customization = null, isLocal = false) {
  const spec = VEHICLE_MAP[carId] || VEHICLE_MAP['audi-rsq8'] || VEHICLE_MAP['apex-hatch'];
  const custom = customization || defaultCustomization(spec.id);
  const { length, width, height, wheelbase } = spec.dimensions;

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Soft grounded contact shadow directly beneath the chassis
  if (!contactShadowTex) contactShadowTex = createContactShadowTexture();
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(width * 1.45, length * 1.28),
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.055;
  root.add(shadowPlane);

  const primaryColor = custom.color || spec.defaultColor;
  const paintMat = makePaintMaterial(primaryColor, custom.finish);

  const trimMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.65, metalness: 0.25 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.08, metalness: 0.96, envMapIntensity: 1.5 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1322,
    roughness: 0.06,
    metalness: 0.90,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    transparent: true,
    opacity: 0.85,
    envMapIntensity: 1.6
  });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xf0fdf4 });
  const ledCyanMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

  const id = (spec.id || '').toLowerCase();
  const brand = (spec.brand || '').toLowerCase();
  const cat = spec.category || 'Sedan';

  const isSUV = cat === 'SUV';
  const isTruck = cat === 'Truck';
  const isMinivan = cat === 'Minivan';
  const isSports = cat === 'Sports' || cat === 'Sports Car';

  // Specific vehicle identification
  const isJeep = brand.includes('jeep') || id.includes('wrangler');
  const isBronco = id.includes('bronco');
  const isPorsche = brand.includes('porsche');
  const is911 = id.includes('911');
  const isCorvette = id.includes('corvette');
  const isMustang = id.includes('mustang');
  const isTesla = brand.includes('tesla');
  const isRivian = brand.includes('rivian');
  const isBMW = brand.includes('bmw');
  const isVWBus = id.includes('buzz');
  const isMiata = id.includes('miata');
  const isSupra = id.includes('supra');
  const isTacoma = id.includes('tacoma');
  const isF150 = id.includes('f-150') || id.includes('silverado') || id.includes('ram-1500') || id.includes('sierra');

  const groundClearance = isTruck ? 0.54 : isJeep || isBronco ? 0.52 : isSUV ? 0.46 : isMinivan ? 0.36 : isSports ? 0.26 : 0.32;
  const chassisH = height * (isSports ? 0.42 : 0.48);

  // 1. Lower Chassis & Hood Slope
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(width, chassisH, length), paintMat);
  chassis.position.y = groundClearance + chassisH / 2;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Sloping hood wedge toward the nose for sleek sports & sedans
  if (isSports || !isTruck) {
    const hoodL = length * (isSports ? 0.34 : 0.28);
    const hoodW = width * 0.94;
    const hoodH = chassisH * 0.22;
    const hoodWedge = new THREE.Mesh(new THREE.BoxGeometry(hoodW, hoodH, hoodL), paintMat);
    hoodWedge.position.set(0, groundClearance + chassisH + hoodH * 0.4, length / 2 - hoodL * 0.45);
    hoodWedge.rotation.x = isSports ? -0.06 : -0.04;
    bodyGroup.add(hoodWedge);
  }

  // 2. Cabin greenhouse (glass core)
  const cabinW = width * (isMinivan || isVWBus ? 0.88 : isSports ? 0.78 : isJeep ? 0.82 : 0.84);
  const cabinH = height * (isSports ? 0.38 : isMinivan || isVWBus ? 0.52 : isJeep ? 0.48 : 0.44);
  const cabinL = isTruck
    ? length * 0.36
    : isVWBus
    ? length * 0.75
    : isMinivan
    ? length * 0.70
    : isSUV
    ? length * 0.64
    : isSports
    ? length * 0.40
    : length * 0.52;
  const cabinZ = isTruck
    ? length * 0.12
    : isVWBus
    ? -length * 0.02
    : isMinivan
    ? -length * 0.03
    : isSUV
    ? -length * 0.05
    : isSports
    ? -length * 0.06
    : -length * 0.05;

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(cabinW, cabinH, cabinL), glassMat);
  cabin.position.set(0, groundClearance + chassisH + cabinH * 0.45, cabinZ);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  // 3. Roof Cap (with two-tone or glass roof options)
  const isPanoramicGlass = isTesla || id.includes('taycan') || id.includes('mach-e');
  const isTwoToneWhite = isVWBus;
  const isTwoToneBlack = isMiata || isJeep || id.includes('camry') || id.includes('supra');

  const roofMat = isPanoramicGlass
    ? glassMat
    : isTwoToneWhite
    ? new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.2, metalness: 0.3 })
    : isTwoToneBlack
    ? trimMat
    : paintMat;

  const roofW = cabinW * 0.94;
  const roofL = cabinL * (isSports ? 0.82 : 0.88);
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(roofW, 0.08, roofL), roofMat);
  roofCap.position.set(0, groundClearance + chassisH + cabinH * 0.92, cabinZ);
  bodyGroup.add(roofCap);

  // Supra Double-bubble roof
  if (isSupra) {
    for (const sx of [-roofW * 0.24, roofW * 0.24]) {
      const bubble = new THREE.Mesh(new THREE.BoxGeometry(roofW * 0.38, 0.07, roofL * 0.85), paintMat);
      bubble.position.set(sx, groundClearance + chassisH + cabinH * 0.95, cabinZ);
      bodyGroup.add(bubble);
    }
  }

  // 4. Model-Specific Architectural Sculpting
  const frontZ = length / 2;
  const rearZ = -length / 2;

  // JEEP WRANGLER: 7-slot vertical grille + round lights + rear mounted spare tire + boxy bumpers
  if (isJeep) {
    const grillePad = new THREE.Mesh(new THREE.BoxGeometry(width * 0.72, chassisH * 0.65, 0.08), trimMat);
    grillePad.position.set(0, groundClearance + chassisH * 0.55, frontZ + 0.03);
    bodyGroup.add(grillePad);

    for (let i = -3; i <= 3; i++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.04, chassisH * 0.44, 0.09), chromeMat);
      slot.position.set(i * (width * 0.08), groundClearance + chassisH * 0.55, frontZ + 0.04);
      bodyGroup.add(slot);
    }

    // Heavy front steel bumper
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(width * 1.05, 0.18, 0.26), trimMat);
    bumper.position.set(0, groundClearance + 0.08, frontZ + 0.14);
    bodyGroup.add(bumper);

    // Rear exterior mounted spare tire
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.24, 16), trimMat);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, groundClearance + chassisH * 0.75, rearZ - 0.16);
    bodyGroup.add(spare);
  }

  // FORD BRONCO: Horizontal front grille + round LED halos + roof rack + rear spare
  else if (isBronco) {
    const grille = new THREE.Mesh(new THREE.BoxGeometry(width * 0.88, chassisH * 0.65, 0.08), trimMat);
    grille.position.set(0, groundClearance + chassisH * 0.55, frontZ + 0.03);
    bodyGroup.add(grille);

    const bar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.52, 0.06, 0.09), chromeMat);
    bar.position.set(0, groundClearance + chassisH * 0.55, frontZ + 0.04);
    bodyGroup.add(bar);

    // Rear spare
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.26, 16), trimMat);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, groundClearance + chassisH * 0.8, rearZ - 0.16);
    bodyGroup.add(spare);
  }

  // PORSCHE (911 / Taycan): Raised curved front fender pods + sleek rear lightbar
  else if (isPorsche) {
    for (const sx of [-width * 0.36, width * 0.36]) {
      const fenderPod = new THREE.Mesh(new THREE.BoxGeometry(width * 0.22, chassisH * 0.35, length * 0.32), paintMat);
      fenderPod.position.set(sx, groundClearance + chassisH * 0.88, frontZ - length * 0.16);
      fenderPod.rotation.x = -0.06;
      bodyGroup.add(fenderPod);
    }
    // Wide rear hips
    for (const sx of [-width * 0.48, width * 0.48]) {
      const haunch = new THREE.Mesh(new THREE.BoxGeometry(0.14, chassisH * 0.48, length * 0.38), paintMat);
      haunch.position.set(sx, groundClearance + chassisH * 0.45, -wheelbase * 0.5);
      bodyGroup.add(haunch);
    }
    // Continuous rear horizontal LED light strip
    const porscheBar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.82, 0.06, 0.08), tailMat);
    porscheBar.position.set(0, groundClearance + chassisH * 0.72, rearZ - 0.02);
    bodyGroup.add(porscheBar);
  }

  // CORVETTE: Sharp wedge nose + side boomerang air intakes + rear quad pipes
  else if (isCorvette) {
    const nosePoint = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.75, 4), paintMat);
    nosePoint.rotation.x = Math.PI / 2;
    nosePoint.position.set(0, groundClearance + chassisH * 0.4, frontZ + 0.32);
    bodyGroup.add(nosePoint);

    // Side boomerang scoops
    for (const sx of [-width * 0.52, width * 0.52]) {
      const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.55), trimMat);
      scoop.position.set(sx, groundClearance + chassisH * 0.5, -length * 0.05);
      bodyGroup.add(scoop);
    }
  }

  // FORD MUSTANG GT: Muscle hood bulge + trapezoid grille + 3-slot vertical taillights
  else if (isMustang) {
    const hoodBulge = new THREE.Mesh(new THREE.BoxGeometry(width * 0.45, 0.12, length * 0.35), paintMat);
    hoodBulge.position.set(0, groundClearance + chassisH + 0.08, length * 0.22);
    bodyGroup.add(hoodBulge);

    const grille = new THREE.Mesh(new THREE.BoxGeometry(width * 0.55, chassisH * 0.52, 0.08), trimMat);
    grille.position.set(0, groundClearance + chassisH * 0.52, frontZ + 0.03);
    bodyGroup.add(grille);

    // 3 vertical LED slats each side
    for (const side of [-1, 1]) {
      for (let s = 0; s < 3; s++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.08), tailMat);
        slat.position.set(side * (width * 0.32 + s * 0.07), groundClearance + chassisH * 0.65, rearZ - 0.02);
        bodyGroup.add(slat);
      }
    }
  }

  // RIVIAN (R1T & R1S): Stadium vertical oval lights + full-width LED crossbar
  else if (isRivian) {
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.88, 0.09, 0.08), headMat);
    crossbar.position.set(0, groundClearance + chassisH * 0.68, frontZ + 0.03);
    bodyGroup.add(crossbar);

    for (const sx of [-width * 0.28, width * 0.28]) {
      const stadium = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.09), headMat);
      stadium.position.set(sx, groundClearance + chassisH * 0.68, frontZ + 0.04);
      bodyGroup.add(stadium);
    }

    // Full rear lightbar
    const rearBar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.92, 0.08, 0.08), tailMat);
    rearBar.position.set(0, groundClearance + chassisH * 0.70, rearZ - 0.02);
    bodyGroup.add(rearBar);
  }

  // TESLA: Smooth aero front fascia + full panoramic glass roof
  else if (isTesla) {
    const smoothNose = new THREE.Mesh(new THREE.BoxGeometry(width * 0.92, chassisH * 0.72, 0.14), paintMat);
    smoothNose.position.set(0, groundClearance + chassisH * 0.45, frontZ + 0.05);
    bodyGroup.add(smoothNose);
  }

  // BMW: Signature twin kidney grille
  else if (isBMW) {
    for (const sx of [-0.18, 0.18]) {
      const kidney = new THREE.Mesh(new THREE.BoxGeometry(0.24, chassisH * 0.52, 0.08), chromeMat);
      kidney.position.set(sx, groundClearance + chassisH * 0.54, frontZ + 0.03);
      bodyGroup.add(kidney);

      const kidneyCore = new THREE.Mesh(new THREE.BoxGeometry(0.20, chassisH * 0.46, 0.09), trimMat);
      kidneyCore.position.set(sx, groundClearance + chassisH * 0.54, frontZ + 0.035);
      bodyGroup.add(kidneyCore);
    }
  }

  // VOLKSWAGEN ID. BUZZ: Two-tone paint wrap + large front silver logo
  else if (isVWBus) {
    const twoToneUpper = new THREE.Mesh(new THREE.BoxGeometry(width * 1.01, chassisH * 0.45, length * 1.01), roofMat);
    twoToneUpper.position.set(0, groundClearance + chassisH * 0.8, 0);
    bodyGroup.add(twoToneUpper);

    const vwLogo = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.06, 20), chromeMat);
    vwLogo.rotation.x = Math.PI / 2;
    vwLogo.position.set(0, groundClearance + chassisH * 0.65, frontZ + 0.04);
    bodyGroup.add(vwLogo);
  }

  // TRUCKS: Heavy duty front grille + cargo bed + cab roof marker lights
  if (isTruck) {
    const bedWalls = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, 0.44, length * 0.44), paintMat);
    bedWalls.position.set(0, groundClearance + chassisH + 0.18, -length * 0.26);
    bodyGroup.add(bedWalls);

    // Bed liner interior
    const bedLiner = new THREE.Mesh(new THREE.BoxGeometry(width * 0.84, 0.05, length * 0.40), trimMat);
    bedLiner.position.set(0, groundClearance + chassisH + 0.02, -length * 0.26);
    bodyGroup.add(bedLiner);

    // Bold front truck grille
    const truckGrille = new THREE.Mesh(new THREE.BoxGeometry(width * 0.82, chassisH * 0.68, 0.12), chromeMat);
    truckGrille.position.set(0, groundClearance + chassisH * 0.56, frontZ + 0.04);
    bodyGroup.add(truckGrille);

    // Roof cab clearance lights
    for (const lx of [-0.4, -0.2, 0, 0.2, 0.4]) {
      const cabLight = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.06), amberMat);
      cabLight.position.set(lx, groundClearance + chassisH + cabinH * 0.95 + 0.02, cabinZ + cabinL * 0.35);
      bodyGroup.add(cabLight);
    }
  }

  // SUVs & MINIVANS: Roof luggage rails
  if (isSUV || isMinivan) {
    for (const sx of [-cabinW * 0.45, cabinW * 0.45]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.08, cabinL * 0.82), trimMat);
      rail.position.set(sx, groundClearance + chassisH + cabinH * 0.95 + 0.05, cabinZ);
      bodyGroup.add(rail);
    }
  }

  // 5. Headlights & Taillights
  const tailLights = [];
  const hlWidth = isPorsche || isJeep || isBronco ? 0.24 : isTesla ? 0.34 : 0.38;
  const hlHeight = isJeep || isBronco ? 0.24 : 0.12;

  for (const sx of [-width * 0.35, width * 0.35]) {
    let hl;
    if (isJeep || isBronco) {
      hl = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 16), headMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(sx, groundClearance + chassisH * 0.58, frontZ + 0.03);
    } else {
      hl = new THREE.Mesh(new THREE.BoxGeometry(hlWidth, hlHeight, 0.08), headMat);
      hl.position.set(sx, groundClearance + chassisH * 0.62, frontZ + 0.02);
    }
    bodyGroup.add(hl);

    if (!isMustang && !isPorsche && !isRivian) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.08), tailMat.clone());
      tl.position.set(sx, groundClearance + chassisH * 0.62, rearZ - 0.02);
      bodyGroup.add(tl);
      tailLights.push(tl);
    }
  }

  // Local car headlights beam
  let headSpot = null;
  if (isLocal) {
    headSpot = new THREE.SpotLight(0xe0f2fe, 0, 65, Math.PI / 5, 0.45, 1.4);
    headSpot.position.set(0, groundClearance + chassisH * 0.65, frontZ);
    headSpot.target.position.set(0, 0, frontZ + 25);
    bodyGroup.add(headSpot);
    bodyGroup.add(headSpot.target);
  }

  // Exhaust tips (for gas & hybrid models)
  if (!spec.isElectric) {
    const isQuad = isCorvette || (isBMW && isSports) || id.includes('rs5');
    const tipCount = isQuad ? 4 : isSports ? 2 : 1;
    const offsets = isQuad
      ? (isCorvette ? [-0.22, -0.08, 0.08, 0.22] : [-width * 0.36, -width * 0.28, width * 0.28, width * 0.36])
      : tipCount === 2
      ? [-width * 0.32, width * 0.32]
      : [-width * 0.30];

    for (const ex of offsets) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.18, 12), chromeMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(ex, groundClearance + 0.08, rearZ - 0.06);
      bodyGroup.add(pipe);
    }
  }

  // Body Kits
  if (custom.bodyKit === 'street-splitter' || custom.bodyKit === 'track-aero') {
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(width * 1.06, 0.08, 0.42), trimMat);
    splitter.position.set(0, groundClearance - 0.04, frontZ + 0.08);
    bodyGroup.add(splitter);
  }
  if (custom.bodyKit === 'widebody' || custom.bodyKit === 'track-aero') {
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, length * 0.72), paintMat);
      skirt.position.set(side * (width / 2 + 0.06), groundClearance + 0.12, 0);
      bodyGroup.add(skirt);
    }
  }

  // Spoilers
  if (custom.spoiler && custom.spoiler !== 'none') {
    const rearY = groundClearance + chassisH + 0.05;
    if (custom.spoiler === 'lip' || custom.spoiler === 'ducktail') {
      const lip = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.88, custom.spoiler === 'ducktail' ? 0.22 : 0.1, 0.28),
        paintMat
      );
      lip.position.set(0, rearY + 0.08, rearZ + 0.22);
      bodyGroup.add(lip);
    } else {
      const wingH = custom.spoiler === 'gt-carbon' ? 0.38 : 0.24;
      for (const sx of [-width * 0.28, width * 0.28]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, wingH, 0.22), trimMat);
        strut.position.set(sx, rearY + wingH / 2, rearZ + 0.22);
        bodyGroup.add(strut);
      }
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(width * (custom.spoiler === 'gt-carbon' ? 1.08 : 0.94), 0.06, 0.36),
        custom.spoiler === 'gt-carbon' ? trimMat : paintMat
      );
      blade.position.set(0, rearY + wingH, rearZ + 0.17);
      bodyGroup.add(blade);
    }
  }

  // Underglow
  let underglowMesh = null;
  if (custom.underglowEnabled) {
    underglowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 1.15, length * 0.95),
      new THREE.MeshBasicMaterial({
        color: custom.underglow || '#00e5ff',
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide
      })
    );
    underglowMesh.rotation.x = -Math.PI / 2;
    underglowMesh.position.y = 0.12;
    root.add(underglowMesh);
  }

  // Nitro exhaust flames
  const nitroFlames = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.9 });
  for (const sx of [-width * 0.24, width * 0.24]) {
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.95, 8), flameMat);
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(sx, groundClearance + 0.08, rearZ - 0.45);
    flame.visible = false;
    bodyGroup.add(flame);
    nitroFlames.push(flame);
  }

  // Wheels (model-tailored radius and tire width)
  const isOffroader = isJeep || isBronco || isTruck;
  const wheelRadius = isOffroader ? 0.48 : isSUV ? 0.44 : isMinivan ? 0.37 : isSports ? 0.34 : 0.36;
  const tireWidth = isOffroader ? 0.32 : isSports ? 0.30 : 0.26;

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: isOffroader ? 0.95 : 0.82
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: custom.rimColor || (isOffroader ? '#334155' : '#cbd5e1'),
    roughness: 0.25,
    metalness: 0.85
  });

  const wheels = [];
  const zFront = wheelbase / 2;
  const zRear = -wheelbase / 2;
  const xOff = width / 2 + (custom.bodyKit === 'widebody' || custom.bodyKit === 'track-aero' ? 0.06 : 0.01);

  for (const [wx, wz, isFront] of [
    [-xOff, zFront, true],
    [xOff, zFront, true],
    [-xOff, zRear, false],
    [xOff, zRear, false]
  ]) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(wx, wheelRadius, wz);
    steerPivot.userData.baseY = wheelRadius;

    const spinGroup = new THREE.Group();
    const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, tireWidth, isOffroader ? 18 : 16);
    tireGeo.rotateZ(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    spinGroup.add(tire);

    const rimRadius = isOffroader ? wheelRadius * 0.55 : isSports ? wheelRadius * 0.70 : wheelRadius * 0.62;
    const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, tireWidth + 0.02, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    spinGroup.add(rim);

    // Visible spoke pattern
    const spokeCount = isOffroader ? 5 : isSports ? 7 : 5;
    for (let s = 0; s < spokeCount; s++) {
      const ang = (s / spokeCount) * Math.PI;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.04, rimRadius * 1.8, tireWidth + 0.03), rimMat);
      spoke.rotation.x = ang;
      spinGroup.add(spoke);
    }

    steerPivot.add(spinGroup);
    root.add(steerPivot);
    wheels.push({ steerPivot, spinGroup, isFront });
  }

  root.userData = {
    spec,
    bodyGroup,
    wheels,
    tailLights,
    headSpot,
    nitroFlames
  };

  loadGlbVehicle(root, spec.id, custom, spec, bodyGroup, wheels);

  return root;
}

export function buildDriverCharacterMesh(colorHex = '#00e5ff') {
  const group = new THREE.Group();
  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.78, 0.32),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.5 })
  );
  torso.position.y = 1.15;
  torso.castShadow = true;

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.5, roughness: 0.2 })
  );
  head.position.y = 1.76;

  const legs = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.76, 0.28),
    new THREE.MeshStandardMaterial({ color: 0x0f172a })
  );
  legs.position.y = 0.38;

  group.add(torso, head, legs);
  return group;
}

export function createNameplateSprite(username, level = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(7, 11, 20, 0.78)';
  ctx.beginPath();
  ctx.roundRect(12, 10, 232, 44, 14);
  ctx.fill();
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#00e5ff';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`LV${level}`, 24, 38);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(username.slice(0, 14), 76, 38);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.6, 0.9, 1);
  sprite.position.set(0, 2.75, 0);
  return sprite;
}

export class ParticlePool {
  constructor(scene, maxCount = 180) {
    this.scene = scene;
    this.particles = [];
    const geo = new THREE.SphereGeometry(0.35, 6, 6);

    for (let i = 0; i < maxCount; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.particles.push({ mesh, mat, life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0 });
    }
    this.cursor = 0;
  }

  emit(x, y, z, colorHex = 0xe2e8f0, scale = 1, vy = 1.2) {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.particles.length;
    p.mesh.position.set(x, y, z);
    p.mesh.scale.setScalar(scale);
    p.mesh.visible = true;
    p.mat.color.setHex(colorHex);
    p.mat.opacity = 0.6;
    p.life = 0;
    p.maxLife = 0.55 + Math.random() * 0.35;
    p.vx = (Math.random() - 0.5) * 2.2;
    p.vy = vy + Math.random() * 1.1;
    p.vz = (Math.random() - 0.5) * 2.2;
  }

  update(dt) {
    for (const p of this.particles) {
      if (!p.mesh.visible) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.mesh.visible = false;
        continue;
      }
      const t = p.life / p.maxLife;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.addScalar(dt * 1.8);
      p.mat.opacity = (1 - t) * 0.55;
    }
  }
}
