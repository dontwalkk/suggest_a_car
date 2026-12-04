import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VEHICLES,
  VEHICLE_MAP,
  CUSTOMIZATION_PARTS,
  defaultCustomization,
  applyXpProgress
} from '../shared/catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'game.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT,
    salt TEXT,
    is_guest INTEGER NOT NULL DEFAULT 1,
    money INTEGER NOT NULL DEFAULT 5000,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    active_car_id TEXT NOT NULL DEFAULT 'audi-rsq8',
    owned_cars_json TEXT NOT NULL,
    customizations_json TEXT NOT NULL,
    stats_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS leaderboard (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    event_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    username TEXT NOT NULL,
    car_id TEXT NOT NULL,
    score_value REAL NOT NULL,
    display_value TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_leaderboard_cat ON leaderboard(category, event_id, score_value);
`);

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, hash, salt) {
  if (!hash || !salt) return false;
  const candidate = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
}

function serializePlayer(row) {
  if (!row) return null;
  const ownedCars = JSON.parse(row.owned_cars_json);
  const customizations = JSON.parse(row.customizations_json);
  const stats = JSON.parse(row.stats_json);
  let activeCarId = row.active_car_id;
  if (!ownedCars.includes('audi-rsq8')) {
    ownedCars.unshift('audi-rsq8');
    if (!customizations['audi-rsq8']) {
      customizations['audi-rsq8'] = defaultCustomization('audi-rsq8');
    }
    if (activeCarId === 'apex-hatch' && ownedCars.length <= 2) {
      activeCarId = 'audi-rsq8';
    }
  }
  return {
    id: row.id,
    username: row.username,
    isGuest: Boolean(row.is_guest),
    money: row.money,
    xp: row.xp,
    level: row.level,
    activeCarId,
    ownedCars,
    customizations,
    stats
  };
}

function createDefaultPlayerData() {
  return {
    ownedCars: ['audi-rsq8', 'apex-hatch'],
    customizations: {
      'audi-rsq8': defaultCustomization('audi-rsq8'),
      'apex-hatch': defaultCustomization('apex-hatch')
    },
    stats: {
      racesWon: 0,
      eventsCompleted: 0,
      bestDrift: 0,
      distanceMiles: 0,
      policeEscapes: 0
    }
  };
}

function createSession(playerId) {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const expires = now + 1000 * 60 * 60 * 24 * 30;
  db.prepare('INSERT INTO sessions (token, player_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    playerId,
    now,
    expires
  );
  return token;
}

export function getPlayerByToken(token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT p.* FROM sessions s
       JOIN players p ON p.id = s.player_id
       WHERE s.token = ? AND s.expires_at > ?`
    )
    .get(token, Date.now());
  return serializePlayer(row);
}

export function createGuestPlayer(preferredName) {
  const suffix = crypto.randomInt(1000, 9999);
  const clean = (preferredName || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14);
  let username = clean || `Driver_${suffix}`;
  const existing = db.prepare('SELECT id FROM players WHERE username = ?').get(username);
  if (existing) {
    username = `${username.slice(0, 11)}_${suffix}`;
  }

  const id = crypto.randomUUID();
  const defaults = createDefaultPlayerData();
  const now = Date.now();

  db.prepare(
    `INSERT INTO players (
      id, username, password_hash, salt, is_guest, money, xp, level,
      active_car_id, owned_cars_json, customizations_json, stats_json, created_at, updated_at
    ) VALUES (?, ?, NULL, NULL, 1, 8500, 0, 1, 'audi-rsq8', ?, ?, ?, ?, ?)`
  ).run(
    id,
    username,
    JSON.stringify(defaults.ownedCars),
    JSON.stringify(defaults.customizations),
    JSON.stringify(defaults.stats),
    now,
    now
  );

  const token = createSession(id);
  const player = getPlayerById(id);
  return { token, player };
}

