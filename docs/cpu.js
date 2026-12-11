// CPU opponent. Implements the same interface main.js uses for the P2P
// handler (sendAttack, listenToMatch, setPause, ...), so a CPU match runs
// through exactly the same code paths as an online match: the bot "sends"
// its board state, attacks and bombs as if over the wire.
//
// The bot plays its own TetrisEngine + BattleManager with the same seed as
// the player (identical piece order), picks placements with a classic
// board-evaluation heuristic, and animates its moves step by step so you
// can watch it play.

import { TetrisEngine, COLS, ROWS, ROTATED_PIECES } from './tetris.js';
import { BattleManager } from './battle.js';
import { HOST_USER_ID, GUEST_USER_ID, ALL_CLEAR_BONUS } from './config.js';

export const CPU_LEVELS = {
    easy:   { label: 'EASY',   thinkMs: 650, stepMs: 110, mistakeRate: 0.35, powerUps: [] },
    medium: { label: 'MEDIUM', thinkMs: 380, stepMs: 65,  mistakeRate: 0.10, powerUps: ['shield'] },
    hard:   { label: 'HARD',   thinkMs: 190, stepMs: 35,  mistakeRate: 0,    powerUps: ['shield', 'bomb'] },
    insane: { label: 'INSANE', thinkMs: 60,  stepMs: 12,  mistakeRate: 0,    powerUps: ['shield', 'bomb', 'lightning'] },
};

const RECORD_KEY = 'tetris_life_cpu_records';
const ROLE_KEY = 'tetris_life_last_role';

// --- Pure placement search (exported for tests) ---

// Shared, read-only rotation table from the engine.
function matrixFor(type, rotation, busterShape = null) {
    const base = type === 'BUSTER' ? (busterShape || 'T') : type;
    return (ROTATED_PIECES[base] || ROTATED_PIECES.I)[rotation];
}

const EMPTY_ROW = Object.freeze(new Array(COLS).fill(0));

function collides(grid, m, px, py) {
    for (let y = 0; y < m.length; y++) {
        for (let x = 0; x < m[y].length; x++) {
            if (!m[y][x]) continue;
            const gx = px + x, gy = py + y;
            if (gx < 0 || gx >= COLS || gy >= ROWS) return true;
            if (gy >= 0 && grid[gy][gx] !== 0) return true;
        }
    }
    return false;
}

function rotationsFor(type) {
    if (type === 'O' || type === 'BOMB') return [0];
    if (type === 'I' || type === 'LIGHTNING_I' || type === 'S' || type === 'Z') return [0, 1];
    return [0, 1, 2, 3];
}

/** Score a board: higher is better. Weights after Yiyuan Lee's tuned set,
 *  plus a battle bias toward multi-line clears and against high stacks. */
export function evaluateBoard(grid, linesCleared) {
    const heights = new Array(COLS).fill(0);
    let holes = 0;
    for (let x = 0; x < COLS; x++) {
        let seenBlock = false;
        for (let y = 0; y < ROWS; y++) {
            if (grid[y][x] !== 0) {
                if (!seenBlock) { heights[x] = ROWS - y; seenBlock = true; }
            } else if (seenBlock) {
                holes++;
            }
        }
    }
    let aggregate = 0, bumpiness = 0, maxH = 0;
    for (let x = 0; x < COLS; x++) {
        aggregate += heights[x];
        maxH = Math.max(maxH, heights[x]);
        if (x > 0) bumpiness += Math.abs(heights[x] - heights[x - 1]);
    }
    const danger = maxH > ROWS - 6 ? (maxH - (ROWS - 6)) * 3 : 0;
    const clearBonus = [0, 0.6, 1.4, 2.6, 6][linesCleared] || 0;
    return -0.510066 * aggregate
        + 0.760666 * linesCleared
        - 0.35663 * holes
        - 0.184483 * bumpiness
        + clearBonus
        - danger;
}

/**
 * Find placements for one piece on a grid. Returns candidates sorted best
 * first: { rotation, x, y, linesCleared, score }.
 */
