import fs from 'node:fs';
import path from 'node:path';
import cars from '../src/data/cars.js';

const colorMap = {
  'Toyota': '#94a3b8',
  'Honda': '#ef4444',
  'BMW': '#2563eb',
  'Mercedes-Benz': '#cbd5e1',
  'Jeep': '#3f6212',
  'Porsche': '#dc2626',
  'Ford': '#0284c7',
  'Tesla': '#f8fafc',
  'Mazda': '#be123c',
  'Chevrolet': '#e11d48',
  'Hyundai': '#0284c7',
  'Kia': '#e11d48',
  'Rivian': '#0ea5e9',
  'Nissan': '#38bdf8',
  'Audi': '#1e293b',
  'Lexus': '#f1f5f9',
  'Subaru': '#2563eb',
  'Volkswagen': '#f97316',
  'RAM': '#7f1d1d',
  'GMC': '#991b1b',
  'Chrysler': '#64748b'
};

const dimensionsMap = {
  'Sedan': { length: 4.85, width: 1.86, height: 1.44, wheelbase: 2.82 },
  'Sports': { length: 4.45, width: 1.94, height: 1.25, wheelbase: 2.62 },
  'SUV': { length: 4.70, width: 1.95, height: 1.72, wheelbase: 2.76 },
  'Truck': { length: 5.75, width: 2.06, height: 1.94, wheelbase: 3.55 },
  'Minivan': { length: 5.15, width: 2.00, height: 1.78, wheelbase: 3.08 }
};

const vehicleList = [];

// Starter car
vehicleList.push({
  id: 'apex-hatch',
  dbId: 0,
  name: 'Apex Swift',
  brand: 'Apex',
  category: 'Sedan',
  fuelType: 'Gas',
  price: 0,
  unlockLevel: 1,
  topSpeedMph: 124,
  accel: 28,
  handling: 3.2,
  driftGrip: 0.92,
  brake: 40,
  mass: 1240,
  dimensions: { length: 4.2, width: 1.85, height: 1.38, wheelbase: 2.58 },
  defaultColor: '#00e5ff',
  enginePitch: 1.05,
  isElectric: false,
  isHybrid: false,
  image: 'https://cdn.motor1.com/images/mgl/W81lVE/s3/2025-honda-civic-sedan-front-quarter.jpg',
  description: 'Nimble everyday hatch. Agile response and great baseline handling.',
  hp: 190,
  accelTime: '7.2s 0-60',
  mpg: '36 combined',
  seats: 5
});

for (const c of cars) {
  const slug = c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const accelSec = parseFloat(c.specs.accel) || 7.0;
  const accelForce = Math.round((25 + Math.max(0, 8.5 - accelSec) * 4.4) * 10) / 10;
  const hp = c.specs.hp || 220;
  const isElectric = c.fuelType === 'Electric';
  const isHybrid = c.fuelType === 'Hybrid';

  let topSpeed = 115;
  if (c.type === 'Sports') {
    topSpeed = Math.round(145 + Math.min(60, (hp / 490) * 55));
  } else if (c.type === 'Sedan') {
    topSpeed = Math.round(125 + Math.min(50, (hp / 400) * 45));
  } else if (c.type === 'SUV') {
    topSpeed = Math.round(118 + Math.min(45, (hp / 450) * 40));
  } else if (c.type === 'Truck') {
    topSpeed = Math.round(112 + Math.min(30, (hp / 450) * 25));
  } else { // Minivan
    topSpeed = Math.round(114 + Math.min(25, (hp / 300) * 22));
  }

  let handling = 3.1;
  let driftGrip = 0.91;
  let mass = 1500;
  let brake = 42;

  if (c.type === 'Sports') {
    handling = 3.55;
    driftGrip = 0.86;
    mass = isElectric ? 2200 : 1380;
    brake = 52;
  } else if (c.type === 'Sedan') {
    handling = 3.25;
    driftGrip = 0.91;
    mass = isElectric ? 1950 : 1520;
    brake = 44;
  } else if (c.type === 'SUV') {
    handling = 2.8;
    driftGrip = 0.93;
    mass = isElectric ? 2550 : 2050;
    brake = 42;
  } else if (c.type === 'Truck') {
    handling = 2.4;
    driftGrip = 0.94;
    mass = isElectric ? 3100 : 2400;
    brake = 38;
  } else { // Minivan
    handling = 2.65;
    driftGrip = 0.94;
    mass = isHybrid ? 2250 : 2050;
    brake = 40;
  }

  let unlockLevel = 1;
  if (c.price >= 90000) unlockLevel = 5;
  else if (c.price >= 65000) unlockLevel = 4;
  else if (c.price >= 45000) unlockLevel = 3;
  else if (c.price >= 30000) unlockLevel = 2;

  let enginePitch = 1.0;
  if (isElectric) enginePitch = 1.6;
  else if (hp >= 400) enginePitch = 0.75;
  else if (c.type === 'Sports') enginePitch = 1.25;
  else if (c.type === 'Truck') enginePitch = 0.7;

  const dims = { ...(dimensionsMap[c.type] || dimensionsMap['Sedan']) };

  vehicleList.push({
    id: slug,
    dbId: c.id,
    name: c.name,
    brand: c.brand,
    category: c.type,
    fuelType: c.fuelType,
    price: c.price,
    unlockLevel,
    topSpeedMph: topSpeed,
    accel: accelForce,
    handling,
    driftGrip,
    brake,
    mass,
    dimensions: dims,
    defaultColor: colorMap[c.brand] || '#00e5ff',
    enginePitch,
    isElectric,
    isHybrid,
    image: c.image,
    description: c.description,
    hp: c.specs.hp,
    accelTime: c.specs.accel,
    mpg: c.specs.mpg,
    seats: c.seats
  });
}

