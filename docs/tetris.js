import { BOMB_COUNTDOWN_MS } from './config.js';

export const COLS = 12;
export const ROWS = 20;
export const BLOCK_SIZE = 40;

export const PIECES = {
    'I': [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    'LIGHTNING_I': [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]], // Lightning power-up I-piece (can't be held)
    'J': [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    'L': [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
    'O': [[1, 1], [1, 1]],
    'S': [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    'T': [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    'Z': [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
    'BOMB': [[1, 1], [1, 1]], // Timer Mine Bomb - 2x2 like O-piece
    // BUSTER uses a random normal shape at runtime, stored in BUSTER_SHAPES
};

// Shapes that the Color Buster can take (random selection)
export const BUSTER_SHAPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];

// Neon palette tuned for a black board: every piece is bright enough to
// read at a glance (the old pure #0000f0 J nearly vanished) and the hues
// match the cyan/magenta/gold UI chrome.
export const COLORS = {
    'I': '#2EE6F0',
    'LIGHTNING_I': '#2EE6F0', // Same visual as I — blocked from hold
    'J': '#4D7CFF',
    'L': '#FF9A2E',
    'O': '#FFD93D',
    'S': '#3DFF7A',
    'T': '#B65CFF',
    'Z': '#FF4064',
    'G': '#777777', // Garbage
    'B': '#ff00ff', // Bomb (legacy)
    'BOMB': '#ff00ff', // Timer Mine Bomb
    'BUSTER': '#ffffff' // Color Buster - glowing white/rainbow
};

// Every piece in all four rotations, computed once. Read-only: collide()
// and the ghost loop call getRotatedMatrix many times a frame, and cloning
// and rotating arrays each time was a steady source of garbage.
export const ROTATED_PIECES = {};
for (const [type, base] of Object.entries(PIECES)) {
    const rotations = [];
    let m = base.map(row => [...row]);
    for (let r = 0; r < 4; r++) {
        rotations.push(Object.freeze(m.map(row => Object.freeze(row))));
        const prev = m;
        m = prev[0].map((_, col) => prev.map(row => row[col]).reverse());
    }
    ROTATED_PIECES[type] = rotations;
}

// Pre-rendered beveled cubes, keyed by size + color. Drawing a cube is a
// gradient plus ~11 fill calls; blitting a cached sprite is one drawImage.
// Only fixed (hex) colors are cached; animated hsl() colors draw directly.
const CUBE_SPRITE_LIMIT = 256;
const cubeSprites = new Map();
function getCubeSprite(size, color) {
    if (typeof color !== 'string' || color[0] !== '#') return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const key = `${size}|${color}`;
    let sprite = cubeSprites.get(key);
    if (sprite) return sprite;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext && c.getContext('2d');
    if (!g) return null;
    paintBeveledCube(g, 0, 0, size, color);
    if (cubeSprites.size >= CUBE_SPRITE_LIMIT) cubeSprites.clear();
    cubeSprites.set(key, c);
    return c;
}

// Shared beveled-cube painter. Works for any base color (hex, hsl)
// because the highlight/shadow are rgba overlays that don't need to know
// the source color space.
function paintBeveledCube(ctx, px, py, size, baseColor) {
    const bevel = Math.max(2, Math.floor(size / 10));

    // Main fill
    ctx.fillStyle = baseColor;
    ctx.fillRect(px, py, size, size);

    // Glossy curved highlight: a vertical white-to-transparent gradient
    // centered on the upper third gives the cube a soft sheen.
    const gloss = ctx.createLinearGradient(px, py, px, py + size);
    gloss.addColorStop(0,    'rgba(255, 255, 255, 0.38)');
    gloss.addColorStop(0.45, 'rgba(255, 255, 255, 0.05)');
    gloss.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    gloss.addColorStop(1,    'rgba(0, 0, 0, 0.30)');
    ctx.fillStyle = gloss;
    ctx.fillRect(px, py, size, size);

    // Crisp top + left edge highlight to keep the bevel "lip" reading.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(px, py, size, 1);
    ctx.fillRect(px, py, 1, size);

    // Bottom + right shadow edge.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(px, py + size - 1, size, 1);
    ctx.fillRect(px + size - 1, py, 1, size);

    // Inner bevel band (the chunky rim) - top/left lighter, bot/right darker
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(px + 1, py + 1, size - 2, bevel - 1);
    ctx.fillRect(px + 1, py + 1, bevel - 1, size - 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(px + 1, py + size - bevel, size - 2, bevel - 1);
    ctx.fillRect(px + size - bevel, py + 1, bevel - 1, size - 2);

    // Crisp 1px keyline so adjacent blocks read as separate cubes
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, size - 1, size - 1);
}

// SRS Wall Kick Data
const WALL_KICKS = {
    'standard': [
        [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
        [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
        [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
        [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]]
    ],
    'I': [
        [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
        [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
        [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
        [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]]
    ]
};

// The Color Buster removes the color it touches most. Ties go to a fixed
// color order so the on-board preview always matches what gets removed.
const BUSTER_TIE_ORDER = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'].map(t => COLORS[t]);
function pickBusterColor(touchedColors) {
    let best = null;
    let bestCount = 0;
    let bestRank = Infinity;
    for (const [hexColor, count] of Object.entries(touchedColors)) {
        const rank = BUSTER_TIE_ORDER.indexOf(hexColor);
        const r = rank === -1 ? BUSTER_TIE_ORDER.length : rank;
        if (count > bestCount || (count === bestCount && r < bestRank)) {
            best = hexColor; bestCount = count; bestRank = r;
        }
    }
    return best;
}

export class TetrisEngine {
    constructor(canvas, nextCanvas, holdCanvas, seed = null) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.nextCanvas = nextCanvas;
        this.holdCanvas = holdCanvas;
        this.grid = this.createEmptyGrid();
        this.bag = [];
        this.nextPieces = [];
        this.holdPiece = null;
        this.canHold = true;
        this.currentPiece = null;
        this.pos = { x: 0, y: 0 };
        this.rotation = 0;
        this.score = 0;
        this.gameOver = false;
        this.particles = []; // VFX System

        // Timer Mine Bomb System
        this.activeBombs = []; // Array of { id, x, y }
        this._nextBombId = 0;  // Monotonic per-bomb ID
        this.bombCountdown = BOMB_COUNTDOWN_MS;

        // Color Buster - tracks the actual shape for BUSTER pieces
        this.busterShape = null;

        // Visual toggles - main.js sets these from the settings module.
        this.showGhost = true;

        // Short-lived board effects (render-only, never affect game state).
        this.fx = { clearRows: null, lockCells: null, dropTrail: null, ko: null };

        // Seeded randomizer system
        this.seed = seed;
        this.rng = this.createRNG(seed);
        this.gridChanged = false;

        this.initBag();
        this.spawnPiece();
    }

    createRNG(seed) {
        // Mulberry32 seeded generator (returns 0..1 values)
        // The P2P host sends Math.random() (a float in [0,1)). Mulberry32's
        // integer ops truncate fractions, so every float seed used to collapse
        // to the same sequence. Scale fractional seeds into the 32-bit range.
        let h;
        if (seed === null || seed === undefined) h = Math.floor(Math.random() * 0xFFFFFFFF);
        else if (Number.isInteger(seed)) h = seed >>> 0;
        else h = Math.floor((Math.abs(seed) % 1) * 0x100000000) >>> 0;
        return function() {
            let t = h += 0x6D2B79F5;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        }
    }

    createEmptyGrid() {
        return Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    }

    initBag() {
        if (this.bag.length === 0) {
            const types = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
            // Fisher-Yates: uniform shuffle (`.sort(() => Math.random()-0.5)` is biased)
            for (let i = types.length - 1; i > 0; i--) {
                const j = Math.floor(this.rng() * (i + 1));
                [types[i], types[j]] = [types[j], types[i]];
            }
            this.bag = types;
        }
        while (this.nextPieces.length < 3) {
            if (this.bag.length === 0) this.initBag();
            this.nextPieces.push(this.bag.pop());
        }
        this.renderNext();
    }

    spawnPiece() {
        const type = this.nextPieces.shift();
        this.initBag();

        if (type && type.startsWith('BUSTER_')) {
            this.busterShape = type.substring(7);
            this.currentPiece = 'BUSTER';
        } else if (type === 'BUSTER') {
            this.busterShape = BUSTER_SHAPES[Math.floor(this.rng() * BUSTER_SHAPES.length)];
            this.currentPiece = 'BUSTER';
        } else {
            this.currentPiece = type;
            this.busterShape = null;
        }

        // Spawn one row above the visible grid so pieces "rise into view"
        // and (more importantly) we only top-out when the piece's filled
        // cells actually overlap the stack, not when it merely touches the
        // top edge. Negative rows are skipped by collide() so this is safe.
        this.pos = { x: Math.floor(COLS / 2) - 2, y: -1 };
        this.rotation = 0;
        const holdWasSpent = !this.canHold;
        this.canHold = true;
        if (holdWasSpent) this.renderHold();
        this.lastMoveWasRotation = false;

        // Lock-delay state - resets per piece. The caller (main.js) drives
        // the timer and decides when to actually lock.
        this.groundedAtMs = null;
        this.lockResetsUsed = 0;

        this.updateDangerMode();

        if (this.collide()) {
            this.gameOver = true;
        }
    }

    // Danger mode (board glow + panic music) when the stack reaches the top
    // 6 rows. Also called for the opponent's board when their grid arrives.
    updateDangerMode() {
        if (this.headless) return;
        let highestY = ROWS;
        for (let y = 0; y < ROWS; y++) {
            if (this.grid[y] && this.grid[y].some(val => val !== 0)) {
                highestY = y;
                break;
            }
        }
        const container = this.canvas && this.canvas.parentElement;
        if (container) container.classList.toggle('danger-mode', highestY < 6);
    }

    // Returns true if the piece rotated.
    rotate(dir) {
        // O-piece and BOMB (which uses the O-piece shape) should never rotate,
        // nor should a Color Buster shaped like an O.
        const shape = this._shapeType();
        if (shape === 'O' || shape === 'BOMB') return false;

        const oldRotation = this.rotation;
        this.rotation = (this.rotation + dir + 4) % 4;

        // LIGHTNING_I (and an I-shaped buster) use the I kick table.
        const kicks = (shape === 'I' || shape === 'LIGHTNING_I') ? WALL_KICKS['I'] : WALL_KICKS['standard'];
        const kickIndex = dir === 1 ? oldRotation : this.rotation;
        const kickSet = kicks[kickIndex];

        // The table lists clockwise kicks (rotation r -> r+1). Rotating back
        // the other way (r+1 -> r) uses the same row with the signs flipped.
        const sign = dir === 1 ? 1 : -1;
        for (let i = 0; i < kickSet.length; i++) {
            const dx = kickSet[i][0] * sign;
            const dy = kickSet[i][1] * sign;
            this.pos.x += dx;
            this.pos.y -= dy;
            if (!this.collide()) {
                this.lastMoveWasRotation = true;
                return true;
            }
            this.pos.x -= dx;
            this.pos.y += dy;
        }

        this.rotation = oldRotation;
        return false;
    }

    // 180° rotation with a small kick list (floor, then sideways, then up).
    // Returns true if the rotation succeeded.
    rotate180() {
        const shape = this._shapeType();
        if (shape === 'O' || shape === 'BOMB') return false;
        const oldRotation = this.rotation;
        const oldPos = { ...this.pos };
        this.rotation = (this.rotation + 2) % 4;
        const kicks = [[0, 0], [0, -1], [1, 0], [-1, 0], [1, -1], [-1, -1], [0, 1]];
        for (const [dx, dy] of kicks) {
            this.pos = { x: oldPos.x + dx, y: oldPos.y + dy };
            if (!this.collide()) {
                this.lastMoveWasRotation = true;
                return true;
            }
        }
        this.rotation = oldRotation;
        this.pos = oldPos;
        return false;
    }

    // Returns true if the piece is touching the floor or another block below.
    isGrounded() {
        this.pos.y++;
        const blocked = this.collide();
        this.pos.y--;
        return blocked;
    }

    // Lock-delay reset request from the caller after a successful move/rotate.
    // Each piece is allowed at most `maxResets` refreshes - after that the
    // lock timer keeps running regardless of further input (anti-stall).
    tryLockDelayReset(now, maxResets) {
        if (!this.isGrounded()) {
            this.groundedAtMs = null;
            return;
        }
        if (this.groundedAtMs === null || this.lockResetsUsed < maxResets) {
            this.groundedAtMs = now;
            this.lockResetsUsed++;
        }
    }

    // True if grounded and lock delay has elapsed.
    shouldLock(now, lockDelayMs) {
        return this.groundedAtMs !== null && (now - this.groundedAtMs) >= lockDelayMs;
    }

    // Returns null (no T-spin), 'mini', or 'full'.
    //  - Requires a T-piece whose last successful action was a rotation.
    //  - 3-corner rule: at least 3 of the 4 corners around the 3x3 box must
    //    be filled (by walls, floor, or stack).
    //  - "Pointing" corners are the two on the side the T-tip faces.
    //    Both pointing corners filled => full T-spin; otherwise mini.
    isTSpin() {
        if (this.currentPiece !== 'T' || !this.lastMoveWasRotation) return null;

        const x = this.pos.x;
        const y = this.pos.y;

        // Corner indices: 0=TL, 1=TR, 2=BL, 3=BR
        const corners = [[0, 0], [2, 0], [0, 2], [2, 2]];
        const filled = corners.map(([dx, dy]) => {
            const bx = x + dx;
            const by = y + dy;
            const outOfBounds = bx < 0 || bx >= COLS || by >= ROWS;
            const blocked = by >= 0 && by < ROWS && this.grid[by] && this.grid[by][bx] !== 0;
            return outOfBounds || blocked;
        });
        const totalFilled = filled.filter(Boolean).length;
        if (totalFilled < 3) return null;

        // Pointing corners by rotation. The T-tip points: 0=up, 1=right, 2=down, 3=left.
        //  rot 0 (tip up):    pointing = TL, TR  (indices 0, 1)
        //  rot 1 (tip right): pointing = TR, BR  (indices 1, 3)
        //  rot 2 (tip down):  pointing = BR, BL  (indices 3, 2)
        //  rot 3 (tip left):  pointing = BL, TL  (indices 2, 0)
        const pointingByRotation = [[0, 1], [1, 3], [3, 2], [2, 0]];
        const [a, b] = pointingByRotation[this.rotation];
        const pointingFilled = (filled[a] ? 1 : 0) + (filled[b] ? 1 : 0);

        return pointingFilled === 2 ? 'full' : 'mini';
    }

    // The piece's cells in the given rotation. Returns a shared, frozen
    // matrix from ROTATED_PIECES: read it, never modify it.
    getRotatedMatrix(type, rotation) {
        // BUSTER uses its assigned random shape, not a fixed shape
        const actualType = (type === 'BUSTER' && this.busterShape) ? this.busterShape : type;
        let set = ROTATED_PIECES[actualType];
        if (!set) {
            console.warn(`getRotatedMatrix invalid type: ${type}, actual: ${actualType}`);
            set = ROTATED_PIECES.I;
        }
        return set[((rotation % 4) + 4) % 4];
    }

    // The shape this piece really has (a BUSTER takes a normal piece's shape).
    _shapeType() {
        return this.currentPiece === 'BUSTER' && this.busterShape ? this.busterShape : this.currentPiece;
    }

    collide() {
        const matrix = this.getRotatedMatrix(this.currentPiece, this.rotation);
        for (let y = 0; y < matrix.length; y++) {
            for (let x = 0; x < matrix[y].length; x++) {
                if (matrix[y][x] !== 0) {
                    const boardX = this.pos.x + x;
                    const boardY = this.pos.y + y;

                    // Safety: Check if row exists before accessing column
                    if (boardY >= 0 && (!this.grid[boardY])) {
                        return true; // Treat invalid row as collision
                    }

                    if (boardX < 0 || boardX >= COLS || boardY >= ROWS || (boardY >= 0 && this.grid[boardY][boardX] !== 0)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    merge() {
        const matrix = this.getRotatedMatrix(this.currentPiece, this.rotation);
        const isBomb = this.currentPiece === 'BOMB';
        const isBuster = this.currentPiece === 'BUSTER';
        // LIGHTNING_I stores as 'I' on the grid (it's just a normal I once placed).
        const gridType = this.currentPiece === 'LIGHTNING_I' ? 'I' : this.currentPiece;

        // Each bomb placement gets a unique ID so timers are independent.
        const bombId = isBomb ? this._nextBombId++ : null;

        const busterPositions = [];

        matrix.forEach((row, y) => {
            row.forEach((value, x) => {
                if (value !== 0) {
                    const gridY = this.pos.y + y;
                    const gridX = this.pos.x + x;
                    if (gridY >= 0) {
                        if (!isBuster) {
                            this.grid[gridY][gridX] = gridType;
                        } else {
                            busterPositions.push({ x: gridX, y: gridY });
                        }

                        if (isBomb) {
                            this.activeBombs.push({
                                id: bombId,
                                x: gridX,
                                y: gridY
                            });
                        }
                    }
                }
            });
        });

        if (isBomb && this.onBombPlaced) {
            this.onBombPlaced(bombId);
        }

        // Lock flash: remember which cells this piece just filled.
        if (this.fx) {
            const cells = [];
            matrix.forEach((row, y) => row.forEach((v, x) => {
                if (v && this.pos.y + y >= 0) cells.push({ x: this.pos.x + x, y: this.pos.y + y });
            }));
            this.fx.lockCells = { cells, start: performance.now() };
        }

        // Color Buster: detect target color, remove, gravity. Returns metadata.
        this.lastBusterResult = isBuster
            ? this.executeColorBuster(busterPositions)
            : null;

        this.gridChanged = true;
    }

    // Color Buster: find most-touched color, remove all of it, apply gravity.
    // Returns { busted: boolean, removed: number, color: string|null }.
    executeColorBuster(busterPositions) {
        const touchedColors = {};
        const directions = [[-1, 0], [1, 0], [0, -1], [0, 1], [0, 0]];

        busterPositions.forEach(pos => {
            directions.forEach(([dy, dx]) => {
                const checkY = pos.y + dy;
                const checkX = pos.x + dx;
                if (checkY >= 0 && checkY < ROWS && checkX >= 0 && checkX < COLS) {
                    const pieceType = this.grid[checkY][checkX];
                    if (pieceType && pieceType !== 'G' && pieceType !== 'BOMB' && pieceType !== 'B' && pieceType !== 'BUSTER') {
                        const hexColor = COLORS[pieceType];
                        if (hexColor) {
                            touchedColors[hexColor] = (touchedColors[hexColor] || 0) + 1;
                        }
                    }
                }
            });
        });

        const targetHexColor = pickBusterColor(touchedColors);
        if (!targetHexColor) {
            // Fizzle: no neighbors. Caller (BattleManager) will refund the cost.
            return { busted: false, removed: 0, color: null };
        }

        let removedCount = 0;
        let particlesSpawned = 0;
        const PARTICLE_CAP = 20;

        for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
                const pieceType = this.grid[y][x];
                if (pieceType && COLORS[pieceType] === targetHexColor) {
                    if (particlesSpawned < PARTICLE_CAP) {
                        this.spawnBlockEffect(x * BLOCK_SIZE, y * BLOCK_SIZE, targetHexColor, 2);
                        particlesSpawned++;
                    }
                    this.grid[y][x] = 0;
                    removedCount++;
                }
            }
        }

        this.applyGravity();

        if (window.arcade) {
            window.arcade.createFloatingText(`🌈 BUSTED ${removedCount}!`,
                window.innerWidth * 0.5, window.innerHeight * 0.4, targetHexColor);
        }

        return { busted: true, removed: removedCount, color: targetHexColor };
    }

    // Apply gravity after Color Buster removes blocks
    applyGravity() {
        // Track BOMB cell relocations so activeBombs stays in sync — otherwise
        // a bomb that drops here keeps stale (x, y) and breaks per-bomb timer
        // lookup, defuse detection, and detonation grid cleanup.
        const bombMoves = [];

        for (let x = 0; x < COLS; x++) {
            // Collect non-empty cells with their origin y so we can map moves.
            const cells = [];
            for (let y = ROWS - 1; y >= 0; y--) {
                if (this.grid[y][x] !== 0) {
                    cells.push({ type: this.grid[y][x], fromY: y });
                    this.grid[y][x] = 0;
                }
            }

            // Place blocks back from bottom, filling in gaps
            let placeY = ROWS - 1;
            for (const cell of cells) {
                this.grid[placeY][x] = cell.type;
                if (cell.type === 'BOMB' && placeY !== cell.fromY) {
                    bombMoves.push({ x, fromY: cell.fromY, toY: placeY });
                }
                placeY--;
            }
        }

        for (const m of bombMoves) {
            const bomb = this.activeBombs.find(b => b.x === m.x && b.y === m.fromY);
            if (bomb) bomb.y = m.toY;
        }
    }

    // Timer Mine Bomb Methods - the BattleManager owns the (pausable) timer
    // and may set bombSecondsProvider to delegate the displayed countdown.
    // bombId is optional; if given returns that bomb's remaining time.
    getBombTimeRemaining(bombId) {
        if (this.activeBombs.length === 0) return null;
        if (typeof this.bombSecondsProvider === 'function') {
            return this.bombSecondsProvider(bombId);
        }
        return null;
    }

    checkBombsCleared(clearedRows) {
        // Find which individual bomb IDs had blocks in the cleared rows.
        const defusedIds = new Set();
        for (const bomb of this.activeBombs) {
            if (clearedRows.includes(bomb.y)) {
                defusedIds.add(bomb.id);
            }
        }

        if (defusedIds.size === 0) return []; // No bombs cleared

        // For each defused bomb, remove ALL of its blocks from the grid
        // (a 2x2 bomb might only have 1 row cleared — defuse the whole bomb).
        const defusedBombs = this.activeBombs.filter(b => defusedIds.has(b.id));
        for (const b of defusedBombs) {
            if (b.y >= 0 && b.y < this.grid.length && this.grid[b.y][b.x] === 'BOMB') {
                this.grid[b.y][b.x] = 0;
            }
        }

        this.gridChanged = true;

        // Remove only the defused bombs from tracking.
        this.activeBombs = this.activeBombs.filter(b => !defusedIds.has(b.id));
        return Array.from(defusedIds); // Return defused bomb IDs
    }

    updateBombPositions(clearedRows) {
        // After lines are cleared, bombs above cleared rows shift down
        this.activeBombs.forEach(bomb => {
            const rowsBelowCleared = clearedRows.filter(r => r > bomb.y).length;
            bomb.y += rowsBelowCleared;
        });
    }

    // Legacy: detonate ALL bombs at once.
    detonateBombs() {
        let detonatedCount = 0;
        for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
                if (this.grid[y][x] === 'BOMB') {
                    this.grid[y][x] = 0;
                    this.spawnBlockEffect(x * BLOCK_SIZE, y * BLOCK_SIZE, '#ff00ff', 4);
                    detonatedCount++;
                }
            }
        }
        this.activeBombs = [];
        return detonatedCount > 0 ? 1 : 0;
    }

    // Per-bomb detonation: only detonate the bomb with the given ID.
    detonateBombById(bombId) {
        const blocks = this.activeBombs.filter(b => b.id === bombId);
        let detonatedCount = 0;
        for (const b of blocks) {
            if (b.y >= 0 && b.y < ROWS && b.x >= 0 && b.x < COLS && this.grid[b.y][b.x] === 'BOMB') {
                this.grid[b.y][b.x] = 0;
                this.spawnBlockEffect(b.x * BLOCK_SIZE, b.y * BLOCK_SIZE, '#ff00ff', 4);
                detonatedCount++;
            }
        }
        if (detonatedCount > 0) {
            this.gridChanged = true;
        }
        this.activeBombs = this.activeBombs.filter(b => b.id !== bombId);
        return detonatedCount;
    }

    spawnBlockEffect(x, y, color, intensity) {
        if (this.headless) return;
        // Intensity 1: Dissolve (Fade out in place)
        // Intensity 2: Crumble (Break into chunks, gravity)
        // Intensity 3: Shatter (High velocity debris)
        // Intensity 4: Explosion (Bright, fast, sparkle)

        if (intensity === 1) {
            this.particles.push({
                x: x, y: y,
                vx: 0, vy: -0.5,
                life: 1.0, decay: 0.016, // ~1 second at 60fps
                color: color,
                size: BLOCK_SIZE,
                type: 'particle', gravity: 0
            });
        } else if (intensity === 2) {
            // 4 Chunks - ~1 second
            for (let i = 0; i < 4; i++) {
                this.particles.push({
                    x: x + (i % 2) * 20,
                    y: y + Math.floor(i / 2) * 20,
                    vx: (Math.random() - 0.5) * 4,
                    vy: (Math.random() * -5) - 2,
                    life: 1.0, decay: 0.016, // ~1 second
                    color: color,
                    size: 18,
                    type: 'particle', gravity: 0.4
                });
            }
        } else if (intensity >= 3) {
            // Shatter (8-12 Chunks) - 1.2-1.5s for bigger clears
            const count = intensity === 3 ? 8 : 16;
            const speed = intensity === 3 ? 8 : 15;
            const lifespan = intensity >= 4 ? 1.5 : 1.2; // Tetris gets longer celebration
            for (let i = 0; i < count; i++) {
                this.particles.push({
                    x: x + BLOCK_SIZE / 2,
                    y: y + BLOCK_SIZE / 2,
                    vx: (Math.random() - 0.5) * speed,
                    vy: (Math.random() - 0.5) * speed,
                    life: lifespan, decay: 0.016 + Math.random() * 0.008, // ~1.2-1.5s
                    color: intensity >= 4 ? '#FFF' : color, // Flash white for Tetris
                    size: Math.random() * 10 + 5,
                    type: 'particle', gravity: intensity >= 4 ? 0.1 : 0.4
                });
            }
        }
    }

    clearLines() {
        let linesCleared = 0;
        let defusedBombIds = []; // Array of per-bomb IDs that were defused
        const rowsToClear = [];

        // 1. Identify Rows
        for (let y = ROWS - 1; y >= 0; y--) {
            if (this.grid[y].every(value => value !== 0)) {
                rowsToClear.push(y);
            }
        }

        // 2. Check if any bombs are in the cleared rows (defuse them!)
        if (rowsToClear.length > 0 && this.activeBombs.length > 0) {
            defusedBombIds = this.checkBombsCleared(rowsToClear);
        }

        // 3. Animate Rows
        const intensity = rowsToClear.length;
        if (intensity > 0) {
            rowsToClear.forEach(y => {
                for (let x = 0; x < COLS; x++) {
                    const type = this.grid[y][x];
                    if (type !== 0 && COLORS[type]) {
                        this.spawnBlockEffect(x * BLOCK_SIZE, y * BLOCK_SIZE, COLORS[type], intensity);
                    }
                }
            });

            // Special FX
            const cx = (COLS * BLOCK_SIZE) / 2;
            const cy = rowsToClear[0] * BLOCK_SIZE;
            if (intensity >= 4) this.spawnText("TETRIS!", cx - 100, cy, '#0DFF72');
            else if (intensity === 3) this.spawnText("TRIPLE", cx - 80, cy, '#F538FF');

            // Bomb defused message
            if (defusedBombIds.length > 0) {
                this.spawnText("DEFUSED!", cx - 80, cy + 40, '#0DFF72');
            }
        }

        // 4. Remove Rows (Safe Method: Filter + Replenish)
        const newGrid = this.grid.filter((row, index) => !rowsToClear.includes(index));

        // Add new empty rows at the top to match height
        while (newGrid.length < ROWS) {
            newGrid.unshift(Array(COLS).fill(0));
        }

        this.grid = newGrid;
        linesCleared = intensity;

        if (this.fx && rowsToClear.length > 0) {
            this.fx.clearRows = { rows: [...rowsToClear], start: performance.now() };
            // Locked cells that survived the clear slid down with the stack.
            if (this.fx.lockCells) {
                this.fx.lockCells.cells = this.fx.lockCells.cells
                    .filter(c => !rowsToClear.includes(c.y))
                    .map(c => ({ x: c.x, y: c.y + rowsToClear.filter(r => r > c.y).length }));
            }
        }

        // 5. Update bomb positions after rows shift
        if (rowsToClear.length > 0 && this.activeBombs.length > 0) {
            this.updateBombPositions(rowsToClear);
        }

        return { linesCleared, bombDefused: defusedBombIds.length > 0, defusedBombIds };
    }

    // Try to fall by one row. Returns { dropped: boolean }.
    // Lock decisions are driven externally via shouldLock() / lockPiece(),
    // so a drop blocked by the floor no longer auto-locks.
    drop() {
        this.pos.y++;
        if (this.collide()) {
            this.pos.y--;
            return { dropped: false };
        }
        // Falling counts as a non-rotation move for T-spin tracking,
        // and resets the lock-delay reset counter because the piece has descended.
        this.lastMoveWasRotation = false;
        this.lockResetsUsed = 0;
        return { dropped: true };
    }

    // Merge current piece, clear lines, spawn next. Used both by hardDrop
    // and by main.js when the lock-delay timer expires.
    lockPiece() {
        this.merge();
        const busterResult = this.lastBusterResult;
        const result = this.clearLines();
        this.spawnPiece();
        return { ...result, busterResult, locked: true };
    }

    // Hard drop bypasses lock delay - falls all the way and locks immediately.
    // Returns the lock result with `cellsDropped` for scoring.
    hardDrop() {
        const fromY = this.pos.y;
        let cellsDropped = 0;
        while (!this.collide()) {
            this.pos.y++;
            cellsDropped++;
        }
        this.pos.y--;
        cellsDropped--; // last increment was the colliding step

        // A T-spin only counts if the piece didn't fall after its last
        // rotation; dropping rows first makes the last move a drop.
        const tSpinKind = cellsDropped > 0 ? null : this.isTSpin();

        // Hard-drop streak: per column, from where the piece was to where it lands.
        if (this.fx && cellsDropped > 0) {
            const matrix = this.getRotatedMatrix(this.currentPiece, this.rotation);
            const cols = new Map();
            matrix.forEach((row, y) => row.forEach((v, x) => {
                if (!v) return;
                const gx = this.pos.x + x;
                const top = Math.min(cols.has(gx) ? cols.get(gx) : Infinity, y);
                cols.set(gx, top);
            }));
            this.fx.dropTrail = {
                cols: [...cols.entries()].map(([x, dy]) => ({ x, fromY: fromY + dy, toY: this.pos.y + dy })),
                color: this.currentPiece === 'BUSTER' ? '#ffffff' : (COLORS[this.currentPiece] || '#ffffff'),
                start: performance.now(),
            };
        }
        this.lastMoveWasRotation = false;
        const result = this.lockPiece();
        result.cellsDropped = Math.max(0, cellsDropped);
        result.wasHardDrop = true;
        result.tSpinKind = tSpinKind;
        return result;
    }

    // Returns true if the hold happened.
    hold() {
        if (!this.canHold) return false;

        // BOMB, BUSTER, and LIGHTNING_I pieces cannot be held.
        // Bombs need time-pressure; busters need positional commitment;
        // Lightning I-pieces were paid for with lines — holding them
        // would let the player bank free I-pieces indefinitely.
        if (this.currentPiece === 'BOMB' || this.currentPiece === 'BUSTER' || this.currentPiece === 'LIGHTNING_I') return false;

        if (this.holdPiece) {
            const temp = this.currentPiece;
            this.currentPiece = this.holdPiece;
            this.holdPiece = temp;
            // Match the spawn-buffer y so the swapped piece also rises into view.
            this.pos = { x: Math.floor(COLS / 2) - 2, y: -1 };
            this.rotation = 0;
            this.lastMoveWasRotation = false;
            this.groundedAtMs = null;
            this.lockResetsUsed = 0;

            // Restore busterShape if swapping a BUSTER back from hold.
            if (this.currentPiece === 'BUSTER' && !this.busterShape) {
                this.busterShape = BUSTER_SHAPES[Math.floor(this.rng() * BUSTER_SHAPES.length)];
            } else if (this.currentPiece !== 'BUSTER') {
                this.busterShape = null;
            }
        } else {
            this.holdPiece = this.currentPiece;
            this.spawnPiece();
        }
        this.canHold = false;
        this.renderHold();
        return true;
    }

    // Draw a piece preview centred in a slot (uses the filled cells' bounding
    // box, so I and O pieces sit in the middle instead of hugging a corner).
    _drawPreview(ctx, type, slotX, slotY, slotW, slotH, cell, { alpha = 1, rainbow = false } = {}) {
        const isBuster = type && type.startsWith && type.startsWith('BUSTER_');
        const shape = isBuster ? type.substring(7) : (type === 'BUSTER' ? 'T' : type);
        const matrix = PIECES[shape];
        if (!matrix) return;
        let minX = 99, maxX = -1, minY = 99, maxY = -1;
        matrix.forEach((row, y) => row.forEach((v, x) => {
            if (!v) return;
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }));
        const w = (maxX - minX + 1) * cell;
        const h = (maxY - minY + 1) * cell;
        const ox = slotX + Math.round((slotW - w) / 2) - minX * cell;
        const oy = slotY + Math.round((slotH - h) / 2) - minY * cell;
        ctx.save();
        ctx.globalAlpha = alpha;
        matrix.forEach((row, y) => row.forEach((v, x) => {
            if (!v) return;
            let color = COLORS[type] || COLORS[shape] || COLORS.I;
            if (rainbow || isBuster || type === 'BUSTER') {
                color = `hsl(${(Date.now() / 10 + x * 30 + y * 30) % 360}, 100%, 60%)`;
            }
            this.drawBeveledCube(ctx, ox + x * cell, oy + y * cell, cell - 2, color);
        }));
        ctx.restore();
    }

    renderNext() {
        if (!this.nextCanvas) return;
        const ctx = this.nextCanvas.getContext('2d');
        if (!ctx) return;
        const W = this.nextCanvas.width, H = this.nextCanvas.height;
        ctx.clearRect(0, 0, W, H);
        const slotH = H / 3;
        this.nextPieces.slice(0, 3).forEach((type, i) => {
            // The very next piece is drawn a touch larger and brighter.
            const cell = i === 0 ? 22 : 18;
            this._drawPreview(ctx, type, 0, i * slotH, W, slotH, cell, { alpha: i === 0 ? 1 : 0.8 });
        });
    }

    renderHold() {
        if (!this.holdCanvas) return;
        const ctx = this.holdCanvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, this.holdCanvas.width, this.holdCanvas.height);
        if (!this.holdPiece) return;
        // Greyed out while hold is spent for the current piece.
        this._drawPreview(ctx, this.holdPiece, 0, 0, this.holdCanvas.width, this.holdCanvas.height, 22,
            { alpha: this.canHold ? 1 : 0.3 });
    }

    // Shared beveled-cube renderer. Works for any base color (hex, hsl)
    // because the highlight/shadow are rgba overlays that don't need to know
    // the source color space. Used by both the main board (BLOCK_SIZE) and
    // the NEXT/HOLD previews (smaller size).
    drawBeveledCube(ctx, px, py, size, baseColor) {
        const sprite = getCubeSprite(size, baseColor);
        if (sprite) ctx.drawImage(sprite, px, py);
        else paintBeveledCube(ctx, px, py, size, baseColor);
    }

    drawBlock(ctx, x, y, type) {
        const px = x * BLOCK_SIZE;
        const py = y * BLOCK_SIZE;

        // BUSTER: rainbow cube. Uses the bevel renderer with a time-cycling hue.
        if (type === 'BUSTER') {
            const hue = (Date.now() / 10) % 360;
            this.drawBeveledCube(ctx, px, py, BLOCK_SIZE, `hsl(${hue}, 100%, 55%)`);
            ctx.font = '20px Arial';
            ctx.fillText('🌈', px + 8, py + 26);
            return;
        }

        // BOMB: red-tinted cube + emoji + countdown.
        if (type === 'BOMB' || type === 'B') {
            // Each grid cell maps to exactly one bomb in activeBombs; pass its
            // id so the displayed countdown matches that specific bomb instead
            // of falling back to the soonest-expiring one.
            const owner = this.activeBombs.find(b => b.x === x && b.y === y);
            const timeRemaining = this.getBombTimeRemaining(owner ? owner.id : undefined);
            const isUrgent = timeRemaining !== null && timeRemaining <= 2;
            const pulsing = isUrgent && Math.floor(Date.now() / 200) % 2 === 0;
            const baseColor = pulsing ? '#ff3030' : COLORS['BOMB'];
            this.drawBeveledCube(ctx, px, py, BLOCK_SIZE, baseColor);

            ctx.font = '24px Arial';
            ctx.fillText('💣', px + 6, py + 28);

            if (timeRemaining !== null) {
                ctx.font = 'bold 14px Arial';
                ctx.fillStyle = isUrgent ? '#ff3030' : '#fff';
                ctx.strokeStyle = '#000';
                ctx.lineWidth = 2;
                ctx.strokeText(timeRemaining + 's', px + 24, py + 12);
                ctx.fillText(timeRemaining + 's', px + 24, py + 12);
            }
            return;
        }

        // Garbage block: muted slate, but still beveled so the playfield reads
        // as cubes even where the opponent has buried you.
        if (type === 'G') {
            this.drawBeveledCube(ctx, px, py, BLOCK_SIZE, '#555a66');
            return;
        }

        // Regular tetromino
        this.drawBeveledCube(ctx, px, py, BLOCK_SIZE, COLORS[type] || '#ff00ff');
    }

    render() {
        if (!this.ctx) return;
        const now = performance.now();
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this._drawBoardBackdrop(this.ctx);

        // Safety: Ensure grid exists
        if (!this.grid || this.grid.length === 0) return;

        // Draw Grid
        this.grid.forEach((row, y) => {
            const grey = this._koGrey(y, now);
            row.forEach((value, x) => {
                if (value === 0) return;
                if (grey) this.drawBeveledCube(this.ctx, x * BLOCK_SIZE, y * BLOCK_SIZE, BLOCK_SIZE, '#4a4e5c');
                else this.drawBlock(this.ctx, x, y, value);
            });
        });

        // After a knock-out there's no live piece worth drawing.
        if (this.fx && this.fx.ko) {
            this._drawBoardFx(this.ctx, now);
            this.updateEffects();
            this.drawEffects();
            return;
        }

        // Safety: Need a valid piece to draw ghost/piece
        if (!this.currentPiece || (!PIECES[this.currentPiece] && this.currentPiece !== 'BUSTER')) return;

        // Draw Ghost (skipped when settings disable it)
        const ghostY = this.pos.y;

        try {
            // Clone pos to avoid mutation side-effects during crash calculation
            const originalY = this.pos.y;

            while (!this.collide()) {
                this.pos.y++;
            }
            const finalGhostY = this.pos.y - 1;
            this.pos.y = originalY; // Restore

            const matrix = this.getRotatedMatrix(this.currentPiece, this.rotation);

            if (this.showGhost && finalGhostY > this.pos.y) {
                matrix.forEach((row, y) => {
                    row.forEach((value, x) => {
                        if (value !== 0) this._drawGhostCell(this.ctx, this.pos.x + x, finalGhostY + y, this.currentPiece);
                    });
                });
            }

            // Draw Current Piece
            matrix.forEach((row, y) => {
                row.forEach((value, x) => {
                    if (value !== 0) this.drawBlock(this.ctx, this.pos.x + x, this.pos.y + y, this.currentPiece);
                });
            });

            // BUSTER Target Color Preview - show which color will be removed
            if (this.currentPiece === 'BUSTER') {
                const targetColor = this.getBusterTargetColor(finalGhostY);
                if (targetColor) {
                    this.highlightTargetColor(targetColor);
                }
            }
        } catch (e) {
            console.warn("Render error:", e);
            // Restore pos if crash
            this.pos.y = ghostY;
        }

        // Render Effects
        this._drawBoardFx(this.ctx, now);
        this.updateEffects();
        this.drawEffects();
    }

    /** Start the knock-out animation: the stack greys out bottom-up, then crumbles. */
    startKoEffect() {
        if (!this.fx || this.fx.ko) return;
        this.fx.ko = { start: performance.now(), crumbled: false };
    }

    // Cached faint grid + subtle vertical vignette, redrawn only on resize.
    _drawBoardBackdrop(ctx) {
        const w = this.canvas.width, h = this.canvas.height;
        if (!this._backdrop || this._backdrop.width !== w || this._backdrop.height !== h) {
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            const g = c.getContext('2d');
            if (g) {
                const bg = g.createLinearGradient(0, 0, 0, h);
                bg.addColorStop(0, '#05050c');
                bg.addColorStop(1, '#0c0c1c');
                g.fillStyle = bg;
                g.fillRect(0, 0, w, h);
                g.strokeStyle = 'rgba(120, 160, 255, 0.07)';
                g.lineWidth = 1;
                g.beginPath();
                for (let x = 1; x < COLS; x++) { g.moveTo(x * BLOCK_SIZE + 0.5, 0); g.lineTo(x * BLOCK_SIZE + 0.5, h); }
                for (let y = 1; y < ROWS; y++) { g.moveTo(0, y * BLOCK_SIZE + 0.5); g.lineTo(w, y * BLOCK_SIZE + 0.5); }
                g.stroke();
            }
            this._backdrop = c;
        }
        try { ctx.drawImage(this._backdrop, 0, 0); } catch (e) { /* headless */ }
    }

    // Ghost piece: hollow outline in the piece colour with a faint fill.
    _drawGhostCell(ctx, x, y, type) {
        const color = type === 'BUSTER' ? '#ffffff' : (COLORS[type] || '#ffffff');
        const px = x * BLOCK_SIZE, py = y * BLOCK_SIZE;
        ctx.save();
        ctx.globalAlpha = 0.14;
        ctx.fillStyle = color;
        ctx.fillRect(px + 2, py + 2, BLOCK_SIZE - 4, BLOCK_SIZE - 4);
        ctx.globalAlpha = 0.75;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 3, py + 3, BLOCK_SIZE - 6, BLOCK_SIZE - 6);
        ctx.restore();
    }

    // Render-only effects layered over the board.
    _drawBoardFx(ctx, now) {
        const fx = this.fx;
        if (!fx) return;
        const W = COLS * BLOCK_SIZE;

        if (fx.dropTrail) {
            const t = (now - fx.dropTrail.start) / 180;
            if (t >= 1) fx.dropTrail = null;
            else {
                ctx.save();
                for (const c of fx.dropTrail.cols) {
                    const y0 = Math.max(0, c.fromY) * BLOCK_SIZE;
                    const y1 = c.toY * BLOCK_SIZE;
                    if (y1 <= y0) continue;
                    const g = ctx.createLinearGradient(0, y0, 0, y1);
                    g.addColorStop(0, 'rgba(255,255,255,0)');
                    g.addColorStop(1, fx.dropTrail.color);
                    ctx.globalAlpha = 0.45 * (1 - t);
                    ctx.fillStyle = g;
                    ctx.fillRect(c.x * BLOCK_SIZE + 6, y0, BLOCK_SIZE - 12, y1 - y0);
                }
                ctx.restore();
            }
        }

        if (fx.lockCells) {
            const t = (now - fx.lockCells.start) / 160;
            if (t >= 1) fx.lockCells = null;
            else {
                ctx.save();
                ctx.globalAlpha = 0.55 * (1 - t);
                ctx.fillStyle = '#ffffff';
                for (const c of fx.lockCells.cells) ctx.fillRect(c.x * BLOCK_SIZE, c.y * BLOCK_SIZE, BLOCK_SIZE, BLOCK_SIZE);
                ctx.restore();
            }
        }

        if (fx.clearRows) {
            const t = (now - fx.clearRows.start) / 260;
            if (t >= 1) fx.clearRows = null;
            else {
                // Bright bar that pinches toward the centre as it fades.
                const big = fx.clearRows.rows.length >= 4;
                ctx.save();
                for (const r of fx.clearRows.rows) {
                    const w = W * (1 - t * t);
                    ctx.globalAlpha = 0.9 * (1 - t);
                    ctx.fillStyle = big ? '#FFF6B0' : '#ffffff';
                    ctx.fillRect((W - w) / 2, r * BLOCK_SIZE + 4, w, BLOCK_SIZE - 8);
                    ctx.globalAlpha = 0.35 * (1 - t);
                    ctx.fillRect(0, r * BLOCK_SIZE, W, BLOCK_SIZE);
                }
                ctx.restore();
            }
        }

        if (fx.ko) {
            const elapsed = now - fx.ko.start;
            if (!fx.ko.crumbled && elapsed > 750) {
                fx.ko.crumbled = true;
                for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
                    if (this.grid[y] && this.grid[y][x] !== 0 && Math.random() < 0.35) {
                        this.spawnBlockEffect(x * BLOCK_SIZE, y * BLOCK_SIZE, '#8a8fa0', 2);
                    }
                }
            }
            if (fx.ko.crumbled) {
                ctx.save();
                ctx.globalAlpha = Math.min(0.55, (elapsed - 750) / 900);
                ctx.fillStyle = '#000';
                ctx.fillRect(0, 0, W, ROWS * BLOCK_SIZE);
                ctx.restore();
            }
        }
    }

    // Colour for a cell, accounting for the knock-out grey wave.
    _koGrey(y, now) {
        const ko = this.fx && this.fx.ko;
        if (!ko) return false;
        const wave = ((now - ko.start) / 700) * ROWS; // rows covered so far, bottom-up
        return (ROWS - 1 - y) < wave;
    }

    // Calculate which color the BUSTER would target at the given Y position
    getBusterTargetColor(ghostY) {
        const matrix = this.getRotatedMatrix(this.currentPiece, this.rotation);
        const touchedColors = {}; // Map hex color to count
        const directions = [[-1, 0], [1, 0], [0, -1], [0, 1], [0, 0]];

        matrix.forEach((row, y) => {
            row.forEach((value, x) => {
                if (value !== 0) {
                    const gridY = ghostY + y;
                    const gridX = this.pos.x + x;

                    directions.forEach(([dy, dx]) => {
                        const checkY = gridY + dy;
                        const checkX = gridX + dx;

                        if (checkY >= 0 && checkY < ROWS && checkX >= 0 && checkX < COLS) {
                            const pieceType = this.grid[checkY][checkX];
                            if (pieceType && pieceType !== 0 && pieceType !== 'G' && pieceType !== 'BOMB' && pieceType !== 'B' && pieceType !== 'BUSTER') {
                                const hexColor = COLORS[pieceType];
                                if (hexColor) {
                                    touchedColors[hexColor] = (touchedColors[hexColor] || 0) + 1;
                                }
                            }
                        }
                    });
                }
            });
        });

        return pickBusterColor(touchedColors);
    }

    // Highlight all blocks of the target hex color with a pulsing indicator (no shadowBlur for performance)
    highlightTargetColor(targetHexColor) {
        const hue = (Date.now() / 10) % 360;

        for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
                const pieceType = this.grid[y][x];
                if (pieceType && COLORS[pieceType] === targetHexColor) {
                    // Draw pulsing border around target blocks (no shadow for performance)
                    this.ctx.strokeStyle = `hsl(${hue}, 100%, 70%)`;
                    this.ctx.lineWidth = 3;
                    this.ctx.strokeRect(x * BLOCK_SIZE + 2, y * BLOCK_SIZE + 2, BLOCK_SIZE - 4, BLOCK_SIZE - 4);

                    // Draw X indicator
                    this.ctx.font = 'bold 16px Arial';
                    this.ctx.fillStyle = '#ff0000';
                    this.ctx.fillText('✕', x * BLOCK_SIZE + 12, y * BLOCK_SIZE + 26);
                }
            }
        }

        // Draw target color indicator at top of screen
        this.ctx.fillStyle = targetHexColor;
        this.ctx.fillRect(COLS * BLOCK_SIZE / 2 - 30, 10, 60, 30);
        this.ctx.strokeStyle = `hsl(${hue}, 100%, 60%)`;
        this.ctx.lineWidth = 3;
        this.ctx.strokeRect(COLS * BLOCK_SIZE / 2 - 30, 10, 60, 30);
        this.ctx.font = 'bold 12px Arial';
        this.ctx.fillStyle = '#000';
        this.ctx.fillText('TARGET', COLS * BLOCK_SIZE / 2 - 24, 30);
    }

    // --- VFX System ---

    spawnParticles(x, y, amount, color, type = 'square') {
        if (this.headless) return;
        for (let i = 0; i < amount; i++) {
            this.particles.push({
                x: x + (Math.random() - 0.5) * (type === 'row' ? COLS * BLOCK_SIZE : BLOCK_SIZE),
                y: y + (Math.random() - 0.5) * BLOCK_SIZE,
                vx: (Math.random() - 0.5) * 10,
                vy: (Math.random() - 0.5) * 10,
                life: 1.0,
                decay: 0.02 + Math.random() * 0.03,
                color: color || '#fff',
                size: Math.random() * 5 + 3,
                type: 'particle',
                gravity: 0.2
            });
        }
    }

    spawnText(text, x, y, color = '#fff') {
        if (this.headless) return;
        // Research-based timing: 2.5-3s for fast-paced games
        const isTetris = text.includes('TETRIS');
        this.particles.push({
            x: x,
            y: y,
            vx: 0,
            vy: -0.5, // Float up moderately
            life: isTetris ? 3.0 : 2.5, // Tetris gets slightly longer (2.5-3s)
            decay: 0.016, // ~2.5-3 seconds at 60fps
            text: text,
            color: color,
            type: 'text',
            size: isTetris ? 55 : 45 // Tetris slightly larger
        });
    }

    // Particle speeds and decay rates are tuned per 60 Hz frame; scale by the
    // real frame time so 120/144 Hz screens don't run effects twice as fast.
    updateEffects() {
        const now = performance.now();
        const dt = this._lastFxTime ? Math.min((now - this._lastFxTime) / (1000 / 60), 3) : 1;
        this._lastFxTime = now;
        if (this.particles.length === 0) return;
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.life -= p.decay * dt;

            if (p.life <= 0) {
                this.particles.splice(i, 1);
                continue;
            }

            p.x += p.vx * dt;
            p.y += p.vy * dt;

            if (p.type === 'particle') {
                p.vy += p.gravity * dt;
            }
        }
    }

    drawEffects() {
        if (this.particles.length === 0) return;
        this.ctx.save();
        this.particles.forEach(p => {
            // Some effects start with life > 1 to linger longer; the canvas
            // ignores alpha outside [0, 1] (keeping the previous value).
            this.ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
            this.ctx.fillStyle = p.color;

            if (p.type === 'text') {
                this.ctx.font = `bold ${p.size}px "Press Start 2P", Arial`;
                this.ctx.strokeStyle = 'black';
                this.ctx.lineWidth = 4;
                this.ctx.strokeText(p.text, p.x, p.y);
                this.ctx.fillText(p.text, p.x, p.y);
            } else {
                this.ctx.fillRect(p.x, p.y, p.size, p.size);
            }
        });
        this.ctx.restore();
    }
}
