import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeCanvas } from './setup.mjs';
const { TetrisEngine, COLS, ROWS } = await import('../docs/tetris.js');

const newEngine = (seed = 12345) => new TetrisEngine(fakeCanvas(), null, null, seed);

function drawSequence(engine, n) {
    const seq = [engine.currentPiece];
    for (let i = 1; i < n; i++) {
        engine.grid = engine.createEmptyGrid(); // never top out
        engine.spawnPiece();
        seq.push(engine.currentPiece);
    }
    return seq;
}

test('7-bag: every group of 7 pieces is a permutation of all tetrominoes', () => {
    const seq = drawSequence(newEngine(), 28);
    for (let i = 0; i < 28; i += 7) {
        assert.deepEqual([...seq.slice(i, i + 7)].sort(), ['I', 'J', 'L', 'O', 'S', 'T', 'Z']);
    }
});

test('seeded engines produce identical piece sequences (P2P fairness)', () => {
    assert.deepEqual(drawSequence(newEngine(42), 21), drawSequence(newEngine(42), 21));
    assert.notDeepEqual(drawSequence(newEngine(42), 21), drawSequence(newEngine(43), 21));
});

test('fractional seeds (what the P2P host sends) give different sequences (regression)', () => {
    const a = drawSequence(newEngine(0.1), 14).join('');
    const b = drawSequence(newEngine(0.5), 14).join('');
    const c = drawSequence(newEngine(0.987654), 14).join('');
    assert.ok(a !== b && b !== c && a !== c, `all float seeds produced ${a}`);
    assert.equal(drawSequence(newEngine(0.5), 14).join(''), b, 'still deterministic per seed');
});

test('board is 12 wide x 20 tall', () => {
    const e = newEngine();
    assert.equal(e.grid.length, ROWS);
    assert.equal(e.grid[0].length, COLS);
});

test('hard drop of an I-piece into a 4-wide gap clears one line', () => {
    const e = newEngine();
    e.grid[ROWS - 1] = Array(COLS).fill('G');
    for (let x = 4; x < 8; x++) e.grid[ROWS - 1][x] = 0;
    e.currentPiece = 'I';
    e.rotation = 0;
    e.pos = { x: 4, y: -1 }; // I occupies row 1 of its matrix -> x 4..7
    const r = e.hardDrop();
    assert.equal(r.linesCleared, 1);
    assert.ok(r.cellsDropped > 0);
    assert.ok(e.grid.every(row => row.every(c => c === 0)), 'board should be empty');
});

test('O-piece never rotates', () => {
    const e = newEngine();
    e.currentPiece = 'O';
    e.rotation = 0;
    e.rotate(1);
    assert.equal(e.rotation, 0);
    assert.equal(e.rotate180(), false);
});

test('rotation against the wall uses SRS kicks instead of failing', () => {
    const e = newEngine();
    e.currentPiece = 'I';
    e.rotation = 1; // vertical
    e.pos = { x: -2, y: 5 }; // hugging the left wall
    assert.equal(e.collide(), false);
    e.rotate(1);
    assert.equal(e.rotation, 2, 'rotation should succeed via a kick');
    assert.equal(e.collide(), false);
});

test('rotate180 flips a T-piece in open space', () => {
    const e = newEngine();
    e.currentPiece = 'T';
    e.rotation = 0;
    e.pos = { x: 4, y: 5 };
    assert.equal(e.rotate180(), true);
    assert.equal(e.rotation, 2);
    assert.equal(e.lastMoveWasRotation, true);
});

test('T-spin: rotated T with 3 filled corners is detected', () => {
    const e = newEngine();
    // Build a T-slot at the bottom: corners around a 3x3 box at x=0..2, y=17..19
    e.grid[ROWS - 3][0] = 'G'; // TL
    e.grid[ROWS - 1][0] = 'G'; // BL
    e.grid[ROWS - 1][2] = 'G'; // BR
    e.currentPiece = 'T';
    e.rotation = 2; // tip down
    e.pos = { x: 0, y: ROWS - 3 };
    e.lastMoveWasRotation = true;
    assert.ok(['mini', 'full'].includes(e.isTSpin()));
    e.lastMoveWasRotation = false;
    assert.equal(e.isTSpin(), null, 'no T-spin without a final rotation');
});

test('hold swaps pieces once per drop and blocks power-up pieces', () => {
    const e = newEngine();
    const first = e.currentPiece;
    e.hold();
    assert.equal(e.holdPiece, first);
    const second = e.currentPiece;
    e.hold();
    assert.equal(e.currentPiece, second, 'second hold in a row is ignored');

    e.currentPiece = 'LIGHTNING_I';
    e.canHold = true;
    e.hold();
    assert.equal(e.currentPiece, 'LIGHTNING_I', 'paid-for lightning pieces cannot be held');
});

test('color buster gravity keeps bomb coordinates in sync', () => {
    const e = newEngine();
    e.grid[ROWS - 1][3] = 'T';
    e.grid[ROWS - 2][3] = 'BOMB';
    e.grid[ROWS - 1][3] = 0; // hole beneath the bomb
    e.activeBombs = [{ id: 7, x: 3, y: ROWS - 2 }];
    e.applyGravity();
    assert.equal(e.grid[ROWS - 1][3], 'BOMB');
    assert.equal(e.activeBombs[0].y, ROWS - 1);
});

