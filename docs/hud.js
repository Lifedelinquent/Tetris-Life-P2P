// HUD updates: power-up button states, avatar swapping, lobby W/L
// records, and the end-of-match stats card. Pure functions - state is
// passed in by main.js so this module has no globals of its own.

import { HOST_USER_ID, GUEST_USER_ID } from './config.js';
import { settings } from './settings.js';
import { animateNumber } from './vfx.js';

// --- Power-up buttons: progress rings + ready state ---
//
// Each button carries a ring that fills toward its cost (bank / cost), so
// players can see how close they are to the next power-up, not just
// whether they can afford it. Styling lives in CSS; this only sets classes
// and the --pct custom property.

const POWERUPS = [
    { key: 'shield', id: 'shield-btn', costSetting: 'shieldCost' },
    { key: 'rush',   id: 'rush-btn',   costSetting: 'lightningCost' },
    { key: 'twin',   id: 'twin-btn',   costSetting: 'bombCost' },
    { key: 'buster', id: 'buster-btn', costSetting: 'colorBusterCost' },
];

/** Paint rings for one side from a bank value. Works for the opponent too. */
export function updatePowerUpRings(prefix, bank, { interactive = false, shieldArmed = false } = {}) {
    for (const def of POWERUPS) {
        const btn = document.getElementById(`${prefix}-${def.id}`);
        if (!btn) continue;
        const cost = Math.max(1, settings[def.costSetting] || 1);
        const pct = Math.min(100, Math.round((bank / cost) * 100));
        const ready = bank >= cost && !(def.key === 'shield' && shieldArmed);
        btn.style.setProperty('--pct', pct);
        btn.style.removeProperty('box-shadow');
        btn.style.removeProperty('animation');

        const wasReady = btn.classList.contains('ready');
        btn.classList.toggle('ready', ready);
        if (ready && !wasReady) {
            // One-shot pop when a power-up becomes affordable.
            btn.classList.remove('just-ready');
            void btn.offsetWidth;
            btn.classList.add('just-ready');
        }
        if (interactive) btn.disabled = !ready;
        if (def.key === 'shield') btn.classList.toggle('active', shieldArmed);
    }
}

export function updatePowerUpUI(battle, prefix) {
    if (!battle) return;
    updatePowerUpRings(prefix, battle.totalLinesCleared, {
        interactive: true,
        shieldArmed: !!battle.shieldActive,
    });
}

// --- Avatar mood swapping based on score lead ---

function _faceFor(diff) {
    if (diff >= 1000) return 'excited';
    if (diff >= 200)  return 'happy';
    if (diff <= -1000) return 'mad';
    if (diff <= -200)  return 'sad';
    return 'normal';
}

export function updateAvatar({ fb, p2, score }) {
    if (!p2 || typeof p2.score === 'undefined') return;
    if (fb.userId !== HOST_USER_ID && fb.userId !== GUEST_USER_ID) return;

    const isHost = fb.userId === HOST_USER_ID;
    const myDiff   = score      - p2.score;
    const oppDiff  = p2.score   - score;
    const lifeDiff   = isHost ? myDiff  : oppDiff;
    const chronoDiff = isHost ? oppDiff : myDiff;

    // Vs CPU only the human's face reacts; the bot keeps its robot avatar.
    const localPrefix = isHost ? 'p1' : 'p2';
    const skip = (prefix) => fb.isCpu && prefix !== localPrefix;

    const p1Avatar = document.getElementById('p1-avatar');
    if (p1Avatar && !skip('p1')) {
        // Brian uses "angry" instead of "mad" for the most-losing face
        const face = _faceFor(lifeDiff) === 'mad' ? 'angry' : _faceFor(lifeDiff);
        const path = `avatars/brian${face}.webp`;
        if (!p1Avatar.src.includes(path)) p1Avatar.src = path;
    }
    const p2Avatar = document.getElementById('p2-avatar');
    if (p2Avatar && !skip('p2')) {
        const path = `avatars/fernando${_faceFor(chronoDiff)}.webp`;
        if (!p2Avatar.src.includes(path)) p2Avatar.src = path;
    }
}

// --- Lobby W/L record displays ---

export function updateLobbyRecords(fb) {
    if (!fb) return;
    const myStats = fb.stats || { wins: 0, losses: 0 };
    const targetId = fb.isHost ? 'lobby-p1-record' : 'lobby-p2-record';
    const el = document.getElementById(targetId);
    if (el) el.innerText = `${myStats.wins || 0}W - ${myStats.losses || 0}L`;
}

export function updateOpponentRecord(fb, opponentStats) {
    if (!fb) return;
    const targetId = fb.isHost ? 'lobby-p2-record' : 'lobby-p1-record';
    const el = document.getElementById(targetId);
    if (el) el.innerText = `${opponentStats.wins}W - ${opponentStats.losses}L`;
}

// --- Match-end stats card ---

let statTweenTimers = [];

export function populateStatsCard({ battle, startTime, endTime = Date.now(), score, capMs = settings.matchDurationMs }) {
    const lines    = battle ? battle.linesClearedTotal : 0;
    const tetris   = battle ? battle.tetrises          : 0;
    const maxCombo = battle ? battle.maxCombo          : 0;
    const attack   = battle ? battle.linesSent         : 0;

    const elapsedMs = startTime
        ? Math.min(capMs, endTime - startTime)
        : 0;
    const elapsedSec = Math.floor(elapsedMs / 1000);
    const m = Math.floor(elapsedSec / 60);
    const s = elapsedSec % 60;
    const timeStr = `${m}:${s.toString().padStart(2, '0')}`;

    // APM = attack lines per minute. Floor at 1/60 minute so a near-instant
    // death doesn't divide by zero.
    const minutes = Math.max(1 / 60, elapsedMs / 60000);
    const apm = Math.round(attack / minutes);

    // Time string is set directly; numeric stats roll up via animateNumber.
    // Each gets its own start delay so the reveal flows top-to-bottom.
    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) {
            el.textContent = val;
            el.dataset.target = val;
        }
    };
    setText('stat-time', timeStr);

    // Reset numeric targets to 0 first so animateNumber tweens up from 0
    // every time the card opens (otherwise rematches would show old values).
    const resetNum = (id) => {
        const el = document.getElementById(id);
        if (el) { el.textContent = '0'; el.dataset.target = '0'; }
    };
    ['stat-lines', 'stat-tetrises', 'stat-max-combo', 'stat-attack', 'stat-apm', 'stat-score']
        .forEach(resetNum);

    // Stagger so the numbers appear to count up in sequence with the row reveals.
    // A card reopened quickly (fast rematch) cancels the old card's pending
    // tweens so they can't overwrite the new numbers.
    statTweenTimers.forEach(clearTimeout);
    statTweenTimers = [];
    const tween = (id, target, delay) => {
        statTweenTimers.push(setTimeout(() => animateNumber(id, target), delay));
    };
    tween('stat-lines',     lines,    50);
    tween('stat-tetrises',  tetris,  150);
    tween('stat-max-combo', maxCombo, 250);
    tween('stat-attack',    attack,   350);
    tween('stat-apm',       apm,      450);
    tween('stat-score',     score,    700);
}