const catalogContent = `export const MAX_PLAYERS_PER_SERVER = 25;

export const VEHICLE_CLASSES = {
  ALL: 'All',
  SPORTS: 'Sports',
  SEDAN: 'Sedan',
  SUV: 'SUV',
  TRUCK: 'Truck',
  MINIVAN: 'Minivan'
};

export const VEHICLES = ${JSON.stringify(vehicleList, null, 2)};

export const VEHICLE_MAP = Object.fromEntries(VEHICLES.map((v) => [v.id, v]));
for (const v of VEHICLES) {
  if (v.dbId) {
    VEHICLE_MAP[String(v.dbId)] = v;
  }
}

export const PAINT_SWATCHES = [
  { id: 'cyan', name: 'Horizon Cyan', hex: '#00e5ff' },
  { id: 'crimson', name: 'Apex Crimson', hex: '#ff2a5f' },
  { id: 'amber', name: 'Solar Amber', hex: '#ff8c00' },
  { id: 'violet', name: 'Neon Violet', hex: '#a855f7' },
  { id: 'emerald', name: 'Mint Emerald', hex: '#10b981' },
  { id: 'pearl', name: 'Glacier Pearl', hex: '#f1f5f9' },
  { id: 'obsidian', name: 'Stealth Black', hex: '#18181b' },
  { id: 'cobalt', name: 'Electric Blue', hex: '#2563eb' },
  { id: 'gold', name: 'Championship Gold', hex: '#facc15' },
  { id: 'magenta', name: 'Cyber Pink', hex: '#ec4899' },
  { id: 'guards-red', name: 'Guards Red', hex: '#dc2626' },
  { id: 'silver', name: 'Titanium Silver', hex: '#94a3b8' }
];

export const CUSTOMIZATION_PARTS = {
  finishes: [
    { id: 'gloss', name: 'Gloss', price: 0 },
    { id: 'metallic', name: 'Metallic', price: 1200 },
    { id: 'matte', name: 'Matte Stealth', price: 1800 },
    { id: 'neon', name: 'Neon Pearl', price: 3200 }
  ],
  rims: [
    { id: 'stock', name: 'Stock Alloy', price: 0 },
    { id: 'sport-5', name: '5-Spoke Sport', price: 1500 },
    { id: 'mesh-gt', name: 'GT Mesh', price: 2400 },
    { id: 'deep-dish', name: 'Deep Dish Drift', price: 3000 },
    { id: 'aero-blade', name: 'Carbon Aero Blade', price: 4500 }
  ],
  spoilers: [
    { id: 'none', name: 'No Spoiler', price: 0 },
    { id: 'lip', name: 'Street Lip', price: 900 },
    { id: 'ducktail', name: 'Drift Ducktail', price: 1800 },
    { id: 'street-wing', name: 'Street Wing', price: 2800 },
    { id: 'gt-carbon', name: 'GT Carbon Wing', price: 4800 }
  ],
  bodyKits: [
    { id: 'stock', name: 'Factory Body', price: 0 },
    { id: 'street-splitter', name: 'Street Splitter', price: 2200 },
    { id: 'widebody', name: 'Widebody Fenders', price: 5000 },
    { id: 'track-aero', name: 'Track Aero Kit', price: 7500 }
  ],
  upgrades: {
    engine: { name: 'Engine Tune', maxLevel: 3, basePrice: 2500, bonusPerLevel: 0.09 },
    turbo: { name: 'Twin Turbo', maxLevel: 3, basePrice: 3000, bonusPerLevel: 0.11 },
    tires: { name: 'Racing Tires', maxLevel: 3, basePrice: 2000, bonusPerLevel: 0.08 },
    nitro: { name: 'Nitro Capacity', maxLevel: 3, basePrice: 2200, bonusPerLevel: 0.25 },
    armor: { name: 'Chassis Armor', maxLevel: 3, basePrice: 1800, bonusPerLevel: 0.25 }
  }
};

export function defaultCustomization(carId = 'apex-hatch') {
  const car = VEHICLE_MAP[carId] || VEHICLES[0];
  return {
    color: car.defaultColor,
    rimColor: '#cbd5e1',
    underglow: '#00e5ff',
    underglowEnabled: false,
    finish: 'metallic',
    rims: 'stock',
    spoiler: 'none',
    bodyKit: 'stock',
    upgrades: {
      engine: 0,
      turbo: 0,
      tires: 0,
      nitro: 0,
      armor: 0
    }
  };
}

export function xpRequiredForLevel(level) {
  return Math.floor(500 * Math.pow(Math.max(1, level), 1.35));
}

export function applyXpProgress(currentXp, currentLevel, gainedXp) {
  let xp = Math.max(0, Math.floor(currentXp + gainedXp));
  let level = Math.max(1, Math.floor(currentLevel));
  while (xp >= xpRequiredForLevel(level)) {
    xp -= xpRequiredForLevel(level);
    level += 1;
  }
  return { xp, level };
}

export const WORLD_EVENTS = [
  {
    id: 'street-downtown',
    name: 'Neon Downtown Sprint',
    type: 'street',
    color: '#00e5ff',
    description: 'High-speed street circuit through the downtown skyline.',
    rewardMoney: 4500,
    rewardXp: 350,
    start: { x: 0, z: -120, heading: 0 },
    checkpoints: [
      { x: 0, z: -240 },
      { x: 120, z: -240 },
      { x: 240, z: -120 },
      { x: 240, z: 120 },
      { x: 120, z: 240 },
      { x: 0, z: 240 },
      { x: -120, z: 120 },
      { x: -120, z: -120 },
      { x: 0, z: -120 }
    ]
  },
  {
    id: 'checkpoint-highway',
    name: 'Perimeter Highway Run',
    type: 'checkpoint',
    color: '#3b82f6',
    description: 'Flat-out checkpoint blast around the outer expressway.',
    rewardMoney: 5500,
    rewardXp: 420,
    start: { x: 360, z: 0, heading: Math.PI },
    checkpoints: [
      { x: 360, z: -360 },
      { x: 0, z: -360 },
      { x: -360, z: -360 },
      { x: -360, z: 0 },
      { x: -360, z: 360 },
      { x: 0, z: 360 },
      { x: 360, z: 360 },
      { x: 360, z: 0 }
    ]
  },
  {
    id: 'drift-mountain',
    name: 'Ridgeway Drift Battle',
    type: 'drift',
    color: '#a855f7',
    description: 'Chain sideways drifts along the scenic hillside roads for max score.',
    rewardMoney: 5000,
    rewardXp: 400,
    durationSec: 65,
    targetScore: 12000,
    start: { x: -360, z: -120, heading: 0 },
    checkpoints: [
      { x: -480, z: -240 },
      { x: -580, z: -100 },
      { x: -580, z: 120 },
      { x: -480, z: 260 },
      { x: -360, z: 120 }
    ]
  },
  {
    id: 'timetrial-canyon',
    name: 'Horizon Time Trial',
    type: 'timetrial',
    color: '#facc15',
    description: 'Solo hotlap against the clock. Set a server leaderboard record!',
    rewardMoney: 4200,
    rewardXp: 360,
    start: { x: -120, z: 0, heading: Math.PI / 2 },
    checkpoints: [
      { x: 0, z: 120 },
      { x: 120, z: 120 },
      { x: 240, z: 0 },
      { x: 120, z: -120 },
      { x: 0, z: 0 },
      { x: -120, z: 0 }
    ]
  },
  {
    id: 'drag-airstrip',
    name: 'Quarter-Mile Drag Strip',
    type: 'drag',
    color: '#ff2a5f',
    description: 'Launch on the green light. Pure acceleration and nitro timing!',
    rewardMoney: 3800,
    rewardXp: 300,
    start: { x: 480, z: 240, heading: Math.PI },
    checkpoints: [
      { x: 480, z: -200 }
    ]
  },
  {
    id: 'delivery-express',
    name: 'Express Cargo Run',
    type: 'delivery',
    color: '#10b981',
    description: 'Deliver high-value parts across town before the timer expires.',
    rewardMoney: 4000,
    rewardXp: 340,
    timeLimitSec: 75,
    start: { x: 120, z: -360, heading: 0 },
    checkpoints: [
      { x: -240, z: 240 }
    ]
  }
];
`;

fs.writeFileSync(path.resolve('driving-game/shared/catalog.js'), catalogContent, 'utf-8');
console.log('Successfully generated driving-game/shared/catalog.js with ' + vehicleList.length + ' vehicles!');
