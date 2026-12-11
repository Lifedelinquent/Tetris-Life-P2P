import { test } from 'node:test';
import assert from 'node:assert/strict';
import './setup.mjs';
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const { P2PHandler } = await import('../docs/p2p.js');

// Two handlers wired back to back, delivering messages synchronously.
function pair() {
    const host = new P2PHandler('ROOM', true);
    const guest = new P2PHandler('ROOM', false);
    host.userId = 'Lifedelinquent'; host.opponentId = 'ChronoKoala';
    guest.userId = 'ChronoKoala';   guest.opponentId = 'Lifedelinquent';
    host.conn = { open: true, send: (m) => guest.handleMessage(m) };
    guest.conn = { open: true, send: (m) => host.handleMessage(m) };
    return { host, guest };
}

test('attacks are delivered regardless of the sender clock, and repeats are dropped', () => {
    const { host, guest } = pair();
    const got = [];
    guest.listenToAttacks((lines) => got.push(lines));
    const realNow = Date.now;
    try {
        Date.now = () => realNow() - 60000; // host clock a minute behind
        host.sendAttack('ChronoKoala', 2);
        host.sendAttack('ChronoKoala', 3); // same millisecond is fine too
    } finally {
        Date.now = realNow;
    }
    assert.deepEqual(got, [2, 3]);
    guest.handleMessage({ type: 'attack', payload: { to: 'ChronoKoala', lines: 9, seq: 1 } });
    assert.deepEqual(got, [2, 3], 'a replayed seq is ignored');
});

test('match start uses a relative delay, so clock skew does not matter', () => {
    const { host, guest } = pair();
    let guestStart = null;
    guest.listenToMatchStart((t) => { guestStart = t; });
    host.listenToMatchStart(() => {});
    const inFlight = [];
    host.conn.send = (m) => inFlight.push(m); // deliver on the guest's clock
    const realNow = Date.now;
    try {
        Date.now = () => realNow() - 30000; // host clock 30 s behind
        host.triggerMatchStart();
    } finally {
        Date.now = realNow;
    }
    inFlight.forEach((m) => guest.handleMessage(m));
    assert.ok(guestStart !== null, 'start was not dropped');
    const inMs = guestStart - Date.now();
    assert.ok(inMs > 2500 && inMs <= 3000, `guest counts down ~3 s (got ${inMs})`);
});

for (const firstClick of ['host', 'guest']) {
    test(`rematch starts when the ${firstClick} clicks first, and again on the next rematch`, () => {
        const { host, guest } = pair();
        let starts = 0;
        guest.listenToMatchStart(() => starts++);
        host.listenToMatchStart(() => starts++);
        const click = (side) => {
            side.setRematch(true);
            const stop = side.listenToRematch(side.opponentId, (both) => {
                if (!both) return;
                if (side === host) host.triggerMatchStart();
                queueMicrotask(() => stop && stop());
            });
        };
        const order = firstClick === 'host' ? [host, guest] : [guest, host];
        click(order[0]); click(order[1]);
        assert.equal(starts, 2, 'both sides started');

        // Second rematch: a single click must not restart on stale flags.
        click(order[0]);
        assert.equal(starts, 2);
        click(order[1]);
        assert.equal(starts, 4);
    });
}

test('game state sends plain objects and previews only when they change', () => {
    const { host, guest } = pair();
    const got = [];
    guest.listenToMatch((data) => got.push(data.Lifedelinquent));
    const grid = [[0, 'T'], [0, 0]];
    host.sendGameState(grid, 0, 0, { type: 'T' }, ['I', 'O', 'S', 'Z'], null);
    host.sendGameState(null, 0, 0, { type: 'T' }, ['I', 'O', 'S', 'Z'], null);
    host.sendGameState(null, 0, 0, { type: 'T' }, ['O', 'S', 'Z', 'L'], 'I');
    assert.deepEqual(got[0].grid, grid, 'grid is an array, not a JSON string');
    assert.deepEqual(got[0].nextPieces, ['I', 'O', 'S']);
    assert.equal('nextPieces' in got[1], false);
    assert.equal('holdPiece' in got[1], false);
    assert.deepEqual(got[2].nextPieces, ['O', 'S', 'Z']);
    assert.equal(got[2].holdPiece, 'I');

    host.triggerMatchStart(); // new match: previews are sent again
    host.sendGameState(null, 0, 0, { type: 'T' }, ['O', 'S', 'Z', 'L'], 'I');
    assert.deepEqual(got[3].nextPieces, ['O', 'S', 'Z']);
});
