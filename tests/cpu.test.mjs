import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeCanvas } from './setup.mjs';
const { TetrisEngine, COLS, ROWS } = await import('../docs/tetris.js');
const { findPlacements, evaluateBoard } = await import('../docs/cpu.js');

const empty = () => Array.from({ length: ROWS }, () => Array(COLS).fill(0));

test('evaluator prefers a flat board over one with holes', () => {
    const flat = empty();
    flat[ROWS - 1] = Array(COLS).fill('G'); flat[ROWS - 1][0] = 0;
    const holey = empty();
    holey[ROWS - 2] = Array(COLS).fill('G'); holey[ROWS - 2][0] = 0;
    assert.ok(evaluateBoard(flat, 0) > evaluateBoard(holey, 0));
});

test('bot takes the obvious tetris with an I-piece', () => {
    const g = empty();
    for (let y = ROWS - 4; y < ROWS; y++) { g[y] = Array(COLS).fill('G'); g[y][COLS - 1] = 0; }
    const best = findPlacements(g, 'I')[0];
    assert.equal(best.linesCleared, 4);
});

test('every candidate placement is legal (inside the board, resting)', () => {
    const g = empty();
    for (const type of ['I', 'J', 'L', 'O', 'S', 'T', 'Z', 'BOMB']) {
        for (const c of findPlacements(g, type)) {
            assert.ok(Number.isFinite(c.score));
            assert.ok(c.y >= -2 && c.y < ROWS);
        }
    }
});

test('bot survives 300 pieces and clears plenty of lines', () => {
    const e = new TetrisEngine(fakeCanvas(), null, null, 2024);
    let lines = 0;
    for (let i = 0; i < 300 && !e.gameOver; i++) {
        const best = findPlacements(e.grid, e.currentPiece, e.busterShape)[0];
        assert.ok(best, `no placement for ${e.currentPiece}`);
        e.rotation = best.rotation;
        e.pos = { x: best.x, y: -2 };
        assert.equal(e.collide(), false, 'planned spawn position must be free');
        lines += e.hardDrop().linesCleared;
    }
    assert.equal(e.gameOver, false, 'bot topped out');
    // 300 pieces = 1200 cells = at most 100 lines on a 12-wide board.
    assert.ok(lines >= 85, `only cleared ${lines} lines`);
});

test('placement search leaves the input grid untouched', () => {
    const g = empty();
    for (let y = ROWS - 3; y < ROWS; y++) { g[y] = Array(COLS).fill('G'); g[y][4] = 0; }
    const before = JSON.stringify(g);
    findPlacements(g, 'T');
    findPlacements(g, 'I');
    assert.equal(JSON.stringify(g), before);
});
