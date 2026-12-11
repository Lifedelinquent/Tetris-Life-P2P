/**
 * P2P Handler for Tetris Life Battle
 * Uses PeerJS for WebRTC peer-to-peer connections
 */
import {
    HOST_USER_ID,
    GUEST_USER_ID,
    STORAGE_STATS_KEY,
} from './config.js';

export class P2PHandler {
    static STATS_KEY = STORAGE_STATS_KEY;
    static SILENCE_TIMEOUT_MS = 12000;
    static MAX_ROOM_ATTEMPTS = 5;

    constructor(roomCode = null, isHost = false) {
        this.roomCode = roomCode;
        this.isHost = isHost;
        this.userId = null;
        this.opponentId = null;
        this.peer = null;
        this.conn = null;
        this.callbacks = {};
        this.gameState = {};
        this.connected = false;
        this.opponentStats = null; // Opponent's win/loss record received via P2P

        // Deduplication: the sender stamps one-shot events (attack, bomb,
        // matchStart) with its own increasing sequence number. Wall-clock
        // timestamps can't be compared across two machines whose clocks differ.
        this._sendSeq = 0;
        this._lastRecvSeq = {};

        // Link health: heartbeat round-trip + last time we heard anything.
        this.latencyMs = null;
        this.lastHeardAt = 0;
        this._heartbeat = null;
        this._disconnectFired = false;

        // Stats persistence
        this.stats = this.loadStats();
    }

    // Shared PeerJS options (one STUN list for both roles).
    static peerOptions() {
        return {
            debug: 1, // Minimal logging
            config: {
                iceServers: [
                    { urls: 'stun:stun.l.google.com:19302' },
                    { urls: 'stun:stun1.l.google.com:19302' },
                    { urls: 'stun:stun2.l.google.com:19302' },
                    { urls: 'stun:stun.peerjs.com:3478' }
                ]
            }
        };
    }

    /** Shareable URL that auto-joins this room when opened. */
    inviteLink() {
        const url = new URL(window.location.href);
        url.search = '';
        url.hash = '';
        url.searchParams.set('room', this.roomCode);
        return url.toString();
    }

    // --- Connection Management ---

