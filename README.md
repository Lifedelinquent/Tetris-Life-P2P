# Tetris Life Battle - P2P Edition 🎮

A real-time multiplayer Tetris battle game using peer-to-peer WebRTC connections. No server limits, no quotas - just pure P2P fun!

**🎮 Play Now:** [https://lifedelinquent.github.io/Tetris-Life-P2P/](https://lifedelinquent.github.io/Tetris-Life-P2P/)

## Game Modes
- **Online battle** - real-time P2P match against a friend (invite link or 4-letter code)
- **VS CPU** - full battle rules against a bot (Easy / Medium / Hard / Insane). It gets the same piece sequence you do, and Hard+ uses shields and bombs.
- **Solo: Score Attack** - max score before the timer runs out
- **Solo: Sprint 40** - clear 40 lines as fast as possible (best time saved)
- **Solo: Endless** - no clock; survive as gravity climbs

Plays on phones too (on-screen pad + swipe/tap gestures) and installs as an app (works offline for Solo and VS CPU).

## How to Play

### Multiplayer
1. **Host:** Click "CREATE ROOM" → hit **COPY INVITE LINK** (or share the 4-letter code)
2. **Guest:** Open the link (auto-joins) or click "JOIN ROOM" → enter the code
3. Both click **READY** → Game starts!

If your opponent disconnects mid-match you win by forfeit. A ping indicator shows link quality.

### Controls
| Key | Action |
|-----|--------|
| ← → | Move left/right |
| ↓ | Soft drop |
| ↑ / X | Rotate clockwise |
| Z / Ctrl | Rotate counter-clockwise |
| A | Rotate 180° |
| Space | Hard drop |
| C / Shift | Hold piece |
| P / Esc | Pause |

**Touch**: on-screen pad, or gestures on your board - drag to move, drag down to soft drop, flick down to hard drop, tap to rotate (left third = counter-clockwise).

**Gamepad** (standard mapping): D-pad/stick move, Up hard drop, A/B rotate, X/Y rotate 180°, LB/RB hold, Start pause, Select + A/B/X/Y for power-ups.

### Power-ups
Spend cleared lines to unleash abilities!

| Key | Power-up | Cost | Effect |
|-----|----------|------|--------|
| S | Shield 🛡️ | 3 lines | Block next attack |
| R | Lightning ⚡ | 6 lines | Get 3 I-pieces |
| E | Bomb 💣 | 9 lines | Send timed bomb (10s) |
| Q | Color Buster 🌈 | 17 lines | Remove all blocks of one color |

## Tech Stack
- **P2P:** PeerJS / WebRTC
- **Audio:** Web Audio API + MP3 playlist
- **Hosting:** GitHub Pages (static), installable PWA with a service worker
- **CPU:** board-evaluation search (heights, holes, bumpiness, line clears) in `docs/cpu.js`

## Local Development
```bash
# Clone the repo
git clone https://github.com/Lifedelinquent/Tetris-Life-P2P.git
cd Tetris-Life-P2P

# Serve locally at http://localhost:8123
npm start

# Run the rules test suite (engine + battle logic, no browser needed)
npm test
```

The game is plain ES modules in `docs/` (served by GitHub Pages) - no build step.

## Credits
- Created by Lifedelinquent & ChronoKoala
- Music: Tetris remixes and classic themes
- Built with ❤️ and lots of falling blocks

---
*No Firebase, no limits - just you and your friend!*
