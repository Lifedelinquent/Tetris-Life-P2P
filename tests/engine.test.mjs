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