export function registerPlayer(usernameRaw, password) {
  const username = String(usernameRaw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  if (username.length < 3) {
    throw new Error('Username must be at least 3 alphanumeric characters.');
  }
  if (!password || password.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }
  const exists = db.prepare('SELECT id FROM players WHERE LOWER(username) = LOWER(?)').get(username);
  if (exists) {
    throw new Error('Username is already taken.');
  }

  const id = crypto.randomUUID();
  const { hash, salt } = hashPassword(password);
  const defaults = createDefaultPlayerData();
  const now = Date.now();

  db.prepare(
    `INSERT INTO players (
      id, username, password_hash, salt, is_guest, money, xp, level,
      active_car_id, owned_cars_json, customizations_json, stats_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 0, 10000, 0, 1, 'audi-rsq8', ?, ?, ?, ?, ?)`
  ).run(
    id,
    username,
    hash,
    salt,
    JSON.stringify(defaults.ownedCars),
    JSON.stringify(defaults.customizations),
    JSON.stringify(defaults.stats),
    now,
    now
  );

  const token = createSession(id);
  return { token, player: getPlayerById(id) };
}

export function loginPlayer(usernameRaw, password) {
  const username = String(usernameRaw || '').trim();
  const row = db.prepare('SELECT * FROM players WHERE LOWER(username) = LOWER(?)').get(username);
  if (!row || row.is_guest) {
    throw new Error('Account not found.');
  }
  if (!verifyPassword(password, row.password_hash, row.salt)) {
    throw new Error('Incorrect password.');
  }
  const token = createSession(row.id);
  return { token, player: serializePlayer(row) };
}

export function getPlayerById(id) {
  const row = db.prepare('SELECT * FROM players WHERE id = ?').get(id);
  return serializePlayer(row);
}

function savePlayer(player) {
  db.prepare(
    `UPDATE players SET
      money = ?, xp = ?, level = ?, active_car_id = ?,
      owned_cars_json = ?, customizations_json = ?, stats_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    player.money,
    player.xp,
    player.level,
    player.activeCarId,
    JSON.stringify(player.ownedCars),
    JSON.stringify(player.customizations),
    JSON.stringify(player.stats),
    Date.now(),
    player.id
  );
  return player;
}

export function buyVehicle(playerId, carId) {
  const player = getPlayerById(playerId);
  if (!player) throw new Error('Player not found.');
  const vehicle = VEHICLE_MAP[carId];
  if (!vehicle) throw new Error('Unknown vehicle.');
  if (player.ownedCars.includes(carId)) {
    player.activeCarId = carId;
    return savePlayer(player);
  }
  if (player.level < vehicle.unlockLevel) {
    throw new Error(`Requires Level ${vehicle.unlockLevel}.`);
  }
  if (player.money < vehicle.price) {
    throw new Error('Insufficient funds.');
  }
  player.money -= vehicle.price;
  player.ownedCars.push(carId);
  player.customizations[carId] = defaultCustomization(carId);
  player.activeCarId = carId;
  return savePlayer(player);
}

export function selectVehicle(playerId, carId) {
  const player = getPlayerById(playerId);
  if (!player) throw new Error('Player not found.');
  if (!player.ownedCars.includes(carId)) {
    throw new Error('You do not own this vehicle.');
  }
  player.activeCarId = carId;
  if (!player.customizations[carId]) {
    player.customizations[carId] = defaultCustomization(carId);
  }
  return savePlayer(player);
}

export function updateVehicleCustomization(playerId, carId, patch) {
  const player = getPlayerById(playerId);
  if (!player) throw new Error('Player not found.');
  if (!player.ownedCars.includes(carId)) {
    throw new Error('You do not own this vehicle.');
  }

  const current = player.customizations[carId] || defaultCustomization(carId);
  let totalCost = 0;

  const next = {
    ...current,
    upgrades: { ...current.upgrades }
  };

  if (typeof patch.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.color)) {
    next.color = patch.color;
  }
  if (typeof patch.rimColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.rimColor)) {
    next.rimColor = patch.rimColor;
  }
  if (typeof patch.underglow === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.underglow)) {
    next.underglow = patch.underglow;
  }
  if (typeof patch.underglowEnabled === 'boolean') {
    if (patch.underglowEnabled && !current.underglowEnabled) {
      totalCost += 1500;
    }
    next.underglowEnabled = patch.underglowEnabled;
  }

  for (const [key, listKey] of [
    ['finish', 'finishes'],
    ['rims', 'rims'],
    ['spoiler', 'spoilers'],
    ['bodyKit', 'bodyKits']
  ]) {
    if (patch[key] && patch[key] !== current[key]) {
      const part = CUSTOMIZATION_PARTS[listKey].find((p) => p.id === patch[key]);
      if (part) {
        totalCost += part.price;
        next[key] = part.id;
      }
    }
  }

  if (patch.upgradeKey) {
    const spec = CUSTOMIZATION_PARTS.upgrades[patch.upgradeKey];
    if (spec) {
      const curLvl = current.upgrades[patch.upgradeKey] || 0;
      if (curLvl >= spec.maxLevel) {
        throw new Error(`${spec.name} is already maxed.`);
      }
      totalCost += spec.basePrice * (curLvl + 1);
      next.upgrades[patch.upgradeKey] = curLvl + 1;
    }
  }

  if (player.money < totalCost) {
    throw new Error(`Need $${totalCost.toLocaleString()} for this customization.`);
  }

  player.money -= totalCost;
  player.customizations[carId] = next;
  return { player: savePlayer(player), cost: totalCost };
}

export function grantReward(playerId, { money = 0, xp = 0, statsDelta = {}, driftScore = 0, timeMs = 0, eventId = '' }) {
  const player = getPlayerById(playerId);
  if (!player) return null;

  const safeMoney = Math.max(0, Math.min(50000, Math.floor(money)));
  const safeXp = Math.max(0, Math.min(10000, Math.floor(xp)));

  player.money += safeMoney;
  const progressed = applyXpProgress(player.xp, player.level, safeXp);
  const leveledUp = progressed.level > player.level;
  player.xp = progressed.xp;
  player.level = progressed.level;

  if (statsDelta.racesWon) player.stats.racesWon += statsDelta.racesWon;
  if (statsDelta.eventsCompleted) player.stats.eventsCompleted += statsDelta.eventsCompleted;
  if (statsDelta.policeEscapes) player.stats.policeEscapes += statsDelta.policeEscapes;
  if (statsDelta.distanceMiles) player.stats.distanceMiles = Number((player.stats.distanceMiles + statsDelta.distanceMiles).toFixed(2));
  if (driftScore > (player.stats.bestDrift || 0)) {
    player.stats.bestDrift = Math.floor(driftScore);
  }

  savePlayer(player);

  if (driftScore > 0) {
    recordLeaderboard('best_drift', eventId || 'freeroam', player, driftScore, `${Math.floor(driftScore).toLocaleString()} pts`, true);
  }
  if (timeMs > 0 && eventId) {
    recordLeaderboard('fastest_times', eventId, player, timeMs, `${(timeMs / 1000).toFixed(2)}s`, false);
  }

  return { player, leveledUp };
}

function recordLeaderboard(category, eventId, player, scoreValue, displayValue, higherIsBetter) {
  const existing = db
    .prepare('SELECT id, score_value FROM leaderboard WHERE category = ? AND event_id = ? AND player_id = ?')
    .get(category, eventId, player.id);

  if (existing) {
    const better = higherIsBetter ? scoreValue > existing.score_value : scoreValue < existing.score_value;
    if (!better) return;
    db.prepare(
      'UPDATE leaderboard SET score_value = ?, display_value = ?, car_id = ?, username = ?, created_at = ? WHERE id = ?'
    ).run(scoreValue, displayValue, player.activeCarId, player.username, Date.now(), existing.id);
  } else {
    db.prepare(
      `INSERT INTO leaderboard (category, event_id, player_id, username, car_id, score_value, display_value, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(category, eventId, player.id, player.username, player.activeCarId, scoreValue, displayValue, Date.now());
  }
}

export function getLeaderboards() {
  const fastestTimes = db
    .prepare(
      `SELECT event_id, username, car_id, display_value, score_value
       FROM leaderboard
       WHERE category = 'fastest_times'
       ORDER BY score_value ASC
       LIMIT 15`
    )
    .all();

  const bestDrifts = db
    .prepare(
      `SELECT event_id, username, car_id, display_value, score_value
       FROM leaderboard
       WHERE category = 'best_drift'
       ORDER BY score_value DESC
       LIMIT 15`
    )
    .all();

  const highestLevels = db
    .prepare(
      `SELECT username, level, xp, active_car_id as car_id, money
       FROM players
       ORDER BY level DESC, xp DESC
       LIMIT 15`
    )
    .all();

  return {
    fastestTimes,
    bestDrifts,
    highestLevels
  };
}

export function getCatalogSummary() {
  return {
    vehicles: VEHICLES,
    parts: CUSTOMIZATION_PARTS
  };
}

