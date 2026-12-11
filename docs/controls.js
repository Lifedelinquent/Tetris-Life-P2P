// Input layer: DAS/ARR auto-repeat, action helpers, keyboard + gamepad.
// Returns a small API rather than mutating module-level state so this
// file has no globals. Pass dependencies in via createControls(deps).
//
// DAS / ARR / soft-drop / lock-delay timings are read live from the
// shared `settings` object so the settings panel can tune feel without
// a page reload.

import { MAX_LOCK_RESETS } from './config.js';
import { settings } from './settings.js';
import { animateNumber } from './vfx.js';

// Keyboard bindings. Power-up keys (S/R/E/Q) are handled separately.
const KEY_ACTIONS = {
    ArrowLeft:  'left',
    ArrowRight: 'right',
    ArrowDown:  'soft',
    ArrowUp:    'rotateCW',
    x:          'rotateCW',
    z:          'rotateCCW',
    Control:    'rotateCCW',
    a:          'rotate180',
    ' ':        'hardDrop',
    c:          'hold',
    Shift:      'hold',
};

const POWERUP_KEYS = { s: 'shield', r: 'rush', e: 'twin', q: 'buster' };

// Standard-mapping gamepad button indices.
const PAD = {
    A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7,
    SELECT: 8, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
};
const STICK_DEADZONE = 0.5;

