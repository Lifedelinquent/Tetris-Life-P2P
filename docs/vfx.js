// Visual effects: screen shake, white flash, and power-up activation
// animations. Everything here is pure DOM manipulation - no game state -
// so this module is fully self-contained.

// --- Screen shake ---
// Re-trigger a CSS keyframe by removing the class, forcing reflow, then
// re-adding. Without the reflow the browser dedupes the add/remove and the
// animation doesn't restart.
function shakeElement(el, intensity = 'light') {
    if (!el) return;
    el.classList.remove('shake-light', 'shake-heavy');
    void el.offsetWidth;
    el.classList.add(intensity === 'heavy' ? 'shake-heavy' : 'shake-light');
}

// Shake one player's split. side = 'p1' | 'p2'.
export function shakeSide(side, intensity = 'light') {
    shakeElement(document.querySelector(`.${side}-split`), intensity);
}

// --- White flash ---
// Quick screen-wide flash for big plays. `kind` tints the flash so the
// player can read the type of payoff at a glance:
//   'tetris'    yellow
//   'tspin'     gold
//   'allclear'  cyan
//   default     white
const FLASH_COLORS = {
    tetris:   '#FFE138',
    tspin:    '#FFD700',
    allclear: '#0DC2FF',
    bomb:     '#FF3B7A',
};
export function flashScreen(kind = 'default') {
    const flash = document.getElementById('flash-overlay');
    if (!flash) return;
    flash.style.background = FLASH_COLORS[kind] || '#fff';
    flash.classList.add('flash');
    // Back-to-back flashes restart the timer instead of an earlier one
    // cutting the newer flash short.
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => flash.classList.remove('flash'), 70);
}
let flashTimer = 0;

// --- Power-up activation effects ---
// Each effect attaches a self-cleaning DOM element inside a player's
// .main-board-container, removed after its CSS animation duration.

function _boardEl(side) {
    return document.querySelector(`.${side}-split .main-board-container`);
}

export function playShieldFX(side) {
    const board = _boardEl(side);
    if (!board) return;
    const ring = document.createElement('div');
    ring.className = 'fx-shield-ring';
    board.appendChild(ring);
    setTimeout(() => ring.remove(), 700);
}

export function playShieldBlockedFX(side) {
    const board = _boardEl(side);
    if (!board) return;
    const flash = document.createElement('div');
    flash.className = 'fx-shield-blocked';
    board.appendChild(flash);
    setTimeout(() => flash.remove(), 550);
}

// Generate a zigzag SVG path string from top to bottom of a 100x100 viewBox.
// Each segment kicks left/right by a random offset so every bolt looks unique.
function _zigzagPath() {
    const segments = 6 + Math.floor(Math.random() * 3);
    const stepY = 100 / segments;
    let x = 50 + (Math.random() * 30 - 15);
    let path = `M ${x.toFixed(1)} 0`;
    for (let i = 1; i <= segments; i++) {
        x = Math.max(8, Math.min(92, x + (Math.random() * 40 - 20)));
        path += ` L ${x.toFixed(1)} ${(i * stepY).toFixed(1)}`;
    }
    return path;
}

export function playLightningFX(side) {
    const board = _boardEl(side);
    if (!board) return;
    // Three bolts at 30/55/80% width, staggered. Each is its own SVG so the
    // jagged path animates cleanly via stroke-dashoffset.
    [30, 55, 80].forEach((leftPct, i) => {
        const wrap = document.createElement('div');
        wrap.className = 'fx-lightning-bolt';
        wrap.style.left = `${leftPct}%`;
        wrap.style.transform = 'translateX(-50%)';
        wrap.style.animationDelay = `${i * 80}ms`;

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.setAttribute('preserveAspectRatio', 'none');
        // Outer halo (wider, soft yellow)
        const halo = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        halo.setAttribute('d', _zigzagPath());
        halo.setAttribute('class', 'fx-bolt-halo');
        // Inner core (sharp white)
        const core = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        core.setAttribute('d', halo.getAttribute('d'));
        core.setAttribute('class', 'fx-bolt-core');
        svg.appendChild(halo);
        svg.appendChild(core);
        wrap.appendChild(svg);
        board.appendChild(wrap);
        setTimeout(() => wrap.remove(), 600 + i * 80);
    });
}