export function findPlacements(grid, type, busterShape = null) {
    const out = [];
    // Simulate each lock on a scratch copy of the board: place the cells,
    // score the board with full rows removed, then take the cells back out.
    // (Copying the whole grid per candidate made ~100 copies per piece.)
    const g = grid.map(r => [...r]);
    const cell = type === 'BUSTER' ? 0 : type;
    const placed = [];
    for (const rotation of rotationsFor(type)) {
        const m = matrixFor(type, rotation, busterShape);
        for (let x = -3; x < COLS; x++) {
            if (collides(g, m, x, -2)) continue;
            let y = -2;
            while (!collides(g, m, x, y + 1)) y++;
            let overTop = false;
            placed.length = 0;
            for (let dy = 0; dy < m.length && !overTop; dy++) {
                for (let dx = 0; dx < m[dy].length; dx++) {
                    if (!m[dy][dx]) continue;
                    if (y + dy < 0) { overTop = true; break; }
                    placed.push(y + dy, x + dx);
                }
            }
            if (overTop) continue;
            for (let i = 0; i < placed.length; i += 2) g[placed[i]][placed[i + 1]] = cell;
            const kept = [];
            for (let r = 0; r < ROWS; r++) {
                if (!g[r].every(c => c !== 0)) kept.push(g[r]);
            }
            const linesCleared = ROWS - kept.length;
            while (kept.length < ROWS) kept.unshift(EMPTY_ROW);
            out.push({ rotation, x, y, linesCleared, score: evaluateBoard(kept, linesCleared) });
            for (let i = 0; i < placed.length; i += 2) g[placed[i]][placed[i + 1]] = 0;
        }
    }
    out.sort((a, b) => b.score - a.score);
    return out;
}

// --- Records (per difficulty, kept apart from the online W/L record) ---

export function loadCpuRecords() {
    try { return JSON.parse(localStorage.getItem(RECORD_KEY)) || {}; }
    catch (e) { return {}; }
}
function saveCpuRecords(r) {
    try { localStorage.setItem(RECORD_KEY, JSON.stringify(r)); } catch (e) { /* private mode */ }
}

/** Which of the two players this browser usually is (remembered from P2P). */
export function lastKnownRole() {
    try { return localStorage.getItem(ROLE_KEY) === GUEST_USER_ID ? GUEST_USER_ID : HOST_USER_ID; }
    catch (e) { return HOST_USER_ID; }
}
export function rememberRole(userId) {
    try { localStorage.setItem(ROLE_KEY, userId); } catch (e) { /* ignore */ }
}

// --- The opponent ---

export class CpuOpponent {
    constructor(levelKey = 'medium', localUserId = lastKnownRole()) {
        this.isCpu = true;
        this.levelKey = CPU_LEVELS[levelKey] ? levelKey : 'medium';
        this.level = CPU_LEVELS[this.levelKey];
        this.userId = localUserId;
        this.opponentId = localUserId === HOST_USER_ID ? GUEST_USER_ID : HOST_USER_ID;
        this.isHost = true;       // we own match settings, like a host
        this.connected = false;   // keeps the guest-only settings lock off
        this.callbacks = {};
        this.paused = false;
        this.running = false;
        this._timer = null;

        const records = loadCpuRecords();
        const rec = records[this.levelKey] || { wins: 0, losses: 0, pb: 0 };
        this.stats = { name: `CPU-${this.level.label}`, ...rec };
    }

    // ---- Interface used by main.js ----
    async initPlayer() { return this.stats; }
    setOnline() {}
    sendStats() {}
    sendMatchSettings() {}
    setReady() {}
    clearReadyForPlayer() {}
    setRematch() {}
    destroy() { this.stop(); this.callbacks = {}; }

    listenToMatch(cb)       { this.callbacks.onMatch = cb;  return () => { this.callbacks.onMatch = null; }; }
    listenToAttacks(cb)     { this.callbacks.onAttack = cb; return () => { this.callbacks.onAttack = null; }; }
    listenToBombs(cb)       { this.callbacks.onBomb = cb;   return () => { this.callbacks.onBomb = null; }; }
    listenToPause(cb) {
        this.callbacks.onPause = cb;
        cb({ paused: false, pausedBy: null, pausedAt: null, canUnpause: true });
        return () => { this.callbacks.onPause = null; };
    }
    listenToMatchStart()    { return () => {}; }
    listenToOnline()        { return () => {}; }
    listenToReadyStatus()   { return () => {}; }
    listenToOpponentStats() { return () => {}; }
    listenToMatchSettings() { return () => {}; }
    listenToRematch()       { return () => {}; }
    listenToDisconnect()    { return () => {}; }
    listenToLinkHealth()    { return () => {}; }

    setPause(paused) {
        this.paused = paused;
        if (!paused) this._resyncTimers();
        if (this.callbacks.onPause) {
            this.callbacks.onPause({ paused, pausedBy: paused ? this.userId : null, pausedAt: paused ? Date.now() : null, canUnpause: true });
        }
    }