export function createControls(deps) {
    const {
        arcade,
        getEngine,         // () => current TetrisEngine (p1) or null
        getBattle,         // () => current BattleManager or null
        isMatchActive,     // () => boolean
        isPaused,          // () => boolean
        getButtonPrefix,   // () => 'p1' | 'p2'
        getScoreId,        // () => 'p1-pb' | 'p2-pb' | ''
        addScore,          // (n) => void (main owns the score var)
        getScore,          // () => current score
        broadcast,         // () => broadcastIfNetworked()
        onLock,            // (result, tSpinKind) => void
        onGameOver,        // (toppedOut: boolean) => void
        onTogglePause,     // () => void (gamepad Start)
    } = deps;

    // Auto-repeating inputs. `down` = currently repeating; `sources` = which
    // physical inputs (keyboard, gamepad) are holding it, so releasing one
    // device doesn't cancel the other.
    const held = {
        left:  { down: false, nextFireAt: 0, sources: new Set() },
        right: { down: false, nextFireAt: 0, sources: new Set() },
        soft:  { down: false, nextFireAt: 0, sources: new Set() },
    };

    function clearHeldKeys() {
        for (const k in held) {
            held[k].down = false;
            held[k].nextFireAt = 0;
            held[k].sources.clear();
        }
    }

    const canAct = () => isMatchActive() && !isPaused() && !!getEngine();

    // --- Action helpers (called by keydown + auto-repeat tick) ---

    function actionMoveHorizontal(dx) {
        if (!canAct()) return false;
        const p1 = getEngine();
        p1.pos.x += dx;
        if (p1.collide()) {
            p1.pos.x -= dx; // revert into wall/block
            return false;
        }
        // Horizontal moves clear the rotation flag (T-spin requires the LAST
        // action before lock to be a rotation) and refresh lock delay.
        p1.lastMoveWasRotation = false;
        p1.tryLockDelayReset(performance.now(), MAX_LOCK_RESETS);
        if (arcade.playMove) arcade.playMove();
        broadcast();
        return true;
    }

    function actionRotate(dir) {
        if (!canAct()) return false;
        const p1 = getEngine();
        const rotated = dir === 2 ? p1.rotate180() : p1.rotate(dir);
        // A blocked rotation (O piece, wedged piece) changes nothing: no
        // sound, no lock-delay refresh, nothing to send.
        if (!rotated) return false;
        arcade.playRotate();
        p1.tryLockDelayReset(performance.now(), MAX_LOCK_RESETS);
        broadcast();
        return true;
    }

    function actionSoftDrop() {
        if (!canAct()) return false;
        const p1 = getEngine();
        const result = p1.drop();
        if (result.dropped) {
            // +1 point per soft-dropped cell - guideline scoring.
            addScore(1);
            const sid = getScoreId();
            if (sid) animateNumber(sid, getScore());
            broadcast();
        } else if (p1.groundedAtMs === null) {
            // Soft-drop landed the piece - start the lock timer immediately
            // instead of waiting up to a gravity tick to notice.
            p1.groundedAtMs = performance.now();
        }
        return result.dropped; // false once the piece is resting
    }

    function actionHardDrop() {
        if (!canAct()) return false;
        const p1 = getEngine();
        const result = p1.hardDrop();
        onLock(result, result.tSpinKind);
        if (p1.gameOver) onGameOver(true);
        return true;
    }

    function actionHold() {
        if (!canAct()) return false;
        const p1 = getEngine();
        if (!p1.hold()) return false; // hold already used, or piece can't be held
        if (arcade.playHold) arcade.playHold();
        broadcast();
        return true;
    }

    function usePowerUp(name) {
        if (!canAct()) return;
        // Delegate to the buttons so the visual handlers run too.
        const btn = document.getElementById(`${getButtonPrefix()}-${name}-btn`);
        if (btn) btn.click();
    }

    // --- Held-input bookkeeping (shared by keyboard + gamepad) ---

    function press(action, source) {
        const h = held[action];
        if (!h) return;
        const wasHeld = h.sources.size > 0;
        h.sources.add(source);
        if (wasHeld) return;

        if (action === 'left' || action === 'right') {
            // Last direction pressed wins; the other pauses until this releases.
            const other = action === 'left' ? 'right' : 'left';
            held[other].down = false;
            actionMoveHorizontal(action === 'left' ? -1 : 1);
            h.down = true;
            h.nextFireAt = performance.now() + settings.dasMs;
        } else if (action === 'soft') {
            actionSoftDrop();
            h.down = true;
            h.nextFireAt = performance.now() + settings.softDropMs;
        }
    }

    function release(action, source) {
        const h = held[action];
        if (!h) return;
        h.sources.delete(source);
        if (h.sources.size > 0) return;
        h.down = false;

        // If the opposite direction is still physically held, resume it
        // (with a fresh DAS charge) instead of leaving the piece stuck.
        if (action === 'left' || action === 'right') {
            const other = held[action === 'left' ? 'right' : 'left'];
            if (other.sources.size > 0 && !other.down) {
                other.down = true;
                other.nextFireAt = performance.now() + settings.dasMs;
            }
        }
    }

    function fire(action) {
        switch (action) {
            case 'rotateCW':  return actionRotate(1);
            case 'rotateCCW': return actionRotate(-1);
            case 'rotate180': return actionRotate(2);
            case 'hardDrop':  return actionHardDrop();
            case 'hold':      return actionHold();
        }
    }

    // --- Gamepad polling ---

    // Two button-state arrays per pad, swapped each poll (no per-frame
    // allocation). Polling starts only once the browser reports a pad.
    let padPrev = [];
    let padCur = [];
    let gamepadSeen = false;
    window.addEventListener('gamepadconnected', () => { gamepadSeen = true; });

    function pollGamepads() {
        if (!gamepadSeen || !navigator.getGamepads) return;
        const pads = navigator.getGamepads();
        for (let i = 0; i < pads.length; i++) {
            const pad = pads[i];
            if (!pad || !pad.connected) continue;
            const prev = padPrev[i] || (padPrev[i] = []);
            const now = padCur[i] || (padCur[i] = []);
            now.length = pad.buttons.length;
            for (let b = 0; b < pad.buttons.length; b++) now[b] = pad.buttons[b].pressed;
            const x = pad.axes[0] || 0;
            const y = pad.axes[1] || 0;
            // Fold the left stick into the d-pad slots.
            now[PAD.LEFT]  = now[PAD.LEFT]  || x < -STICK_DEADZONE;
            now[PAD.RIGHT] = now[PAD.RIGHT] || x >  STICK_DEADZONE;
            now[PAD.DOWN]  = now[PAD.DOWN]  || y >  STICK_DEADZONE;

            const pressed  = (b) => now[b] && !prev[b];
            const released = (b) => !now[b] && prev[b];
            const src = `pad${i}`;

            if (pressed(PAD.START) && onTogglePause) onTogglePause();

            for (const [btn, action] of [[PAD.LEFT, 'left'], [PAD.RIGHT, 'right'], [PAD.DOWN, 'soft']]) {
                if (pressed(btn)) press(action, src);
                if (released(btn)) release(action, src);
            }

            if (now[PAD.SELECT]) {
                // Select + face button = power-up.
                if (pressed(PAD.A)) usePowerUp('shield');
                if (pressed(PAD.B)) usePowerUp('rush');
                if (pressed(PAD.X)) usePowerUp('twin');
                if (pressed(PAD.Y)) usePowerUp('buster');
            } else {
                if (pressed(PAD.A)) fire('rotateCW');
                if (pressed(PAD.B)) fire('rotateCCW');
                if (pressed(PAD.X) || pressed(PAD.Y)) fire('rotate180');
            }
            if (pressed(PAD.UP)) fire('hardDrop');
            if (pressed(PAD.LB) || pressed(PAD.RB)) fire('hold');

            padPrev[i] = now; // swap buffers: this poll becomes "previous"
            padCur[i] = prev;
        }
    }

    // --- Auto-repeat tick (RAF, gated by match state) ---

    // Fire a held action on its repeat schedule. Steps are counted from the
    // schedule rather than once per frame, so a short interval keeps its
    // real speed on a 60 Hz screen, and an interval of 0 moves all the way
    // (to the wall, or to the floor) at once. `step` returns false when it
    // can't go further; then any backlog is dropped.
    const MAX_STEPS_PER_FRAME = 24; // more than the board is wide or tall
    function repeat(h, intervalMs, step, now) {
        if (!h.down || now < h.nextFireAt) return;
        for (let i = 0; i < MAX_STEPS_PER_FRAME; i++) {
            if (!step()) { h.nextFireAt = now + intervalMs; return; }
            if (intervalMs <= 0) continue;
            h.nextFireAt += intervalMs;
            if (now < h.nextFireAt) return;
        }
        h.nextFireAt = now + intervalMs; // long stall: don't carry a backlog
    }

    function inputTick() {
        pollGamepads();
        if (canAct()) {
            const now = performance.now();
            repeat(held.left, settings.arrMs, () => actionMoveHorizontal(-1), now);
            repeat(held.right, settings.arrMs, () => actionMoveHorizontal(1), now);
            repeat(held.soft, settings.softDropMs, actionSoftDrop, now);
        }
        requestAnimationFrame(inputTick);
    }

    // --- Key listeners ---

    function _actionForKey(e) {
        if (KEY_ACTIONS[e.key]) return KEY_ACTIONS[e.key];
        const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        return KEY_ACTIONS[lower] || null;
    }

    function onKeyDown(e) {
        // Don't steal keys from text inputs (room code, sliders).
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (!isMatchActive() || isPaused()) return;
        // We drive our own auto-repeat - ignore the OS-level keydown repeats.
        if (e.repeat) {
            if (_actionForKey(e)) e.preventDefault();
            return;
        }

        const lower = e.key.toLowerCase();
        if (POWERUP_KEYS[lower] && !e.ctrlKey && !e.metaKey) {
            usePowerUp(POWERUP_KEYS[lower]);
            return;
        }

        const action = _actionForKey(e);
        if (!action) return;
        e.preventDefault();
        if (held[action]) press(action, 'kb');
        else fire(action);
    }

    function onKeyUp(e) {
        const action = _actionForKey(e);
        if (action && held[action]) release(action, 'kb');
    }

    // --- Touch: on-screen pad + gestures on the player's own board ---

    function bindTouchPad(root) {
        if (!root) return;
        root.querySelectorAll('[data-action]').forEach(btn => {
            const action = btn.dataset.action;
            const src = `touch-${action}`;
            const down = (e) => {
                e.preventDefault();
                btn.classList.add('pressed');
                if (btn.setPointerCapture && e.pointerId !== undefined) {
                    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
                }
                if (navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate(8);
                if (action === 'pause') { if (onTogglePause) onTogglePause(); return; }
                if (held[action]) press(action, src);
                else fire(action);
            };
            const up = () => {
                btn.classList.remove('pressed');
                if (held[action]) release(action, src);
            };
            btn.addEventListener('pointerdown', down);
            btn.addEventListener('pointerup', up);
            btn.addEventListener('pointercancel', up);
            btn.addEventListener('lostpointercapture', up);
            btn.addEventListener('contextmenu', e => e.preventDefault());
        });
    }

    // Board gestures: drag sideways to move (one cell per cell-width
    // dragged), drag down to soft drop, flick down to hard drop, tap to
    // rotate (left third = counter-clockwise, rest = clockwise).
    function bindBoardGestures(canvases) {
        let g = null;
        const cellPx = (el) => el.clientWidth / 12;
        for (const el of canvases) {
            if (!el) continue;
            el.addEventListener('pointerdown', (e) => {
                if (e.pointerType === 'mouse') return;
                const eng = getEngine();
                if (!eng || eng.canvas !== el) return;
                e.preventDefault();
                g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, lastX: e.clientX, lastY: e.clientY, t0: performance.now(), moved: false, el };
                try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
            });
            el.addEventListener('pointermove', (e) => {
                if (!g || e.pointerId !== g.id || !canAct()) return;
                const step = cellPx(g.el);
                // A hidden or mid-layout canvas measures 0 wide; with a 0
                // step the loops below would never end and freeze the tab.
                if (!(step > 0)) return;
                while (e.clientX - g.lastX >= step) { actionMoveHorizontal(1);  g.lastX += step; g.moved = true; }
                while (g.lastX - e.clientX >= step) { actionMoveHorizontal(-1); g.lastX -= step; g.moved = true; }
                while (e.clientY - g.lastY >= step * 1.2) { actionSoftDrop(); g.lastY += step * 1.2; g.moved = true; }
            });
            const end = (e) => {
                if (!g || e.pointerId !== g.id) return;
                const dt = performance.now() - g.t0;
                const dx = e.clientX - g.x0;
                const dy = e.clientY - g.y0;
                const step = cellPx(g.el);
                if (!(step > 0)) { g = null; return; }
                if (dy > step * 2.5 && dy / Math.max(dt, 1) > 0.9 && Math.abs(dx) < dy) {
                    actionHardDrop();
                } else if (!g.moved && dt < 300 && Math.hypot(dx, dy) < step * 0.8) {
                    const rect = g.el.getBoundingClientRect();
                    actionRotate(e.clientX - rect.left < rect.width / 3 ? -1 : 1);
                }
                g = null;
            };
            el.addEventListener('pointerup', end);
            el.addEventListener('pointercancel', () => { g = null; });
        }
    }

    function attachListeners() {
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        // Window blur may swallow keyup; clear held state so we don't
        // auto-repeat into the void on return.
        window.addEventListener('blur', clearHeldKeys);
        requestAnimationFrame(inputTick);
    }

    return { clearHeldKeys, attachListeners, bindTouchPad, bindBoardGestures };
}