export function playBombFlyFX(senderSide) {
    const senderBoard = _boardEl(senderSide);
    const oppSide = senderSide === 'p1' ? 'p2' : 'p1';
    const oppBoard = _boardEl(oppSide);
    if (!senderBoard || !oppBoard) return;

    const sr = senderBoard.getBoundingClientRect();
    const or = oppBoard.getBoundingClientRect();

    const x0 = sr.left + sr.width / 2, y0 = sr.top + sr.height / 2;
    const x1 = or.left + or.width / 2, y1 = or.top + or.height / 2;

    const wrap = document.createElement('div');
    wrap.className = 'fx-bomb-flying-wrap';
    const inner = document.createElement('div');
    inner.className = 'fx-bomb-flying';
    inner.textContent = '💣';
    wrap.appendChild(inner);
    const place = (x, y) => { wrap.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`; };
    place(x0, y0);
    document.body.appendChild(wrap);

    // Fly with transform only, and work out the position from the easing
    // instead of measuring the element (which forced a layout every 30ms).
    // Sparkle trail: a tiny pink particle at the bomb's position every
    // ~30ms; each fades and floats slightly upward.
    const FLIGHT_MS = 750;
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const start = performance.now();
    let lastSparkle = -Infinity;
    const step = (now) => {
        const t = Math.min(1, (now - start) / FLIGHT_MS);
        const k = ease(t);
        const x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k;
        place(x, y);
        if (now - start < 720 && now - lastSparkle >= 30) {
            lastSparkle = now;
            const sparkle = document.createElement('div');
            sparkle.className = 'fx-bomb-sparkle';
            sparkle.style.left = `${x + (Math.random() * 30 - 15)}px`;
            sparkle.style.top  = `${y + (Math.random() * 30 - 15)}px`;
            document.body.appendChild(sparkle);
            setTimeout(() => sparkle.remove(), 600);
        }
        if (t < 1) requestAnimationFrame(step);
        else setTimeout(() => wrap.remove(), 100);
    };
    requestAnimationFrame(step);
}

export function playBusterFX(side) {
    const board = _boardEl(side);
    if (!board) return;
    // Three concentric rainbow waves staggered 100ms apart - the layered
    // shockwave reads much more powerful than a single ring.
    [0, 110, 220].forEach((delay, i) => {
        const wave = document.createElement('div');
        wave.className = 'fx-buster-wave';
        wave.style.animationDelay = `${delay}ms`;
        // Each successive ring is a touch fainter so the eye reads a falloff.
        wave.style.opacity = (1 - i * 0.18).toFixed(2);
        board.appendChild(wave);
        setTimeout(() => wave.remove(), 800 + delay);
    });

    // Center burst flash to mark the activation moment.
    const flash = document.createElement('div');
    flash.className = 'fx-buster-burst';
    board.appendChild(flash);
    setTimeout(() => flash.remove(), 350);
}

// --- Animated number counter ---
// Tweens an integer counter on a DOM element (easeOutCubic, 120-450ms).
// Cancels any in-flight tween on the same element so rapid updates feel
// smooth instead of fighting each other. `pop=true` adds a brief scale/glow.
const _numberTweens = {};
export function animateNumber(elId, newVal, opts = {}) {
    const el = document.getElementById(elId);
    if (!el) return;
    const oldVal = parseInt(el.dataset.target || el.textContent, 10) || 0;
    el.dataset.target = newVal;
    if (newVal === oldVal) return;

    if (_numberTweens[elId]) cancelAnimationFrame(_numberTweens[elId]);
    const start = performance.now();
    const delta = newVal - oldVal;
    const duration = Math.min(450, Math.max(120, Math.abs(delta) * 1.5));

    const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        el.textContent = Math.floor(oldVal + delta * eased);
        if (t < 1) {
            _numberTweens[elId] = requestAnimationFrame(step);
        } else {
            el.textContent = newVal;
            delete _numberTweens[elId];
        }
    };
    _numberTweens[elId] = requestAnimationFrame(step);

    if (opts.pop && delta >= 50) {
        el.classList.remove('score-pop');
        void el.offsetWidth;
        el.classList.add('score-pop');
    }
}

// --- Confetti burst for wins / new records ---
// A throwaway full-screen canvas: ~180 tumbling paper bits fired from two
// cannons at the bottom corners, gravity + drag, gone in ~3.5s.
const CONFETTI_COLORS = ['#FFD93D', '#FF3DF5', '#2EE6F0', '#3DFF7A', '#FF9A2E', '#B65CFF', '#ffffff'];

export function launchConfetti({ count = 180, duration = 3500 } = {}) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'confetti-canvas';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = window.innerWidth, H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const bits = [];
    for (let i = 0; i < count; i++) {
        const fromLeft = i % 2 === 0;
        const angle = (fromLeft ? -60 : -120) + (Math.random() - 0.5) * 40; // degrees, up and inward
        const speed = 9 + Math.random() * 11;
        bits.push({
            x: fromLeft ? W * 0.08 : W * 0.92,
            y: H + 10,
            vx: Math.cos(angle * Math.PI / 180) * speed,
            vy: Math.sin(angle * Math.PI / 180) * speed * (H / 700),
            w: 6 + Math.random() * 6,
            h: 3 + Math.random() * 4,
            rot: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 0.35,
            flip: Math.random() * Math.PI,
            vf: 0.1 + Math.random() * 0.2,
            color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
            delay: Math.random() * 350,
        });
    }

    const start = performance.now();
    let last = start;
    function frame(now) {
        const t = now - start;
        // Physics constants are per 60 Hz frame; scale by the real frame time.
        const dt = Math.min((now - last) / (1000 / 60), 3);
        last = now;
        const drag = Math.pow(0.985, dt);
        ctx.clearRect(0, 0, W, H);
        const fade = t > duration - 600 ? Math.max(0, (duration - t) / 600) : 1;
        for (const b of bits) {
            if (t < b.delay) continue;
            b.vy += 0.32 * dt;       // gravity
            b.vx *= drag;            // air drag
            b.vy *= drag;
            b.x += (b.vx + Math.sin((t + b.delay) / 260) * 0.6) * dt; // flutter
            b.y += b.vy * dt;
            b.rot += b.vr * dt;
            b.flip += b.vf * dt;
            ctx.save();
            ctx.globalAlpha = fade;
            ctx.translate(b.x, b.y);
            ctx.rotate(b.rot);
            ctx.scale(1, Math.cos(b.flip)); // paper tumbling
            ctx.fillStyle = b.color;
            ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
            ctx.restore();
        }
        if (t < duration) requestAnimationFrame(frame);
        else canvas.remove();
    }
    requestAnimationFrame(frame);
}