    /**
     * Generate a random 4-character room code
     */
    static generateRoomCode() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Avoid confusing chars like 0/O, 1/I
        let code = '';
        for (let i = 0; i < 4; i++) {
            code += chars[Math.floor(Math.random() * chars.length)];
        }
        return code;
    }

    /**
     * Create a room as host
     * @param {function} onReady - Called when peer is ready with room code
     * @param {function} onConnect - Called when opponent connects
     * @param {function} onError - Called on connection error
     */
    createRoom(onReady, onConnect, onError, attempt = 1) {
        this.isHost = true;
        this.roomCode = P2PHandler.generateRoomCode();
        this.userId = HOST_USER_ID;
        this.opponentId = GUEST_USER_ID;

        // Prefix room code to avoid collisions on PeerJS cloud
        const peerId = `tetris-life-${this.roomCode}`;

        this.peer = new Peer(peerId, P2PHandler.peerOptions());

        this.peer.on('open', () => {
            onReady(this.roomCode);
        });

        this.peer.on('connection', (conn) => {
            // One opponent per room: politely refuse late/extra joiners
            // instead of silently hijacking the live connection.
            if (this.conn && this.conn.open) {
                conn.on('open', () => {
                    conn.send({ type: 'roomFull', payload: {} });
                    setTimeout(() => conn.close(), 250);
                });
                return;
            }
            conn.on('open', () => {
                this.conn = conn;
                this.setupConnection(conn, onConnect);
            });
        });

        this._keepSignalingAlive();

        this.peer.on('error', (err) => {
            console.error('PeerJS error:', err);
            if (err.type === 'unavailable-id' && attempt < P2PHandler.MAX_ROOM_ATTEMPTS) {
                // Room code already taken, try another (a few times at most).
                this.peer.destroy();
                this.createRoom(onReady, onConnect, onError, attempt + 1);
            } else if (err.type === 'unavailable-id') {
                onError(new Error('Could not get a free room code. Try again.'));
            } else {
                onError(err);
            }
        });
    }

    /**
     * Join an existing room
     * @param {string} roomCode - 4-character room code
     * @param {function} onConnect - Called when connected to host
     * @param {function} onError - Called on connection error
     */
    joinRoom(roomCode, onConnect, onError) {
        this.isHost = false;
        this.roomCode = roomCode.toUpperCase();
        this.userId = GUEST_USER_ID;
        this.opponentId = HOST_USER_ID;

        const peerId = `tetris-life-${this.roomCode}-guest-${Date.now()}`;
        const hostId = `tetris-life-${this.roomCode}`;

        this.peer = new Peer(peerId, P2PHandler.peerOptions());

        // If the host never answers (stale code, NAT trouble) don't leave the
        // guest staring at "Connecting..." forever.
        clearTimeout(this._joinTimeout);
        const joinTimeout = this._joinTimeout = setTimeout(() => {
            if (!this.connected) onError(new Error('Could not reach the host. Check the code and try again.'));
        }, 15000);

        this.peer.on('open', () => {
            const conn = this.peer.connect(hostId, { reliable: true });

            conn.on('open', () => {
                clearTimeout(joinTimeout);
                this.conn = conn;
                this.setupConnection(conn, onConnect);
            });

            conn.on('error', (err) => {
                console.error('Connection error:', err);
                clearTimeout(joinTimeout);
                onError(err);
            });
        });

        this.peer.on('error', (err) => {
            console.error('PeerJS error:', err);
            clearTimeout(joinTimeout);
            if (err.type === 'peer-unavailable') {
                onError(new Error('Room not found. Check the code and try again.'));
            } else {
                onError(err);
            }
        });

        this._keepSignalingAlive();
    }

    // Losing the PeerJS signaling socket doesn't affect an open data channel,
    // but reconnecting keeps the room code claimed and lets errors surface.
    _keepSignalingAlive() {
        this.peer.on('disconnected', () => {
            if (this.peer && !this.peer.destroyed) {
                try { this.peer.reconnect(); } catch (e) { /* best effort */ }
            }
        });
    }

    /**
     * Setup data connection handlers
     */
    setupConnection(conn, onConnect) {
        this.connected = true;
        this.lastHeardAt = Date.now();
        this._lastRecvSeq = {}; // a new link means a new sender sequence

        conn.on('data', (data) => {
            this.lastHeardAt = Date.now();
            this.handleMessage(data);
        });

        conn.on('close', () => this._handleDisconnect('closed'));
        conn.on('error', (err) => {
            console.warn('Data channel error:', err);
            this._handleDisconnect('error');
        });

        // Heartbeat: measures round-trip latency for the HUD and notices
        // silent drops (network loss doesn't always fire 'close' promptly).
        clearInterval(this._heartbeat);
        this._heartbeat = setInterval(() => {
            if (!this.connected) return;
            this.send('ping', { t: performance.now() });
            const silentFor = Date.now() - this.lastHeardAt;
            if (this.callbacks.onLinkHealth) {
                this.callbacks.onLinkHealth({ latencyMs: this.latencyMs, silentForMs: silentFor });
            }
            // Closing a tab doesn't always fire 'close' (or deliver 'bye')
            // promptly, so prolonged silence counts as a disconnect. Pages
            // with live WebRTC are exempt from heavy background throttling,
            // so a hidden-but-alive opponent still pings every ~2s.
            if (silentFor > P2PHandler.SILENCE_TIMEOUT_MS) this._handleDisconnect('timeout');
        }, 2000);

        // Tell the opponent right away when this tab closes, instead of
        // making them wait for the transport to time out.
        this._onUnload = () => this.send('bye', {});
        window.addEventListener('pagehide', this._onUnload);
        window.addEventListener('beforeunload', this._onUnload);

        onConnect();
    }

    _handleDisconnect(reason) {
        if (this._disconnectFired) return;
        this._disconnectFired = true;
        this.connected = false;
        clearInterval(this._heartbeat);
        if (this.callbacks.onDisconnect) this.callbacks.onDisconnect(reason);
    }

    /** Register a callback for when the opponent leaves or the link dies. */
    listenToDisconnect(callback) {
        this.callbacks.onDisconnect = callback;
        if (this._disconnectFired) callback('closed');
        return () => { this.callbacks.onDisconnect = null; };
    }

    /** Periodic link-health updates: { latencyMs, silentForMs }. */
    listenToLinkHealth(callback) {
        this.callbacks.onLinkHealth = callback;
        return () => { this.callbacks.onLinkHealth = null; };
    }

    /**
     * Handle incoming P2P messages
     */
    handleMessage(data) {
        const { type, payload } = data;

        switch (type) {
            case 'gameState':
                this.handleGameState(payload);
                break;
            case 'attack':
                this.handleAttack(payload);
                break;
            case 'bomb':
                this.handleBomb(payload);
                break;
            case 'ready':
                this.handleReady(payload);
                break;
            case 'matchStart':
                this.handleMatchStart(payload);
                break;
            case 'pause':
                this.handlePause(payload);
                break;
            case 'rematch':
                this.handleRematch(payload);
                break;
            case 'online':
                this.handleOnline(payload);
                break;
            case 'stats':
                this.handleStats(payload);
                break;
            case 'matchSettings':
                this.handleMatchSettings(payload);
                break;
            case 'ping':
                this.send('pong', payload);
                break;
            case 'pong':
                if (payload && typeof payload.t === 'number') {
                    this.latencyMs = Math.max(0, Math.round(performance.now() - payload.t));
                }
                break;
            case 'bye':
                this._handleDisconnect('left');
                break;
            case 'roomFull':
                this._handleDisconnect('full');
                break;
        }
    }

    /**
     * Send a message to the peer
     */
    send(type, payload) {
        if (this.conn && this.conn.open) {
            this.conn.send({ type, payload });
        }
    }

    _nextSeq() {
        return ++this._sendSeq;
    }

    // True the first time a given event seq arrives; false for repeats.
    // Messages without a seq (an older build on the other side) pass through.
    _isFresh(kind, seq) {
        if (typeof seq !== 'number') return true;
        const last = this._lastRecvSeq[kind];
        if (last !== undefined && seq <= last) return false;
        this._lastRecvSeq[kind] = seq;
        return true;
    }

    // --- Game State Methods ---

    async initPlayer(name) {
        // Send online status to opponent
        this.send('online', { userId: this.userId, name });
        return this.stats;
    }

    async updatePB(score) {
        if (score > this.stats.pb) {
            this.stats.pb = score;
            this.saveStats();
        }
    }

    async recordWin() {
        this.stats.wins++;
        this.saveStats();
    }

    // Sent on every move, so keep it small: plain objects (PeerJS serializes
    // them; no JSON-in-JSON), and the next/hold previews only when they change.
    async sendGameState(grid, koCount, garbageQueue, activePiece, nextPieces = null, holdPiece = null) {
        const payload = {
            grid: grid || null,
            ko: koCount,
            garbage: garbageQueue,
            activePiece: activePiece,
        };
        if (nextPieces) {
            const next = nextPieces.slice(0, 3); // the preview shows three
            const key = next.join(',');
            if (key !== this._sentNextKey) { payload.nextPieces = next; this._sentNextKey = key; }
        }
        if (holdPiece !== this._sentHold) { payload.holdPiece = holdPiece; this._sentHold = holdPiece; }
        this.send('gameState', payload);
    }

    // A new match means a fresh opponent board: resend the previews.
    _resetSentPreviews() {
        this._sentNextKey = undefined;
        this._sentHold = undefined;
    }

    async sendAttack(opponentId, lines, effect = null) {
        this.send('attack', {
            from: this.userId,
            to: opponentId,
            lines: lines,
            effect: effect,
            seq: this._nextSeq()
        });
    }

    async sendBomb(opponentId) {
        this.send('bomb', {
            from: this.userId,
            to: opponentId,
            seq: this._nextSeq()
        });
    }

    // --- Listeners ---

    listenToBombs(callback) {
        this.callbacks.onBomb = callback;
        return () => { this.callbacks.onBomb = null; };
    }

    handleBomb(payload) {
        if (payload.to === this.userId && this._isFresh('bomb', payload.seq)) {
            if (this.callbacks.onBomb) this.callbacks.onBomb();
        }
    }

    listenToMatch(callback) {
        this.callbacks.onMatch = callback;
        return () => { this.callbacks.onMatch = null; };
    }

    handleGameState(payload) {
        if (this.callbacks.onMatch) this.callbacks.onMatch({ [this.opponentId]: payload });
    }

    listenToAttacks(callback) {
        this.callbacks.onAttack = callback;
        return () => { this.callbacks.onAttack = null; };
    }

    handleAttack(payload) {
        if (payload.to === this.userId && this._isFresh('attack', payload.seq)) {
            if (this.callbacks.onAttack) this.callbacks.onAttack(payload.lines, payload.effect);
        }
    }

    async setOnline() {
        this.send('online', { userId: this.userId, timestamp: Date.now() });
    }

    async setReady(userId) {
        this.gameState[`ready_${userId}`] = Date.now();
        this.send('ready', { userId, timestamp: Date.now() });

        // Update local UI immediately
        if (this.callbacks.onReadyStatus) {
            this.callbacks.onReadyStatus({
                lifeReady: !!this.gameState.ready_Lifedelinquent,
                chronoReady: !!this.gameState.ready_ChronoKoala
            });
        }

        this.checkBothReady();
    }

    async clearReady() {
        this.gameState.ready_Lifedelinquent = null;
        this.gameState.ready_ChronoKoala = null;
    }

    async clearReadyForPlayer(userId) {
        this.gameState[`ready_${userId}`] = null;
        this.send('ready', { userId, timestamp: null });

        // Update local UI immediately (same as setReady)
        if (this.callbacks.onReadyStatus) {
            this.callbacks.onReadyStatus({
                lifeReady: !!this.gameState.ready_Lifedelinquent,
                chronoReady: !!this.gameState.ready_ChronoKoala
            });
        }
    }

    listenToReadyStatus(callback) {
        this.callbacks.onReadyStatus = callback;
        // Immediately call with current state
        callback({
            lifeReady: !!this.gameState.ready_Lifedelinquent,
            chronoReady: !!this.gameState.ready_ChronoKoala
        });
        return () => { this.callbacks.onReadyStatus = null; };
    }

    handleReady(payload) {
        this.gameState[`ready_${payload.userId}`] = payload.timestamp;
        if (this.callbacks.onReadyStatus) {
            this.callbacks.onReadyStatus({
                lifeReady: !!this.gameState.ready_Lifedelinquent,
                chronoReady: !!this.gameState.ready_ChronoKoala
            });
        }
        this.checkBothReady();
    }

    checkBothReady() {
        if (this.gameState.ready_Lifedelinquent && this.gameState.ready_ChronoKoala) {
            // Both ready - host triggers match start
            if (this.isHost && this.callbacks.onBothReady) {
                this.callbacks.onBothReady();
            }
        }
    }

    listenToOnline(opponentId, callback) {
        this.callbacks.onOnline = callback;
        // If already connected, fire immediately
        if (this.connected) callback(true);
        return () => { this.callbacks.onOnline = null; };
    }

    handleOnline(payload) {
        if (this.callbacks.onOnline) this.callbacks.onOnline(true);
    }

    /**
     * Send our stats to the opponent for lobby display
     */
    sendStats() {
        this.send('stats', {
            wins: this.stats.wins || 0,
            losses: this.stats.losses || 0
        });
    }

    /**
     * Handle receiving opponent's stats
     */
    handleStats(payload) {
        this.opponentStats = {
            wins: payload.wins || 0,
            losses: payload.losses || 0
        };
        if (this.callbacks.onOpponentStats) {
            this.callbacks.onOpponentStats(this.opponentStats);
        }
    }

    /**
     * Listen for opponent stats
     */
    listenToOpponentStats(callback) {
        this.callbacks.onOpponentStats = callback;
        // If we already have opponent stats, fire immediately
        if (this.opponentStats) callback(this.opponentStats);
        return () => { this.callbacks.onOpponentStats = null; };
    }

    /**
     * Match settings sync (host -> guest). The host broadcasts the
     * gameplay-affecting subset (duration, speed curve, lock delay) so both
     * clients use the same values and the game stays in sync.
     */
    sendMatchSettings(payload) {
        this.send('matchSettings', payload);
    }
    handleMatchSettings(payload) {
        // Cache so a late-registering listener still gets the latest value
        // (handles the listen-vs-send race on connect).
        this.lastMatchSettings = payload;
        if (this.callbacks.onMatchSettings) {
            this.callbacks.onMatchSettings(payload);
        }
    }
    listenToMatchSettings(callback) {
        this.callbacks.onMatchSettings = callback;
        if (this.lastMatchSettings) callback(this.lastMatchSettings);
        return () => { this.callbacks.onMatchSettings = null; };
    }

    async triggerMatchStart() {
        const COUNTDOWN_MS = 3000;
        const startData = {
            // Relative delay, not a wall-clock time: the two machines' clocks
            // can disagree by seconds. The guest converts it to its own clock.
            delayMs: COUNTDOWN_MS,
            seed: Math.random(),
            seq: this._nextSeq()
        };
        this.gameState.matchStart = startData;
        this._clearRematchFlags();
        this._resetSentPreviews();
        this.send('matchStart', startData);

        // Also start the host's own game
        const startTime = Date.now() + COUNTDOWN_MS;
        if (this.callbacks.onMatchStart) {
            this.callbacks.onMatchStart(startTime, startData.seed);
        }

        return startTime;
    }

    listenToMatchStart(callback) {
        this.callbacks.onMatchStart = callback;
        return () => { this.callbacks.onMatchStart = null; };
    }

    handleMatchStart(payload) {
        if (!this._isFresh('matchStart', payload.seq)) return;
        this._clearRematchFlags();
        this._resetSentPreviews();
        // The packet spent roughly half a round trip in flight, so the host's
        // countdown is already that far along.
        const delayMs = typeof payload.delayMs === 'number' ? payload.delayMs : 3000;
        const transitMs = this.latencyMs ? this.latencyMs / 2 : 0;
        const startTime = Date.now() + Math.max(0, delayMs - transitMs);
        if (this.callbacks.onMatchStart) this.callbacks.onMatchStart(startTime, payload.seed);
    }

    _clearRematchFlags() {
        for (const key of Object.keys(this.gameState)) {
            if (key.startsWith('rematch_')) delete this.gameState[key];
        }
    }

    // Fires the rematch callback once both players have clicked Play Again,
    // whichever side clicked last, then clears the flags so the next
    // rematch starts from scratch.
    _evaluateRematch() {
        const meReady = !!this.gameState[`rematch_${this.userId}`];
        const opReady = !!this.gameState[`rematch_${this.opponentId}`];
        const cb = this.callbacks.onRematch;
        if (!cb) return;
        if (meReady && opReady) {
            this._clearRematchFlags();
            cb(true);
        } else {
            cb(false);
        }
    }

    async setRematch(isReady) {
        this.gameState[`rematch_${this.userId}`] = isReady;
        this.send('rematch', { userId: this.userId, isReady });
        this._evaluateRematch();
    }

    listenToRematch(opponentId, callback) {
        this.callbacks.onRematch = callback;
        this._evaluateRematch(); // the opponent may already be waiting
        return () => {
            if (this.callbacks.onRematch === callback) this.callbacks.onRematch = null;
        };
    }

    handleRematch(payload) {
        this.gameState[`rematch_${payload.userId}`] = payload.isReady;
        this._evaluateRematch();
    }

    async setPause(isPaused) {
        const pauseState = isPaused ? {
            paused: true,
            pausedBy: this.userId,
            pausedAt: Date.now()
        } : {
            paused: false,
            pausedBy: null,
            pausedAt: null
        };
        this.gameState.pauseState = pauseState;
        this.send('pause', pauseState);

        // Also apply pause locally
        if (this.callbacks.onPause) {
            this.callbacks.onPause({
                paused: pauseState.paused,
                pausedBy: pauseState.pausedBy,
                pausedAt: pauseState.pausedAt,
                canUnpause: true // Player who paused can always unpause
            });
        }
    }

    listenToPause(callback) {
        this.callbacks.onPause = callback;
        // Initial state
        callback({ paused: false, pausedBy: null, pausedAt: null, canUnpause: true });
        return () => { this.callbacks.onPause = null; };
    }

    handlePause(payload) {
        this.gameState.pauseState = payload;
        const fiveMinutes = 5 * 60 * 1000;
        const timeElapsed = payload.pausedAt ? Date.now() - payload.pausedAt : 0;
        const canUnpause = payload.pausedBy === this.userId || timeElapsed >= fiveMinutes;

        if (this.callbacks.onPause) {
            this.callbacks.onPause({
                paused: payload.paused,
                pausedBy: payload.pausedBy,
                pausedAt: payload.pausedAt,
                canUnpause: canUnpause
            });
        }
    }

    // --- Stats Persistence (localStorage) ---
    // One stats record per browser/player identity, regardless of host/guest role.
    // The opponent's record is exchanged over P2P (sendStats / handleStats).

    loadStats() {
        try {
            const saved = localStorage.getItem(P2PHandler.STATS_KEY);
            if (saved) return this._migrateLegacyStats(JSON.parse(saved));
        } catch (e) {
            console.warn('Could not load stats:', e);
        }
        // One-time migration from the old role-keyed records.
        return this._migrateLegacyStats(null);
    }

    // If legacy host/guest keys exist and the new key is empty, fold them in.
    // We pick whichever legacy record has the most games played.
    _migrateLegacyStats(current) {
        if (current) return current;
        let best = { name: '', wins: 0, losses: 0, pb: 0 };
        try {
            for (const legacyKey of ['tetris_life_stats_life', 'tetris_life_stats_chrono']) {
                const raw = localStorage.getItem(legacyKey);
                if (!raw) continue;
                const parsed = JSON.parse(raw);
                const total = (parsed.wins || 0) + (parsed.losses || 0);
                const bestTotal = best.wins + best.losses;
                if (total > bestTotal) best = parsed;
            }
        } catch (e) {
            console.warn('Stats migration failed:', e);
        }
        return best;
    }

    saveStats() {
        try {
            localStorage.setItem(P2PHandler.STATS_KEY, JSON.stringify(this.stats));
        } catch (e) {
            console.warn('Could not save stats:', e);
        }
    }

    async recordLoss() {
        this.stats.losses++;
        this.saveStats();
    }

    /**
     * Reset win/loss stats to 0-0
     */
    resetStats() {
        this.stats.wins = 0;
        this.stats.losses = 0;
        this.saveStats();
    }

    // --- Cleanup ---

    destroy() {
        clearInterval(this._heartbeat);
        clearTimeout(this._joinTimeout);
        if (this._onUnload) {
            window.removeEventListener('pagehide', this._onUnload);
            window.removeEventListener('beforeunload', this._onUnload);
        }
        this.callbacks = {};
        if (this.conn) {
            try { this.send('bye', {}); } catch (e) { /* closing anyway */ }
            this.conn.close();
        }
        if (this.peer) this.peer.destroy();
        this.connected = false;
    }
}