    // Player's outgoing attacks land on the bot.
    async sendAttack(_to, lines) {
        if (this.running && this.battle) this.battle.receiveGarbage(lines);
    }
    async sendBomb() {
        if (this.running && this.battle) this.battle.receiveBomb();
    }
    // Player state: only the game-over flag matters to the bot.
    async sendGameState(_grid, _ko, _garbage, activePiece) {
        if (activePiece && activePiece.game_over === true && this.running) {
            this.koCount++;
            this.stop();
            this._emit(true);
        }
    }

    recordWin()  { this._record('wins'); }
    recordLoss() { this._record('losses'); }
    resetStats() { this.stats.wins = 0; this.stats.losses = 0; this._persist(); }
    async updatePB(score) {
        if (score > (this.stats.pb || 0)) { this.stats.pb = score; this._persist(); }
    }
    _record(key) { this.stats[key] = (this.stats[key] || 0) + 1; this._persist(); }
    _persist() {
        const all = loadCpuRecords();
        all[this.levelKey] = { wins: this.stats.wins, losses: this.stats.losses, pb: this.stats.pb || 0 };
        saveCpuRecords(all);
    }

    /** Called by main.js on every countdown. `botPrefix` is the HUD side. */
    startMatch(startAt, seed, botPrefix) {
        this.stop();
        this.koCount = this.koCount || 0;
        this.score = 0;
        this.paused = false;
        this.engine = new TetrisEngine(document.createElement('canvas'), null, null, seed);
        this.engine.headless = true; // nobody draws the bot's own engine
        this.battle = new BattleManager(this.engine, botPrefix === 'p1');
        this.battle.setupBombDetonation();
        this.plan = null;
        this.running = true;
        this._emit(true);

        const begin = () => {
            if (!this.running) return;
            this._nextPieceAt = Date.now() + this.level.thinkMs;
            this._loop();
        };
        this._startTimeout = setTimeout(begin, Math.max(0, startAt - Date.now()));
    }

    stop() {
        this.running = false;
        clearTimeout(this._timer);
        clearTimeout(this._startTimeout);
    }

    // ---- Bot brain ----

    _loop() {
        if (!this.running) return;
        if (!this.paused) {
            this.battle.updateBombs();
            this.battle.updateDoT();
            if (this.engine.gridChanged) { this.engine.gridChanged = false; this._emit(true); }
            this._step();
        }
        this._timer = setTimeout(() => this._loop(), this.level.stepMs);
    }

    _resyncTimers() {
        if (!this.battle) return;
        this.battle.resyncTimers();
        this._nextPieceAt = Date.now() + this.level.thinkMs;
    }

    _step() {
        const eng = this.engine;
        if (!this.plan) {
            if (Date.now() < this._nextPieceAt) return;
            this._maybeUsePowerUp();
            this.plan = this._choosePlan();
            return;
        }
        const p = this.plan;

        if (p.useHold) {
            p.useHold = false;
            eng.hold();
            this._emit(false);
            // Re-plan for the piece we swapped in.
            this.plan = this._choosePlan(true);
            return;
        }
        if (eng.rotation !== p.rotation && p.rotateTries < 4) {
            p.rotateTries++;
            const diff = (p.rotation - eng.rotation + 4) % 4;
            if (diff === 2 && eng.rotate180) eng.rotate180();
            else eng.rotate(diff === 3 ? -1 : 1);
            this._emit(false);
            return;
        }
        if (eng.pos.x !== p.x && p.moveTries < COLS + 4) {
            p.moveTries++;
            const dx = Math.sign(p.x - eng.pos.x);
            eng.pos.x += dx;
            if (eng.collide()) { eng.pos.x -= dx; p.moveTries = COLS + 4; }
            this._emit(false);
            return;
        }
        this._lock();
    }

    _choosePlan(afterHold = false) {
        const eng = this.engine;
        const options = [{ useHold: false, type: eng.currentPiece, buster: eng.busterShape }];
        const holdable = !['BOMB', 'BUSTER', 'LIGHTNING_I'].includes(eng.currentPiece);
        if (!afterHold && eng.canHold && holdable && this.levelKey !== 'easy') {
            const swapIn = eng.holdPiece || eng.nextPieces[0];
            if (swapIn && !String(swapIn).startsWith('BUSTER') && swapIn !== 'BOMB') {
                options.push({ useHold: true, type: swapIn, buster: null });
            }
        }
        let best = null;
        for (const opt of options) {
            const cands = findPlacements(eng.grid, opt.type, opt.buster);
            if (!cands.length) continue;
            let pick = cands[0];
            if (this.level.mistakeRate && Math.random() < this.level.mistakeRate) {
                pick = cands[Math.min(cands.length - 1, 1 + Math.floor(Math.random() * 5))];
            }
            if (!best || pick.score > best.score) best = { ...pick, useHold: opt.useHold };
        }
        if (!best) best = { rotation: 0, x: eng.pos.x, useHold: false };
        return { ...best, rotateTries: 0, moveTries: 0 };
    }

