import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  createGuestPlayer,
  registerPlayer,
  loginPlayer,
  buyVehicle,
  updateVehicleCustomization,
  grantReward,
  getLeaderboards
} from '../server/db.js';
import { Server as SocketIOServer } from 'socket.io';
import { RoomManager } from '../server/rooms.js';
import { applyXpProgress, xpRequiredForLevel } from '../shared/catalog.js';

test('XP leveling curve advances levels accurately', () => {
  const needLv1 = xpRequiredForLevel(1);
  const res = applyXpProgress(0, 1, needLv1 + 50);
  assert.equal(res.level, 2);
  assert.equal(res.xp, 50);
});

test('SQLite player registration, login, car purchase, customization & leaderboard', () => {
  const uname = `Test_${String(Date.now()).slice(-6)}`;
  const { player } = registerPlayer(uname, 'secret123');
  assert.equal(player.username, uname);
  assert.equal(player.activeCarId, 'audi-rsq8');
  assert.ok(player.money >= 10000);

  const loginRes = loginPlayer(uname, 'secret123');
  assert.equal(loginRes.player.id, player.id);

  const custRes = updateVehicleCustomization(player.id, 'audi-rsq8', {
    color: '#ff2a5f',
    spoiler: 'lip'
  });
  assert.equal(custRes.player.customizations['audi-rsq8'].color, '#ff2a5f');
  assert.equal(custRes.player.customizations['audi-rsq8'].spoiler, 'lip');

  // Grant enough XP and money to reach level 2 and buy BMW 3 Series
  const stamp = Date.now() % 1000;
  const rewardRes = grantReward(player.id, {
    money: 50000,
    xp: 5000 + stamp,
    driftScore: 50000 + stamp,
    timeMs: 8000 + stamp,
    eventId: 'street-downtown'
  });
  assert.ok(rewardRes.player.level >= 2);

  const afterBuy = buyVehicle(player.id, 'bmw-3-series');
  assert.equal(afterBuy.activeCarId, 'bmw-3-series');
  assert.ok(afterBuy.ownedCars.includes('bmw-3-series'));

  const boards = getLeaderboards();
  assert.ok(boards.fastestTimes.some((r) => r.username === uname));
  assert.ok(boards.bestDrifts.some((r) => r.username === uname));
  assert.ok(boards.highestLevels.some((r) => r.username === uname));
});

test('RoomManager caps public rooms at 25 and creates private invite codes', () => {
  const srv = http.createServer();
  const io = new SocketIOServer(srv);
  const rm = new RoomManager(io);

  const priv = rm.createPrivateRoom('Alex');
  assert.equal(priv.isPrivate, true);
  assert.equal(priv.inviteCode.length, 6);
  assert.equal(rm.findRoomByIdOrCode(priv.inviteCode).id, priv.id);

  const pubs = rm.listPublicServers();
  assert.equal(pubs.length, 1);
  assert.equal(pubs[0].maxPlayers, 25);

  const guest = createGuestPlayer('SmokeCheck');
  assert.ok(guest.token);
  io.close();
});
