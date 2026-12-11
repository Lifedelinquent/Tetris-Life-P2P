import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeCanvas } from './setup.mjs';
const { TetrisEngine, COLS, ROWS } = await import('../docs/tetris.js');
const { BattleManager } = await import('../docs/battle.js');

const setup = () => {
    const engine = new TetrisEngine(fakeCanvas(), null, null, 1);
    const battle = new BattleManager(engine, true);
    battle.setupBombDetonation();
    return { engine, battle };
};

test('base attack: single 0, double 1, triple 2, tetris 3', () => {
    for (const [lines, expected] of [[1, 0], [2, 1], [3, 2], [4, 3]]) {
        const { battle } = setup();
        assert.equal(battle.calculateAttack(lines, null), expected, `${lines} lines`);
    }
});

test('back-to-back tetrises add +1 and combos stack', () => {
    const { battle } = setup();
    assert.equal(battle.calculateAttack(4, null), 3);         // combo 1, no b2b yet
    assert.equal(battle.calculateAttack(4, null), 3 + 1 + 1); // combo 2 (+1), b2b (+1)
    assert.equal(battle.backToBack, true);
    battle.calculateAttack(1, null);                          // a single breaks B2B
    assert.equal(battle.backToBack, false);
});

test('a drop with no clear resets the combo but keeps B2B', () => {
    const { battle } = setup();
    battle.calculateAttack(4, null);
    battle.calculateAttack(0, null);
    assert.equal(battle.combo, 0);
    assert.equal(battle.backToBack, true);
});

test('T-spin bonuses: full +2, mini +1', () => {
    assert.equal(setup().battle.calculateAttack(2, 'full'), 1 + 2);
    assert.equal(setup().battle.calculateAttack(1, 'mini'), 0 + 1);
});

test('outgoing attack cancels pending garbage first', () => {
    const { battle } = setup();
    battle.receiveGarbage(5);
    assert.equal(battle.pendingGarbage, 5);
    assert.equal(battle.counterAttack(3), 0);
    assert.equal(battle.pendingGarbage, 2);
    assert.equal(battle.counterAttack(4), 2);
    assert.equal(battle.pendingGarbage, 0);
});

test('shield blocks exactly one attack', () => {
    const { battle } = setup();
    battle.totalLinesCleared = 100;
    assert.equal(battle.usePowerUp('shield'), true);
    battle.receiveGarbage(4);
    assert.equal(battle.pendingGarbage, 0);
    battle.receiveGarbage(4);
    assert.equal(battle.pendingGarbage, 4);
});

test('power-ups cost lines and refuse when the bank is short', () => {
    const { battle } = setup();
    battle.totalLinesCleared = battle.SHIELD_COST - 1;
    assert.equal(battle.usePowerUp('shield'), false);
    battle.totalLinesCleared = battle.LIGHTNING_COST;
    assert.equal(battle.usePowerUp('rush'), true);
    assert.equal(battle.totalLinesCleared, 0);
});

test('garbage rows share one hole per attack and push the stack up', () => {
    const { engine, battle } = setup();
    battle.receiveGarbage(3);
    battle.addGarbage(3);
    const rows = engine.grid.slice(ROWS - 3);
    const holes = rows.map(r => r.indexOf(0));
    assert.ok(holes.every(h => h === holes[0] && h >= 0), 'same hole column');
    assert.ok(rows.every(r => r.filter(c => c === 'G').length === COLS - 1));
});

test('rising garbage moves bombs with the stack (regression)', () => {
    const { engine, battle } = setup();
    engine.grid[ROWS - 1][0] = 'BOMB';
    engine.activeBombs = [{ id: 1, x: 0, y: ROWS - 1 }];
    battle._bombTimers = [{ id: 1, remainingMs: 5000, lastTickTime: Date.now() }];

    battle.receiveGarbage(2);
    battle.addGarbage(2);

    assert.equal(engine.activeBombs[0].y, ROWS - 3);
    assert.equal(engine.grid[ROWS - 3][0], 'BOMB');
    // Detonation must now hit the real bomb cell.
    assert.equal(engine.detonateBombById(1), 1);
    assert.equal(engine.grid[ROWS - 3][0], 0);
});

test('bombs pushed off the top are dropped along with their timers', () => {
    const { engine, battle } = setup();
    engine.grid[0][5] = 'BOMB';
    engine.activeBombs = [{ id: 9, x: 5, y: 0 }];
    battle._bombTimers = [{ id: 9, remainingMs: 5000, lastTickTime: Date.now() }];
    battle.receiveGarbage(1);
    battle.addGarbage(1);
    assert.equal(engine.activeBombs.length, 0);
    assert.equal(battle._bombTimers.length, 0);
});

test('countering also cancels the queued garbage rows, oldest first', () => {
    const { battle } = setup();
    battle.receiveGarbage(2);
    battle.receiveGarbage(3);
    battle.counterAttack(3); // cancels all of burst 1 and 1 row of burst 2
    assert.equal(battle.pendingGarbage, 2);
    assert.equal(battle.pendingGarbageQueue.length, 1);
    assert.equal(battle.pendingGarbageQueue[0].lines, 2);
    battle.counterAttack(5);
    assert.equal(battle.pendingGarbage, 0);
    assert.equal(battle.pendingGarbageQueue.length, 0);
    assert.equal(battle._lastDotTickTime, 0, 'DoT timer stops once nothing is pending');
});

test('new garbage does not restart a running DoT timer', () => {
    const { battle } = setup();
    battle.receiveGarbage(2);
    battle._dotElapsedMs = 1500;
    const tick = battle._lastDotTickTime;
    battle.receiveGarbage(1);
    assert.equal(battle._dotElapsedMs, 1500);
    assert.equal(battle._lastDotTickTime, tick);
});

test('resyncTimers drops paused time from bombs and the DoT timer', () => {
    const { battle } = setup();
    battle.receiveGarbage(2);
    battle._lastDotTickTime = Date.now() - 60000;
    battle._bombTimers.push({ id: 1, remainingMs: 5000, lastTickTime: Date.now() - 60000 });
    battle.resyncTimers();
    battle.updateBombs();
    assert.ok(battle._bombTimers[0].remainingMs > 4900, 'bomb kept its remaining time');
    assert.ok(Date.now() - battle._lastDotTickTime < 1000);
});

test('5+ line clears count as a Tetris and keep back-to-back', () => {
    const { battle } = setup();
    battle.calculateAttack(4, null);
    assert.equal(battle.calculateAttack(5, null), 4 + 1 + 1); // base 4, combo 2, b2b
    assert.equal(battle.backToBack, true);
    battle.onLineClear(5);
    assert.equal(battle.tetrises, 1);
});

test('power-up costs follow settings live', async () => {
    const { settings } = await import('../docs/settings.js');
    const { battle } = setup();
    const old = settings.shieldCost;
    try {
        settings.shieldCost = 7;
        assert.equal(battle.SHIELD_COST, 7);
        battle.totalLinesCleared = 6;
        assert.equal(battle.usePowerUp('shield'), false);
        battle.totalLinesCleared = 7;
        assert.equal(battle.usePowerUp('shield'), true);
        assert.equal(battle.totalLinesCleared, 0);
    } finally {
        settings.shieldCost = old;
    }
});