    _maybeUsePowerUp() {
        const b = this.battle;
        const allowed = this.level.powerUps;
        if (!allowed.length || Math.random() > 0.5) return;
        if (allowed.includes('shield') && !b.shieldActive && b.totalLinesCleared >= b.SHIELD_COST + 4) {
            b.usePowerUp('shield');
        } else if (allowed.includes('bomb') && b.totalLinesCleared >= b.BOMB_COST + 2) {
            if (b.usePowerUp('twin') === 'sendBomb') {
                if (window.arcade) {
                    const x = b.isPlayer1 ? window.innerWidth * 0.35 : window.innerWidth * 0.65;
                    window.arcade.createFloatingText('💣 CPU BOMB!', x, window.innerHeight * 0.4, '#ff00ff');
                }
                if (this.callbacks.onBomb) this.callbacks.onBomb();
            }
        } else if (allowed.includes('lightning') && b.totalLinesCleared >= b.LIGHTNING_COST + 6) {
            b.usePowerUp('rush');
        }
    }

    _lock() {
        const eng = this.engine;
        const b = this.battle;
        const startY = eng.pos.y;
        while (!eng.collide()) eng.pos.y++;
        eng.pos.y--;
        const dropped = Math.max(0, eng.pos.y - startY);
        const result = eng.lockPiece();
        eng.particles.length = 0; // nobody renders the bot's engine

        const lines = result.linesCleared;
        this.score += 25 + dropped * 2 + (lines >= 4 ? 800 + (lines - 4) * 200 : [0, 100, 300, 500][lines]);
        if (lines > 0) { this._clearSeq = (this._clearSeq || 0) + 1; this._lastClearLines = lines; }
        if (result.linesCleared > 0) b.onLineClear(result.linesCleared);
        if (result.bombDefused && result.defusedBombIds) {
            b._bombTimers = b._bombTimers.filter(bt => !result.defusedBombIds.includes(bt.id));
        }

        // Same rules as the player's handleLock: a fizzled buster refunds,
        // a productive one keeps the combo alive without sending attack.
        if (result.busterResult && !result.busterResult.busted) b.refundColorBuster();
        let attack = 0;
        if (!(result.busterResult && result.busterResult.busted)) {
            attack = b.calculateAttack(result.linesCleared, null);
        }
        if (result.linesCleared > 0 && eng.grid.every(r => r.every(c => c === 0))) attack += ALL_CLEAR_BONUS;
        const sent = b.counterAttack(attack);
        if (sent > 0) {
            b.linesSent += sent;
            if (this.callbacks.onAttack) this.callbacks.onAttack(sent, null);
        }

        this.plan = null;
        this._nextPieceAt = Date.now() + this.level.thinkMs;

        if (eng.gameOver) {
            this.stop();
            this._emit(true, true);
            return;
        }
        this._emit(true);
    }

    // Shape the bot's state exactly like a P2P 'gameState' message.
    _emit(withGrid, gameOver = false) {
        if (!this.callbacks.onMatch || !this.engine) return;
        const eng = this.engine;
        const b = this.battle;
        const activePiece = gameOver ? { game_over: true } : {
            type: eng.currentPiece === 'BUSTER' ? 'BUSTER' : eng.currentPiece,
            pos: { ...eng.pos },
            rotation: eng.rotation,
            score: this.score,
            linesSent: b.linesSent,
            combo: b.combo,
            backToBack: b.backToBack,
            linesBank: b.totalLinesCleared,
            busterShape: eng.busterShape,
            clearSeq: this._clearSeq || 0,
            clearLines: this._lastClearLines || 0,
        };
        const payload = {
            grid: withGrid ? eng.grid.map(r => [...r]) : null,
            ko: this.koCount || 0,
            garbage: b.pendingGarbage,
            activePiece,
            nextPieces: eng.nextPieces.slice(0, 3),
            holdPiece: eng.holdPiece,
        };
        this.callbacks.onMatch({ [this.opponentId]: payload });
    }
}