// Record where rotate() tries the piece; reject the first `blocked` tries.
function kickTries(e, dir, blocked) {
    const tries = [];
    e.collide = () => {
        tries.push({ ...e.pos });
        return tries.length <= blocked;
    };
    e.rotate(dir);
    return tries;
}

test('SRS: counter-clockwise kicks mirror the clockwise ones', () => {
    // R -> 0 (CCW) uses the 0 -> R kicks negated: second test is (+1, 0),
    // third is (+1, -1), which moves the piece one row down on screen.
    const e = newEngine();
    e.currentPiece = 'T';
    e.rotation = 1;
    e.pos = { x: 4, y: 5 };
    const tries = kickTries(e, -1, 2);
    assert.deepEqual(tries[1], { x: 5, y: 5 });
    assert.deepEqual(tries[2], { x: 5, y: 6 });
    assert.equal(e.rotation, 0);

    // Clockwise is unchanged: 0 -> R second test is (-1, 0).
    const c = newEngine();
    c.currentPiece = 'T';
    c.rotation = 0;
    c.pos = { x: 4, y: 5 };
    assert.deepEqual(kickTries(c, 1, 1)[1], { x: 3, y: 5 });
});

test('hard drop only keeps a T-spin if the piece did not fall first', () => {
    const slot = () => {
        const e = newEngine();
        e.grid[ROWS - 3][0] = 'G';
        e.grid[ROWS - 1][0] = 'G';
        e.grid[ROWS - 1][2] = 'G';
        e.currentPiece = 'T';
        e.rotation = 2;
        e.lastMoveWasRotation = true;
        return e;
    };
    const inPlace = slot();
    inPlace.pos = { x: 0, y: ROWS - 3 };
    assert.ok(['mini', 'full'].includes(inPlace.hardDrop().tSpinKind));

    const fromAbove = slot();
    fromAbove.pos = { x: 0, y: 2 }; // rotated near the top, then hard-dropped
    assert.equal(fromAbove.hardDrop().tSpinKind, null);
});

test('rotation table matches rotating the base matrix and is read-only', async () => {
    const { PIECES, ROTATED_PIECES } = await import('../docs/tetris.js');
    const rotateCW = (m) => m[0].map((_, c) => m.map(row => row[c]).reverse());
    for (const [type, base] of Object.entries(PIECES)) {
        let m = base;
        for (let r = 0; r < 4; r++) {
            assert.deepEqual(ROTATED_PIECES[type][r].map(row => [...row]), m, `${type} rot ${r}`);
            m = rotateCW(m);
        }
        assert.ok(Object.isFrozen(ROTATED_PIECES[type][0]));
    }
});

test('rotate and hold report whether they did anything', () => {
    const e = newEngine();
    e.currentPiece = 'O';
    assert.equal(e.rotate(1), false);
    e.currentPiece = 'T';
    e.pos = { x: 4, y: 5 };
    assert.equal(e.rotate(1), true);

    e.currentPiece = 'BUSTER';
    e.busterShape = 'O';
    assert.equal(e.rotate(1), false, 'an O-shaped buster does not rotate');
    assert.equal(e.rotate180(), false);

    const h = newEngine();
    assert.equal(h.hold(), true);
    assert.equal(h.hold(), false, 'second hold for the same piece is refused');
});

test('an I-shaped buster uses the I kick table', () => {
    const e = newEngine();
    e.currentPiece = 'BUSTER';
    e.busterShape = 'I';
    e.rotation = 0;
    e.pos = { x: 4, y: 5 };
    // I kicks for 0 -> R: second test is (-2, 0); the standard table gives (-1, 0).
    assert.deepEqual(kickTries(e, 1, 1)[1], { x: 2, y: 5 });
});

test('color buster preview and the real bust pick the same color on a tie', () => {
    const e = newEngine();
    // Buster lands on the floor touching one J cell and one Z cell.
    e.currentPiece = 'BUSTER';
    e.busterShape = 'O';
    e.rotation = 0;
    e.pos = { x: 4, y: ROWS - 2 };
    e.grid[ROWS - 1][3] = 'Z';
    e.grid[ROWS - 1][6] = 'J';
    const previewed = e.getBusterTargetColor(ROWS - 2);
    for (let i = 0; i < 5; i++) {
        const g = e.grid.map(r => [...r]);
        const cells = [{ x: 4, y: ROWS - 2 }, { x: 5, y: ROWS - 2 }, { x: 4, y: ROWS - 1 }, { x: 5, y: ROWS - 1 }];
        const copy = newEngine();
        copy.grid = g;
        for (const c of cells) copy.grid[c.y][c.x] = 'BUSTER';
        assert.equal(copy.executeColorBuster(cells).color, previewed);
    }
});

test('particles fade the same over one second at 60 Hz or 144 Hz', () => {
    const run = (hz) => {
        const e = newEngine();
        e.particles = [{ x: 0, y: 0, vx: 0, vy: 0, life: 1, decay: 0.01, gravity: 0, type: 'particle' }];
        let now = 1000;
        const realNow = performance.now;
        performance.now = () => now;
        try {
            e.updateEffects(); // first call sets the clock
            for (let i = 0; i < hz; i++) { now += 1000 / hz; e.updateEffects(); }
        } finally {
            performance.now = realNow;
        }
        return e.particles[0].life;
    };
    assert.ok(Math.abs(run(60) - run(144)) < 1e-6);
});
