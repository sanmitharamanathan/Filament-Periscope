/**
 * Filament Periscope — Futuristic Vacuum Tube 2D Puzzle Game
 * Architecture:
 *   1. Configuration, Theme & Constants
 *   2. AssetManager (SVG/PNG preloading & cached patterns)
 *   3. SoundManager (WAV SFX + Web Audio harmonic fallback & vacuum hum)
 *   4. LevelDefinitions (8 handcrafted single-screen vacuum chambers)
 *   5. OpticsEngine (Fixed-point deterministic ray tracer & relay solver)
 *   6. ParticleSystem (Embers, sparks, ambient vacuum motes)
 *   7. Renderer (HiDPI HTML5 Canvas 2D vacuum-tube laboratory renderer)
 *   8. InputHandler (Keyboard-first controls + pointer convenience)
 *   9. Game (State machine, undo stack, loop & DOM HUD synchronization)
 */

'use strict';

/* ============================================================================
 * 1. CONFIGURATION, THEME & CONSTANTS
 * ============================================================================ */

const CONFIG = Object.freeze({
  COLS: 11,
  ROWS: 7,
  CELL_SIZE: 90,
  WIDTH: 990,
  HEIGHT: 630,
  MAX_RELAY_PASSES: 6,
  SOLVE_DELAY_SEC: 0.55,
  STORAGE_KEY: 'filament_periscope_progress_v1',
});

const GAME_STATES = Object.freeze({
  TITLE: 'TITLE',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  LEVEL_COMPLETE: 'LEVEL_COMPLETE',
  VICTORY: 'VICTORY',
});

const DIRS = Object.freeze({ N: 0, E: 1, S: 2, W: 3 });

const DIR_VECTORS = Object.freeze([
  { dr: -1, dc: 0 }, // N
  { dr: 0, dc: 1 },  // E
  { dr: 1, dc: 0 },  // S
  { dr: 0, dc: -1 }, // W
]);

// Verified reflection tables for screen coordinates (row increases downward)
const REFLECT_SLASH = Object.freeze({ 0: 1, 1: 0, 2: 3, 3: 2 });      // '/'
const REFLECT_BACKSLASH = Object.freeze({ 0: 3, 3: 0, 1: 2, 2: 1 });  // '\'

const SPECTRUM = Object.freeze({
  AMBER: 'amber',
  CYAN: 'cyan',
  ANY: 'any',
});

const THEME = Object.freeze({
  bgVoid: '#060a11',
  bgCell: '#0a101b',
  bgCellAlt: '#0c1320',
  steelDark: '#131d2d',
  steelMid: '#24344d',
  steelLight: '#496387',
  brassDark: '#6e471e',
  brassMid: '#c48945',
  brassLight: '#f0c078',
  glassEdge: 'rgba(130, 232, 255, 0.36)',
  glassFill: 'rgba(72, 185, 225, 0.08)',
  amberOuter: '#ff8811',
  amberMid: '#ffb142',
  amberCore: '#fff6d4',
  cyanOuter: '#00d8ff',
  cyanMid: '#48f5ff',
  cyanCore: '#e8ffff',
  violetOuter: '#c94eff',
  violetMid: '#e890ff',
  railGlow: '#2ef2ff',
  reticleIdle: '#2ef2ff',
  reticleClamp: '#e066ff',
  reticleError: '#ff5c6c',
});

/* ============================================================================
 * 2. ASSET MANAGER
 * ============================================================================ */

class AssetManager {
  constructor() {
    this.images = {};
    this.tilePattern = null;
  }

  loadAll() {
    const manifest = {
      gridTile: 'assets/images/lab-grid-tile.svg',
      emblem: 'assets/images/filament-emblem.png',
      diagram: 'assets/images/vacuum-tube-diagram.svg',
    };

    for (const [key, src] of Object.entries(manifest)) {
      const img = new Image();
      img.onload = () => {
        if (key === 'gridTile') {
          const tempCanvas = document.createElement('canvas');
          tempCanvas.width = CONFIG.CELL_SIZE;
          tempCanvas.height = CONFIG.CELL_SIZE;
          const tctx = tempCanvas.getContext('2d');
          tctx.drawImage(img, 0, 0, CONFIG.CELL_SIZE, CONFIG.CELL_SIZE);
          this.tilePattern = tctx.createPattern(tempCanvas, 'repeat');
        }
      };
      img.src = src;
      this.images[key] = img;
    }
  }
}

/* ============================================================================
 * 3. SOUND MANAGER
 * ============================================================================ */

class SoundManager {
  constructor() {
    this.muted = false;
    this.unlocked = false;
    this.audioCtx = null;
    this.humGain = null;
    this.samples = {};

    const soundFiles = {
      rotate: 'assets/sounds/rotate.wav',
      clamp: 'assets/sounds/clamp.wav',
      slide: 'assets/sounds/slide.wav',
      ignite: 'assets/sounds/ignite.wav',
      solve: 'assets/sounds/solve.wav',
      error: 'assets/sounds/error.wav',
    };

    for (const [name, src] of Object.entries(soundFiles)) {
      const audio = new Audio(src);
      audio.preload = 'auto';
      audio.volume = 0.45;
      this.samples[name] = audio;
    }
  }

  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume();
      }
      // Subtle laboratory vacuum hum
      const osc = this.audioCtx.createOscillator();
      const filter = this.audioCtx.createBiquadFilter();
      const gain = this.audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 58;
      filter.type = 'lowpass';
      filter.frequency.value = 140;
      gain.gain.value = this.muted ? 0 : 0.018;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start();
      this.humGain = gain;
    } catch (_) {
      // Ignore Web Audio failures in restricted environments
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.humGain && this.audioCtx) {
      this.humGain.gain.setTargetAtTime(this.muted ? 0 : 0.018, this.audioCtx.currentTime, 0.05);
    }
    return this.muted;
  }

  play(name) {
    if (this.muted) return;
    const base = this.samples[name];
    if (base && base.readyState >= 2) {
      try {
        const clone = base.cloneNode();
        clone.volume = name === 'solve' ? 0.55 : 0.42;
        const p = clone.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return;
      } catch (_) {
        // Fall through to synth fallback
      }
    }
    this.playSynthFallback(name);
  }

  playSynthFallback(name) {
    if (!this.audioCtx || this.muted) return;
    const now = this.audioCtx.currentTime;
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();

    const profiles = {
      rotate: { type: 'sine', f1: 720, f2: 960, dur: 0.08, vol: 0.08 },
      clamp: { type: 'triangle', f1: 300, f2: 640, dur: 0.1, vol: 0.1 },
      slide: { type: 'sine', f1: 340, f2: 490, dur: 0.09, vol: 0.07 },
      ignite: { type: 'sine', f1: 440, f2: 880, dur: 0.18, vol: 0.09 },
      solve: { type: 'triangle', f1: 523.25, f2: 1046.5, dur: 0.35, vol: 0.12 },
      error: { type: 'sawtooth', f1: 140, f2: 95, dur: 0.1, vol: 0.06 },
    };

    const p = profiles[name] || profiles.rotate;
    osc.type = p.type;
    osc.frequency.setValueAtTime(p.f1, now);
    osc.frequency.exponentialRampToValueAtTime(p.f2, now + p.dur);
    gain.gain.setValueAtTime(p.vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + p.dur);
    osc.connect(gain);
    gain.connect(this.audioCtx.destination);
    osc.start(now);
    osc.stop(now + p.dur);
  }
}

/* ============================================================================
 * 4. LEVEL DEFINITIONS (8 VERIFIED CHAMBERS)
 * ============================================================================ */

const LEVELS = [
  {
    id: 1,
    name: 'CATHODE IGNITION',
    brief: 'Move the reticle with Arrows/WASD and press SPACE or E to rotate both periscope mirrors.',
    startCursor: { r: 3, c: 5 },
    rails: [],
    entities: [
      { type: 'emitter', r: 3, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'mirror', r: 3, c: 5, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 5, orientation: '\\', fixed: false, movable: false },
      { type: 'wall', r: 3, c: 7 },
      { type: 'wall', r: 2, c: 7 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.AMBER },
    ],
  },
  {
    id: 2,
    name: 'LABYRINTH OPTICS',
    brief: 'Titanium-bolted mirrors cannot rotate. Route the tungsten beam around the armored bulkheads.',
    startCursor: { r: 5, c: 4 },
    rails: [],
    entities: [
      { type: 'emitter', r: 5, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'mirror', r: 5, c: 4, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 4, orientation: '/', fixed: true, movable: false },
      { type: 'mirror', r: 1, c: 7, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 4, c: 7, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 4, c: 9, orientation: '\\', fixed: false, movable: false },
      { type: 'wall', r: 5, c: 5 },
      { type: 'wall', r: 2, c: 5 },
      { type: 'wall', r: 3, c: 5 },
      { type: 'wall', r: 4, c: 5 },
      { type: 'wall', r: 1, c: 8 },
      { type: 'wall', r: 2, c: 8 },
      { type: 'wall', r: 3, c: 8 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.AMBER },
    ],
  },
  {
    id: 3,
    name: 'MAGNETIC RAIL',
    brief: 'Press F on a rail-mounted periscope to clamp it, slide it along the cyan track, then press F to release.',
    startCursor: { r: 1, c: 4 },
    rails: [
      { r: 1, c: 4 },
      { r: 1, c: 5 },
      { r: 1, c: 6 },
      { r: 1, c: 7 },
    ],
    entities: [
      { type: 'emitter', r: 1, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'mirror', r: 1, c: 4, orientation: '/', fixed: false, movable: true },
      { type: 'mirror', r: 5, c: 7, orientation: '/', fixed: false, movable: false },
      { type: 'wall', r: 4, c: 4 },
      { type: 'wall', r: 4, c: 5 },
      { type: 'wall', r: 4, c: 6 },
      { type: 'wall', r: 1, c: 8 },
      { type: 'target', r: 5, c: 9, spectrum: SPECTRUM.AMBER },
    ],
  },
  {
    id: 4,
    name: 'HALF-SILVERED SPLIT',
    brief: 'Violet Beam Splitters pass half the beam straight through and reflect half at 90 degrees.',
    startCursor: { r: 3, c: 5 },
    rails: [],
    entities: [
      { type: 'emitter', r: 3, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'splitter', r: 3, c: 5, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 5, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 3, c: 8, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 5, c: 8, orientation: '/', fixed: false, movable: false },
      { type: 'wall', r: 4, c: 5 },
      { type: 'wall', r: 2, c: 8 },
      { type: 'wall', r: 3, c: 9 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.AMBER },
      { type: 'target', r: 5, c: 9, spectrum: SPECTRUM.AMBER },
    ],
  },
  {
    id: 5,
    name: 'NEON EXCITATION',
    brief: 'Route one split branch through the Neon Ionizer Cell to shift Amber light into Cyan plasma.',
    startCursor: { r: 3, c: 4 },
    rails: [],
    entities: [
      { type: 'emitter', r: 3, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'splitter', r: 3, c: 4, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 4, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 3, c: 6, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 5, c: 6, orientation: '/', fixed: false, movable: false },
      { type: 'ionizer', r: 5, c: 7 },
      { type: 'wall', r: 4, c: 4 },
      { type: 'wall', r: 3, c: 7 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.AMBER },
      { type: 'target', r: 5, c: 9, spectrum: SPECTRUM.CYAN },
    ],
  },
  {
    id: 6,
    name: 'INTERLOCK RELAY',
    brief: 'Energize Relay Sensor CH-A in the upper corridor to open Vacuum Valve CH-A below.',
    startCursor: { r: 4, c: 6 },
    rails: [
      { r: 2, c: 6 },
      { r: 3, c: 6 },
      { r: 4, c: 6 },
    ],
    entities: [
      { type: 'emitter', r: 3, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'splitter', r: 3, c: 3, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 3, orientation: '\\', fixed: false, movable: false },
      { type: 'sensor', r: 1, c: 6, channel: 'A' },
      { type: 'mirror', r: 4, c: 6, orientation: '/', fixed: false, movable: true },
      { type: 'mirror', r: 5, c: 6, orientation: '/', fixed: false, movable: false },
      { type: 'valve', r: 5, c: 7, channel: 'A' },
      { type: 'wall', r: 4, c: 3 },
      { type: 'wall', r: 3, c: 7 },
      { type: 'wall', r: 4, c: 7 },
      { type: 'wall', r: 6, c: 7 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.AMBER },
      { type: 'target', r: 5, c: 9, spectrum: SPECTRUM.AMBER },
    ],
  },
  {
    id: 7,
    name: 'DUAL CATHODE RESONANCE',
    brief: 'Amber and Cyan beams cross cleanly in vacuum. Match each cathode spectrum to its triode receiver.',
    startCursor: { r: 5, c: 4 },
    rails: [
      { r: 5, c: 4 },
      { r: 5, c: 5 },
      { r: 5, c: 6 },
    ],
    entities: [
      { type: 'emitter', r: 1, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'emitter', r: 5, c: 1, dir: DIRS.E, spectrum: SPECTRUM.CYAN },
      { type: 'mirror', r: 1, c: 4, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 4, c: 4, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 4, c: 8, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 5, c: 8, orientation: '/', fixed: false, movable: false },
      { type: 'mirror', r: 5, c: 4, orientation: '\\', fixed: false, movable: true },
      { type: 'splitter', r: 3, c: 6, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 6, orientation: '\\', fixed: false, movable: false },
      { type: 'wall', r: 1, c: 5 },
      { type: 'wall', r: 5, c: 7 },
      { type: 'wall', r: 2, c: 7 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.CYAN },
      { type: 'target', r: 3, c: 9, spectrum: SPECTRUM.CYAN },
      { type: 'target', r: 5, c: 9, spectrum: SPECTRUM.AMBER },
    ],
  },
  {
    id: 8,
    name: 'GRAND PERISCOPE ARRAY',
    brief: 'Synchronize splitters, dual magnetic rails, neon excitation, and the relay interlock to complete Bay-09.',
    startCursor: { r: 3, c: 3 },
    rails: [
      { r: 1, c: 2 },
      { r: 1, c: 3 },
      { r: 1, c: 4 },
      { r: 5, c: 4 },
      { r: 5, c: 5 },
      { r: 5, c: 6 },
    ],
    entities: [
      { type: 'emitter', r: 3, c: 1, dir: DIRS.E, spectrum: SPECTRUM.AMBER },
      { type: 'splitter', r: 3, c: 3, orientation: '\\', fixed: false, movable: false },
      { type: 'mirror', r: 1, c: 2, orientation: '\\', fixed: false, movable: true },
      { type: 'sensor', r: 1, c: 5, channel: 'A' },
      { type: 'ionizer', r: 3, c: 5 },
      { type: 'splitter', r: 3, c: 6, orientation: '/', fixed: false, movable: false },
      { type: 'valve', r: 3, c: 7, channel: 'A' },
      { type: 'mirror', r: 5, c: 4, orientation: '/', fixed: false, movable: true },
      { type: 'wall', r: 4, c: 3 },
      { type: 'wall', r: 2, c: 7 },
      { type: 'wall', r: 4, c: 7 },
      { type: 'wall', r: 6, c: 7 },
      { type: 'target', r: 1, c: 9, spectrum: SPECTRUM.AMBER },
      { type: 'target', r: 3, c: 9, spectrum: SPECTRUM.CYAN },
      { type: 'target', r: 5, c: 9, spectrum: SPECTRUM.CYAN },
    ],
  },
];

/* ============================================================================
 * 5. OPTICS ENGINE (RAY TRACER & FIXED-POINT RELAY SOLVER)
 * ============================================================================ */

class OpticsEngine {
  static trace(board) {
    let openValves = new Set();
    let finalResult = null;

    for (let pass = 0; pass < CONFIG.MAX_RELAY_PASSES; pass++) {
      finalResult = OpticsEngine.traceSinglePass(board, openValves);
      if (OpticsEngine.setsEqual(openValves, finalResult.energizedSensors)) {
        break;
      }
      openValves = new Set(finalResult.energizedSensors);
    }

    return finalResult;
  }

  static setsEqual(a, b) {
    if (a.size !== b.size) return false;
    for (const item of a) {
      if (!b.has(item)) return false;
    }
    return true;
  }

  static traceSinglePass(board, openValves) {
    const entityMap = new Map();
    const emitters = [];
    const targets = [];

    for (const ent of board.entities) {
      entityMap.set(`${ent.r},${ent.c}`, ent);
      if (ent.type === 'emitter') emitters.push(ent);
      if (ent.type === 'target') targets.push(ent);
    }

    const segments = [];
    const energizedTargets = new Set();
    const wrongSpectrumTargets = new Set();
    const energizedSensors = new Set();
    const visited = new Set();
    const queue = [];

    for (const em of emitters) {
      queue.push({
        r: em.r,
        c: em.c,
        dir: em.dir,
        spectrum: em.spectrum,
        depth: 0,
      });
    }

    while (queue.length > 0) {
      const ray = queue.shift();
      const vec = DIR_VECTORS[ray.dir];
      let r = ray.r;
      let c = ray.c;
      let dir = ray.dir;
      let spectrum = ray.spectrum;
      let depth = ray.depth;

      // Step cell by cell until hitting an obstacle, mirror, splitter, or boundary
      while (true) {
        const visitKey = `${r},${c},${dir},${spectrum}`;
        if (visited.has(visitKey)) break;
        visited.add(visitKey);

        const nr = r + vec.dr;
        const nc = c + vec.dc;

        // Chamber boundary reached: terminate segment at inner bezel edge
        if (nr < 0 || nr >= CONFIG.ROWS || nc < 0 || nc >= CONFIG.COLS) {
          segments.push({
            r1: r,
            c1: c,
            r2: r + vec.dr * 0.48,
            c2: c + vec.dc * 0.48,
            dir,
            spectrum,
            depth,
          });
          break;
        }

        const nextEnt = entityMap.get(`${nr},${nc}`);

        // Solid blockers terminate on the front edge of the blocking cell
        if (
          nextEnt &&
          (nextEnt.type === 'wall' ||
            nextEnt.type === 'emitter' ||
            (nextEnt.type === 'valve' && !openValves.has(nextEnt.channel)))
        ) {
          segments.push({
            r1: r,
            c1: c,
            r2: nr - vec.dr * 0.42,
            c2: nc - vec.dc * 0.42,
            dir,
            spectrum,
            depth,
          });
          break;
        }

        // Beam travels cleanly to the center of (nr, nc)
        segments.push({
          r1: r,
          c1: c,
          r2: nr,
          c2: nc,
          dir,
          spectrum,
          depth,
        });

        r = nr;
        c = nc;
        depth += 1;

        if (!nextEnt) {
          continue;
        }

        if (nextEnt.type === 'target') {
          const key = `${nr},${nc}`;
          if (nextEnt.spectrum === SPECTRUM.ANY || nextEnt.spectrum === spectrum) {
            energizedTargets.add(key);
          } else {
            wrongSpectrumTargets.add(key);
          }
          break;
        }

        if (nextEnt.type === 'sensor') {
          energizedSensors.add(nextEnt.channel);
          continue;
        }

        if (nextEnt.type === 'ionizer') {
          spectrum = SPECTRUM.CYAN;
          continue;
        }

        if (nextEnt.type === 'mirror') {
          const table = nextEnt.orientation === '/' ? REFLECT_SLASH : REFLECT_BACKSLASH;
          const nextDir = table[dir];
          queue.push({ r, c, dir: nextDir, spectrum, depth });
          break;
        }

        if (nextEnt.type === 'splitter') {
          const table = nextEnt.orientation === '/' ? REFLECT_SLASH : REFLECT_BACKSLASH;
          const reflDir = table[dir];
          queue.push({ r, c, dir, spectrum, depth });
          queue.push({ r, c, dir: reflDir, spectrum, depth });
          break;
        }
      }
    }

    return {
      segments,
      energizedTargets,
      wrongSpectrumTargets,
      energizedSensors,
      totalTargets: targets.length,
      solved: targets.length > 0 && energizedTargets.size === targets.length,
    };
  }
}

/* ============================================================================
 * 6. PARTICLE SYSTEM
 * ============================================================================ */

class ParticleSystem {
  constructor() {
    this.sparks = [];
    this.motes = [];
    for (let i = 0; i < 34; i++) {
      this.motes.push({
        x: Math.random() * CONFIG.WIDTH,
        y: Math.random() * CONFIG.HEIGHT,
        vx: (Math.random() - 0.5) * 8,
        vy: -4 - Math.random() * 10,
        size: 0.8 + Math.random() * 1.6,
        alpha: 0.1 + Math.random() * 0.28,
        cyan: Math.random() > 0.65,
      });
    }
  }

  emitCellBurst(r, c, color, count = 12) {
    const cx = (c + 0.5) * CONFIG.CELL_SIZE;
    const cy = (r + 0.5) * CONFIG.CELL_SIZE;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const speed = 45 + Math.random() * 95;
      this.sparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.35 + Math.random() * 0.3,
        maxLife: 0.65,
        color,
        size: 1.5 + Math.random() * 2.2,
      });
    }
  }

  update(dt) {
    for (const m of this.motes) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.y < -4) m.y = CONFIG.HEIGHT + 4;
      if (m.x < -4) m.x = CONFIG.WIDTH + 4;
      if (m.x > CONFIG.WIDTH + 4) m.x = -4;
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.94;
      s.vy *= 0.94;
      s.life -= dt;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
      }
    }
  }

  draw(ctx) {
    ctx.save();
    for (const m of this.motes) {
      ctx.fillStyle = m.cyan
        ? `rgba(46, 242, 255, ${m.alpha})`
        : `rgba(255, 178, 86, ${m.alpha})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const s of this.sparks) {
      const alpha = Math.max(0, s.life / s.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.shadowColor = s.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/* ============================================================================
 * 7. CANVAS 2D RENDERER
 * ============================================================================ */

class Renderer {
  constructor(canvas, assets, particles) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = assets;
    this.particles = particles;
    this.dpr = 1;
    this.configureDpi();
  }

  configureDpi() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = CONFIG.WIDTH * this.dpr;
    this.canvas.height = CONFIG.HEIGHT * this.dpr;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  render(game, timeSec) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);

    this.drawDeckBackground(ctx);
    this.drawRails(ctx, game.board, timeSec);
    this.drawRelayLinks(ctx, game.board, game.optics, timeSec);
    this.drawBeams(ctx, game.optics, timeSec);
    this.drawEntities(ctx, game.board, game.optics, game.showLabels, timeSec);
    this.drawReticle(ctx, game, timeSec);
    this.particles.draw(ctx);
    this.drawGlassVignette(ctx);
  }

  drawDeckBackground(ctx) {
    ctx.fillStyle = THEME.bgVoid;
    ctx.fillRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);

    if (this.assets.tilePattern) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = this.assets.tilePattern;
      ctx.fillRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);
      ctx.restore();
    }

    const cs = CONFIG.CELL_SIZE;
    for (let r = 0; r < CONFIG.ROWS; r++) {
      for (let c = 0; c < CONFIG.COLS; c++) {
        const x = c * cs;
        const y = r * cs;
        if (!this.assets.tilePattern) {
          ctx.fillStyle = (r + c) % 2 === 0 ? THEME.bgCell : THEME.bgCellAlt;
          ctx.fillRect(x + 2, y + 2, cs - 4, cs - 4);
        }
        ctx.strokeStyle = 'rgba(34, 54, 82, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, cs - 1, cs - 1);
      }
    }
  }

  drawRails(ctx, board, timeSec) {
    if (!board.rails || board.rails.length === 0) return;
    const cs = CONFIG.CELL_SIZE;
    const railSet = new Set(board.rails.map((p) => `${p.r},${p.c}`));
    const pulse = 0.55 + 0.25 * Math.sin(timeSec * 3.2);

    ctx.save();
    for (const pos of board.rails) {
      const cx = (pos.c + 0.5) * cs;
      const cy = (pos.r + 0.5) * cs;
      const hasLeft = railSet.has(`${pos.r},${pos.c - 1}`);
      const hasRight = railSet.has(`${pos.r},${pos.c + 1}`);
      const hasUp = railSet.has(`${pos.r - 1},${pos.c}`);
      const hasDown = railSet.has(`${pos.r + 1},${pos.c}`);

      // Metallic recessed track bed
      ctx.strokeStyle = '#1d2d44';
      ctx.lineWidth = 16;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (hasLeft || hasRight) {
        ctx.moveTo(hasLeft ? pos.c * cs : cx - 22, cy);
        ctx.lineTo(hasRight ? (pos.c + 1) * cs : cx + 22, cy);
      }
      if (hasUp || hasDown) {
        ctx.moveTo(cx, hasUp ? pos.r * cs : cy - 22);
        ctx.lineTo(cx, hasDown ? (pos.r + 1) * cs : cy + 22);
      }
      ctx.stroke();

      // Glowing magnetic rail core
      ctx.strokeStyle = `rgba(46, 242, 255, ${pulse})`;
      ctx.lineWidth = 3;
      ctx.shadowColor = THEME.railGlow;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      if (hasLeft || hasRight) {
        ctx.moveTo(hasLeft ? pos.c * cs : cx - 18, cy);
        ctx.lineTo(hasRight ? (pos.c + 1) * cs : cx + 18, cy);
      }
      if (hasUp || hasDown) {
        ctx.moveTo(cx, hasUp ? pos.r * cs : cy - 18);
        ctx.lineTo(cx, hasDown ? (pos.r + 1) * cs : cy + 18);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Magnetic detent node at cell center
      ctx.fillStyle = '#0e1828';
      ctx.strokeStyle = 'rgba(46, 242, 255, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  drawRelayLinks(ctx, board, optics, timeSec) {
    const sensors = board.entities.filter((e) => e.type === 'sensor');
    const valves = board.entities.filter((e) => e.type === 'valve');
    if (sensors.length === 0 || valves.length === 0) return;

    const cs = CONFIG.CELL_SIZE;
    ctx.save();
    for (const s of sensors) {
      for (const v of valves) {
        if (s.channel !== v.channel) continue;
        const active = optics.energizedSensors.has(s.channel);
        ctx.strokeStyle = active
          ? 'rgba(46, 242, 255, 0.55)'
          : 'rgba(120, 148, 184, 0.22)';
        ctx.lineWidth = active ? 2 : 1.2;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = active ? -timeSec * 28 : 0;
        ctx.beginPath();
        ctx.moveTo((s.c + 0.5) * cs, (s.r + 0.5) * cs);
        ctx.lineTo((v.c + 0.5) * cs, (v.r + 0.5) * cs);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawBeams(ctx, optics, timeSec) {
    if (!optics || optics.segments.length === 0) return;
    const cs = CONFIG.CELL_SIZE;

    ctx.save();
    ctx.lineCap = 'round';

    for (const seg of optics.segments) {
      const x1 = (seg.c1 + 0.5) * cs;
      const y1 = (seg.r1 + 0.5) * cs;
      const x2 = (seg.c2 + 0.5) * cs;
      const y2 = (seg.r2 + 0.5) * cs;

      const isCyan = seg.spectrum === SPECTRUM.CYAN;
      const outer = isCyan ? THEME.cyanOuter : THEME.amberOuter;
      const mid = isCyan ? THEME.cyanMid : THEME.amberMid;
      const core = isCyan ? THEME.cyanCore : THEME.amberCore;

      // 1. Evacuated glass tube jacket around beam
      ctx.strokeStyle = 'rgba(135, 228, 255, 0.14)';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // 2. Wide outer glow
      ctx.strokeStyle = outer;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 11;
      ctx.shadowColor = outer;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // 3. Mid plasma sheath
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = mid;
      ctx.lineWidth = 4.2;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // 4. White-hot filament core
      ctx.globalAlpha = 1;
      ctx.strokeStyle = core;
      ctx.lineWidth = 1.7;
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // 5. Traveling filament energy pulse along beam direction
      const phase = (timeSec * 2.1 - seg.depth * 0.22) % 1;
      const t = phase < 0 ? phase + 1 : phase;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      ctx.fillStyle = core;
      ctx.shadowColor = mid;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(px, py, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  drawEntities(ctx, board, optics, showLabels, timeSec) {
    const cs = CONFIG.CELL_SIZE;

    for (const ent of board.entities) {
      const cx = (ent.c + 0.5) * cs;
      const cy = (ent.r + 0.5) * cs;

      switch (ent.type) {
        case 'wall':
          this.drawWall(ctx, ent, cx, cy, cs);
          break;
        case 'emitter':
          this.drawEmitter(ctx, ent, cx, cy, timeSec);
          break;
        case 'mirror':
          this.drawMirror(ctx, ent, cx, cy, timeSec);
          break;
        case 'splitter':
          this.drawSplitter(ctx, ent, cx, cy, timeSec);
          break;
        case 'ionizer':
          this.drawIonizer(ctx, cx, cy, timeSec);
          break;
        case 'sensor':
          this.drawSensor(ctx, ent, cx, cy, optics.energizedSensors.has(ent.channel), timeSec);
          break;
        case 'valve':
          this.drawValve(ctx, ent, cx, cy, optics.energizedSensors.has(ent.channel));
          break;
        case 'target': {
          const key = `${ent.r},${ent.c}`;
          const lit = optics.energizedTargets.has(key);
          const wrong = optics.wrongSpectrumTargets.has(key);
          this.drawTarget(ctx, ent, cx, cy, lit, wrong, timeSec);
          break;
        }
      }

      if (showLabels) {
        this.drawEntityLabel(ctx, ent, cx, cy);
      }
    }
  }

  drawWall(ctx, ent, cx, cy, cs) {
    const x = cx - cs * 0.43;
    const y = cy - cs * 0.43;
    const s = cs * 0.86;

    ctx.save();
    const grad = ctx.createLinearGradient(x, y, x + s, y + s);
    grad.addColorStop(0, '#223149');
    grad.addColorStop(1, '#0d1421');
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#384f73';
    ctx.lineWidth = 2;

    this.roundRect(ctx, x, y, s, s, 8);
    ctx.fill();
    ctx.stroke();

    // Inner recessed armor plate & rivets
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    this.roundRect(ctx, x + 7, y + 7, s - 14, s - 14, 4);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(92, 124, 168, 0.22)';
    ctx.beginPath();
    ctx.moveTo(x + 12, y + s - 12);
    ctx.lineTo(x + s - 12, y + 12);
    ctx.stroke();

    for (const [rx, ry] of [
      [x + 10, y + 10],
      [x + s - 10, y + 10],
      [x + 10, y + s - 10],
      [x + s - 10, y + s - 10],
    ]) {
      ctx.fillStyle = '#4e698f';
      ctx.beginPath();
      ctx.arc(rx, ry, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawEmitter(ctx, ent, cx, cy, timeSec) {
    const isCyan = ent.spectrum === SPECTRUM.CYAN;
    const glow = isCyan ? THEME.cyanMid : THEME.amberMid;
    const core = isCyan ? THEME.cyanCore : THEME.amberCore;
    const angle = (ent.dir - 1) * (Math.PI / 2); // E=0 rad
    const pulse = 0.85 + 0.15 * Math.sin(timeSec * 5);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Brass cathode mount
    ctx.fillStyle = '#2b1e11';
    ctx.strokeStyle = THEME.brassMid;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Nozzle barrel pointing +X (dir)
    ctx.fillStyle = '#1b2638';
    ctx.strokeStyle = THEME.brassLight;
    ctx.lineWidth = 2;
    this.roundRect(ctx, 14, -10, 22, 20, 4);
    ctx.fill();
    ctx.stroke();

    // Glass dome
    ctx.fillStyle = THEME.glassFill;
    ctx.strokeStyle = THEME.glassEdge;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing coiled tungsten filament
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16 * pulse;
    ctx.strokeStyle = glow;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-12, 6);
    ctx.lineTo(-7, -7);
    ctx.lineTo(-2, 7);
    ctx.lineTo(3, -7);
    ctx.lineTo(8, 7);
    ctx.lineTo(13, 0);
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = core;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
  }

  drawMirror(ctx, ent, cx, cy, timeSec) {
    ctx.save();
    ctx.translate(cx, cy);

    // Outer periscope housing
    if (ent.movable) {
      // Magnetic rail carriage brackets
      ctx.fillStyle = '#121f33';
      ctx.strokeStyle = THEME.cyanMid;
      ctx.lineWidth = 2;
      this.roundRect(ctx, -30, -30, 60, 60, 10);
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = ent.fixed ? '#192230' : '#241a10';
    ctx.strokeStyle = ent.fixed
      ? '#5b7291'
      : ent.movable
      ? THEME.cyanMid
      : THEME.brassLight;
    ctx.lineWidth = ent.fixed ? 2 : 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, 25, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glass dome reflection
    ctx.fillStyle = THEME.glassFill;
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();

    // Smoothly interpolated mirror blade angle
    const angle = ent.visualAngle !== undefined
      ? ent.visualAngle
      : ent.orientation === '/'
      ? -Math.PI / 4
      : Math.PI / 4;

    ctx.rotate(angle);

    // Silvered backing + luminous prism face
    ctx.fillStyle = '#8aa8c7';
    ctx.fillRect(-20, -3.5, 40, 7);

    ctx.shadowColor = ent.movable ? THEME.cyanMid : '#9beeff';
    ctx.shadowBlur = 6 + 2 * Math.sin(timeSec * 3);
    ctx.fillStyle = '#e6f9ff';
    ctx.fillRect(-20, -1.5, 40, 3);
    ctx.shadowBlur = 0;

    ctx.restore();

    // Fixed bolt pins on titanium-locked mirrors
    if (ent.fixed) {
      ctx.save();
      ctx.fillStyle = '#738dad';
      for (const [bx, by] of [
        [cx - 18, cy - 18],
        [cx + 18, cy - 18],
        [cx - 18, cy + 18],
        [cx + 18, cy + 18],
      ]) {
        ctx.beginPath();
        ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawSplitter(ctx, ent, cx, cy, timeSec) {
    ctx.save();
    ctx.translate(cx, cy);

    // Octagonal violet-glass housing
    ctx.fillStyle = '#1b132b';
    ctx.strokeStyle = THEME.violetMid;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      const px = Math.cos(a) * 27;
      const py = Math.sin(a) * 27;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const angle = ent.visualAngle !== undefined
      ? ent.visualAngle
      : ent.orientation === '/'
      ? -Math.PI / 4
      : Math.PI / 4;

    ctx.rotate(angle);

    // Half-silvered dashed crystalline plate
    ctx.shadowColor = THEME.violetOuter;
    ctx.shadowBlur = 10 + 3 * Math.sin(timeSec * 4);
    ctx.strokeStyle = '#f2ccff';
    ctx.lineWidth = 4;
    ctx.setLineDash([7, 4]);
    ctx.beginPath();
    ctx.moveTo(-19, 0);
    ctx.lineTo(19, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    ctx.restore();
  }

  drawIonizer(ctx, cx, cy, timeSec) {
    ctx.save();
    ctx.translate(cx, cy);

    // Cylindrical neon gas chamber
    ctx.fillStyle = 'rgba(12, 34, 48, 0.85)';
    ctx.strokeStyle = THEME.cyanMid;
    ctx.lineWidth = 2;
    this.roundRect(ctx, -28, -22, 56, 44, 14);
    ctx.fill();
    ctx.stroke();

    // Glowing plasma rings
    const pulse = 0.7 + 0.3 * Math.sin(timeSec * 4.5);
    ctx.strokeStyle = `rgba(46, 242, 255, ${pulse})`;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = THEME.cyanOuter;
    ctx.shadowBlur = 12;
    for (const ox of [-12, 0, 12]) {
      ctx.beginPath();
      ctx.ellipse(ox, 0, 4, 14, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // Tiny corner arrow/badge indicating Cyan Shift
    ctx.fillStyle = THEME.cyanCore;
    ctx.font = '700 9px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('NEON', 0, -26);

    ctx.restore();
  }

  drawSensor(ctx, ent, cx, cy, active, timeSec) {
    ctx.save();
    ctx.translate(cx, cy);

    ctx.fillStyle = active ? 'rgba(20, 62, 74, 0.9)' : '#101927';
    ctx.strokeStyle = active ? THEME.cyanMid : '#4a6485';
    ctx.lineWidth = 2.5;
    if (active) {
      ctx.shadowColor = THEME.cyanOuter;
      ctx.shadowBlur = 14 + 4 * Math.sin(timeSec * 6);
    }
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Inner photocell ring
    ctx.strokeStyle = active ? THEME.cyanCore : '#314661';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = active ? THEME.cyanCore : '#8da7c7';
    ctx.font = '700 10px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`S-${ent.channel}`, 0, 0);

    ctx.restore();
  }

  drawValve(ctx, ent, cx, cy, open) {
    const gap = ent.openAnim !== undefined ? ent.openAnim : open ? 1 : 0;
    const jawOffset = 18 * gap;

    ctx.save();
    ctx.translate(cx, cy);

    // Armored frame
    ctx.strokeStyle = open ? THEME.cyanMid : THEME.amberMid;
    ctx.lineWidth = 2.4;
    ctx.fillStyle = 'rgba(11, 18, 30, 0.92)';
    this.roundRect(ctx, -32, -32, 64, 64, 8);
    ctx.fill();
    ctx.stroke();

    // Sliding shutter jaws
    ctx.fillStyle = '#26364f';
    ctx.strokeStyle = open ? THEME.cyanMid : '#7a93b8';
    ctx.lineWidth = 1.5;
    // Top jaw
    ctx.fillRect(-26, -26, 52, 24 - jawOffset);
    ctx.strokeRect(-26, -26, 52, 24 - jawOffset);
    // Bottom jaw
    ctx.fillRect(-26, 2 + jawOffset, 52, 24 - jawOffset);
    ctx.strokeRect(-26, 2 + jawOffset, 52, 24 - jawOffset);

    ctx.fillStyle = open ? THEME.cyanCore : THEME.amber;
    ctx.font = '700 10px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`V-${ent.channel}`, 0, 39);

    ctx.restore();
  }

  drawTarget(ctx, ent, cx, cy, lit, wrong, timeSec) {
    const isCyan = ent.spectrum === SPECTRUM.CYAN;
    const targetColor = isCyan ? THEME.cyanMid : THEME.amberMid;
    const coreColor = isCyan ? THEME.cyanCore : THEME.amberCore;
    const glowAnim = ent.glowAnim !== undefined ? ent.glowAnim : lit ? 1 : 0;

    ctx.save();
    ctx.translate(cx, cy);

    // Outer radiant bloom when energized
    if (glowAnim > 0.02) {
      const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, 46);
      grad.addColorStop(
        0,
        isCyan
          ? `rgba(46, 242, 255, ${0.48 * glowAnim})`
          : `rgba(255, 162, 48, ${0.52 * glowAnim})`
      );
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 46, 0, Math.PI * 2);
      ctx.fill();
    }

    // Brass socket ring
    ctx.fillStyle = '#131924';
    ctx.strokeStyle = lit ? targetColor : wrong ? THEME.reticleError : '#4f6480';
    ctx.lineWidth = lit ? 3 : 2;
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Color-coded spectrum collar
    ctx.strokeStyle = targetColor;
    ctx.globalAlpha = lit ? 1 : 0.45;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Glass triode bulb
    ctx.fillStyle = 'rgba(130, 220, 255, 0.08)';
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();

    // Coiled tungsten filament inside target tube
    const pulse = lit ? 0.9 + 0.1 * Math.sin(timeSec * 8) : 1;
    ctx.strokeStyle = lit ? targetColor : '#4f5766';
    ctx.lineWidth = lit ? 4 * pulse : 2.5;
    if (lit) {
      ctx.shadowColor = targetColor;
      ctx.shadowBlur = 16;
    }
    ctx.beginPath();
    ctx.moveTo(-11, 8);
    ctx.lineTo(-7, -8);
    ctx.lineTo(-2, 7);
    ctx.lineTo(3, -8);
    ctx.lineTo(8, 7);
    ctx.lineTo(12, -5);
    ctx.stroke();

    if (lit) {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Spectrum tag below bulb
    ctx.fillStyle = lit ? coreColor : targetColor;
    ctx.font = '700 9px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(wrong ? 'WRONGλ' : isCyan ? 'CYAN' : 'AMBER', 0, 39);

    ctx.restore();
  }

  drawEntityLabel(ctx, ent, cx, cy) {
    let label = '';
    if (ent.type === 'mirror') label = ent.fixed ? 'FIXED' : ent.movable ? 'RAIL' : 'ROTATE';
    if (ent.type === 'splitter') label = 'SPLIT';
    if (ent.type === 'emitter') label = 'EMIT';
    if (!label) return;

    ctx.save();
    ctx.fillStyle = 'rgba(6, 10, 18, 0.82)';
    ctx.fillRect(cx - 21, cy - 41, 42, 13);
    ctx.fillStyle = '#cbe2ff';
    ctx.font = '700 9px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy - 34);
    ctx.restore();
  }

  drawReticle(ctx, game, timeSec) {
    const cs = CONFIG.CELL_SIZE;
    const x = game.cursor.c * cs;
    const y = game.cursor.r * cs;
    const pad = 6 + 1.5 * Math.sin(timeSec * 5);

    const isError = game.errorFlashTimer > 0;
    const isClamped = Boolean(game.clampedEntity);
    const color = isError
      ? THEME.reticleError
      : isClamped
      ? THEME.reticleClamp
      : THEME.reticleIdle;

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = isClamped ? 3 : 2.2;
    ctx.shadowColor = color;
    ctx.shadowBlur = isClamped ? 14 : 8;

    const len = 16;
    const left = x + pad;
    const right = x + cs - pad;
    const top = y + pad;
    const bottom = y + cs - pad;

    ctx.beginPath();
    // Top-left
    ctx.moveTo(left, top + len);
    ctx.lineTo(left, top);
    ctx.lineTo(left + len, top);
    // Top-right
    ctx.moveTo(right - len, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, top + len);
    // Bottom-right
    ctx.moveTo(right, bottom - len);
    ctx.lineTo(right, bottom);
    ctx.lineTo(right - len, bottom);
    // Bottom-left
    ctx.moveTo(left + len, bottom);
    ctx.lineTo(left, bottom);
    ctx.lineTo(left, bottom - len);
    ctx.stroke();

    // Show directional slide hints on adjacent valid rail cells when clamped
    if (isClamped) {
      const railSet = new Set(game.board.rails.map((p) => `${p.r},${p.c}`));
      for (let d = 0; d < 4; d++) {
        const nr = game.cursor.r + DIR_VECTORS[d].dr;
        const nc = game.cursor.c + DIR_VECTORS[d].dc;
        const key = `${nr},${nc}`;
        const occupied = game.board.entities.some((e) => e.r === nr && e.c === nc);
        if (railSet.has(key) && !occupied) {
          const ax = (nc + 0.5) * cs;
          const ay = (nr + 0.5) * cs;
          ctx.fillStyle = 'rgba(224, 102, 255, 0.35)';
          ctx.beginPath();
          ctx.arc(ax, ay, 8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  drawGlassVignette(ctx) {
    ctx.save();
    const grad = ctx.createRadialGradient(
      CONFIG.WIDTH * 0.5,
      CONFIG.HEIGHT * 0.5,
      CONFIG.HEIGHT * 0.38,
      CONFIG.WIDTH * 0.5,
      CONFIG.HEIGHT * 0.5,
      CONFIG.WIDTH * 0.65
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(2, 5, 10, 0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CONFIG.WIDTH, CONFIG.HEIGHT);
    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

/* ============================================================================
 * 8. INPUT HANDLER (KEYBOARD-FIRST + POINTER SUPPORT)
 * ============================================================================ */

class InputHandler {
  constructor(game, canvas) {
    this.game = game;
    this.canvas = canvas;
    this.bindEvents();
  }

  bindEvents() {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));

    this.canvas.addEventListener('mousemove', (e) => {
      if (this.game.state !== GAME_STATES.PLAYING) return;
      const cell = this.pointerToCell(e);
      if (cell && !this.game.clampedEntity) {
        this.game.setCursor(cell.r, cell.c);
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.game.sound.unlock();
      if (this.game.state !== GAME_STATES.PLAYING) return;
      this.canvas.focus();
      const cell = this.pointerToCell(e);
      if (!cell) return;

      if (e.button === 2) {
        this.game.setCursor(cell.r, cell.c);
        this.game.toggleClampAtCursor();
        return;
      }

      if (this.game.clampedEntity) {
        const dr = cell.r - this.game.cursor.r;
        const dc = cell.c - this.game.cursor.c;
        if (Math.abs(dr) + Math.abs(dc) === 1) {
          this.game.moveCursorOrSlide(dr, dc);
        } else if (cell.r === this.game.cursor.r && cell.c === this.game.cursor.c) {
          this.game.rotateAtCursor();
        } else {
          this.game.toggleClampAtCursor();
          this.game.setCursor(cell.r, cell.c);
        }
        return;
      }

      this.game.setCursor(cell.r, cell.c);
      this.game.rotateAtCursor();
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  pointerToCell(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = CONFIG.WIDTH / rect.width;
    const scaleY = CONFIG.HEIGHT / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    const c = Math.floor(x / CONFIG.CELL_SIZE);
    const r = Math.floor(y / CONFIG.CELL_SIZE);
    if (r < 0 || r >= CONFIG.ROWS || c < 0 || c >= CONFIG.COLS) return null;
    return { r, c };
  }

  onKeyDown(e) {
    this.game.sound.unlock();
    const key = e.key.toLowerCase();
    const state = this.game.state;

    // Global audio toggle
    if (key === 'm') {
      e.preventDefault();
      this.game.toggleMute();
      return;
    }

    // State-specific overlay shortcuts
    if (state === GAME_STATES.TITLE) {
      if (key === 'enter' || key === ' ') {
        e.preventDefault();
        this.game.startCampaign();
      } else if (key === 'l' || key === 'p') {
        e.preventDefault();
        this.game.openPauseMenu();
      }
      return;
    }

    if (state === GAME_STATES.PAUSED) {
      if (key === 'escape' || key === 'p') {
        e.preventDefault();
        this.game.resumeGame();
      } else if (key >= '1' && key <= String(LEVELS.length)) {
        e.preventDefault();
        this.game.loadLevel(Number(key) - 1);
        this.game.setState(GAME_STATES.PLAYING);
      }
      return;
    }

    if (state === GAME_STATES.LEVEL_COMPLETE) {
      if (key === 'enter' || key === ' ') {
        e.preventDefault();
        this.game.nextLevel();
      } else if (key === 'backspace' || key === 'x') {
        e.preventDefault();
        this.game.resetLevel();
      }
      return;
    }

    if (state === GAME_STATES.VICTORY) {
      if (key === 'enter' || key === ' ') {
        e.preventDefault();
        this.game.loadLevel(0);
        this.game.setState(GAME_STATES.PLAYING);
      } else if (key === 'l' || key === 'p') {
        e.preventDefault();
        this.game.openPauseMenu();
      }
      return;
    }

    // Active Gameplay Input (PLAYING)
    if (key === 'arrowup' || key === 'w') {
      e.preventDefault();
      this.game.moveCursorOrSlide(-1, 0);
    } else if (key === 'arrowdown' || key === 's') {
      e.preventDefault();
      this.game.moveCursorOrSlide(1, 0);
    } else if (key === 'arrowleft' || key === 'a') {
      e.preventDefault();
      this.game.moveCursorOrSlide(0, -1);
    } else if (key === 'arrowright' || key === 'd') {
      e.preventDefault();
      this.game.moveCursorOrSlide(0, 1);
    } else if (key === ' ' || key === 'e' || key === 'q' || key === 'r' || key === 'enter') {
      e.preventDefault();
      this.game.rotateAtCursor();
    } else if (key === 'f' || key === 'g') {
      e.preventDefault();
      this.game.toggleClampAtCursor();
    } else if (key === 'tab') {
      e.preventDefault();
      this.game.cycleInteractiveNode(e.shiftKey ? -1 : 1);
    } else if (key === 'z') {
      e.preventDefault();
      this.game.undo();
    } else if (key === 'backspace' || key === 'delete' || key === 'x') {
      e.preventDefault();
      this.game.resetLevel();
    } else if (key === 'h') {
      e.preventDefault();
      this.game.toggleLabels();
    } else if (key === 'escape' || key === 'p' || key === 'l') {
      e.preventDefault();
      this.game.openPauseMenu();
    }
  }
}

/* ============================================================================
 * 9. GAME STATE MACHINE & MAIN LOOP
 * ============================================================================ */

class Game {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.assets = new AssetManager();
    this.assets.loadAll();

    this.sound = new SoundManager();
    this.particles = new ParticleSystem();
    this.renderer = new Renderer(this.canvas, this.assets, this.particles);

    this.state = GAME_STATES.TITLE;
    this.currentLevelIndex = 0;
    this.board = null;
    this.optics = null;
    this.cursor = { r: 3, c: 5 };
    this.clampedEntity = null;
    this.undoStack = [];
    this.moves = 0;
    this.showLabels = false;
    this.errorFlashTimer = 0;
    this.solveCountdown = -1;
    this.lastTime = 0;

    this.progress = this.loadProgress();
    this.dom = this.cacheDom();
    this.bindUiControls();
    this.input = new InputHandler(this, this.canvas);

    window.addEventListener('resize', () => this.renderer.configureDpi());

    this.loadLevel(0);
    this.setState(GAME_STATES.TITLE);
    requestAnimationFrame((ts) => this.loop(ts));
  }

  cacheDom() {
    return {
      chamber: document.getElementById('hud-chamber'),
      name: document.getElementById('hud-name'),
      targets: document.getElementById('hud-targets'),
      moves: document.getElementById('hud-moves'),
      inspectorDot: document.getElementById('inspector-dot'),
      inspectorCoords: document.getElementById('inspector-coords'),
      inspectorText: document.getElementById('inspector-text'),
      overlayTitle: document.getElementById('overlay-title'),
      overlayPause: document.getElementById('overlay-pause'),
      overlayComplete: document.getElementById('overlay-complete'),
      overlayVictory: document.getElementById('overlay-victory'),
      chamberGrid: document.getElementById('chamber-grid'),
      completeMoves: document.getElementById('complete-moves'),
      completeBest: document.getElementById('complete-best'),
      completeSubtitle: document.getElementById('complete-subtitle'),
      victorySolved: document.getElementById('victory-solved'),
      victoryMoves: document.getElementById('victory-moves'),
      btnMute: document.getElementById('btn-mute'),
      btnLabels: document.getElementById('btn-labels'),
    };
  }

  bindUiControls() {
    document.getElementById('btn-start').addEventListener('click', () => {
      this.sound.unlock();
      this.startCampaign();
    });
    document.getElementById('btn-title-levels').addEventListener('click', () => {
      this.sound.unlock();
      this.openPauseMenu();
    });
    document.getElementById('btn-resume').addEventListener('click', () => this.resumeGame());
    document.getElementById('btn-pause').addEventListener('click', () => {
      if (this.state === GAME_STATES.PAUSED) this.resumeGame();
      else this.openPauseMenu();
    });
    document.getElementById('btn-undo').addEventListener('click', () => this.undo());
    document.getElementById('btn-reset').addEventListener('click', () => this.resetLevel());
    document.getElementById('btn-labels').addEventListener('click', () => this.toggleLabels());
    document.getElementById('btn-mute').addEventListener('click', () => this.toggleMute());
    document.getElementById('btn-next-level').addEventListener('click', () => this.nextLevel());
    document.getElementById('btn-replay-level').addEventListener('click', () => this.resetLevel());
    document.getElementById('btn-restart-campaign').addEventListener('click', () => {
      this.loadLevel(0);
      this.setState(GAME_STATES.PLAYING);
    });
    document.getElementById('btn-victory-menu').addEventListener('click', () => this.openPauseMenu());
  }

  loadProgress() {
    try {
      const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
      return raw ? JSON.parse(raw) : { bestMoves: {} };
    } catch (_) {
      return { bestMoves: {} };
    }
  }

  saveProgress() {
    try {
      localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(this.progress));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  setState(nextState) {
    this.state = nextState;
    this.dom.overlayTitle.classList.toggle('hidden', nextState !== GAME_STATES.TITLE);
    this.dom.overlayPause.classList.toggle('hidden', nextState !== GAME_STATES.PAUSED);
    this.dom.overlayComplete.classList.toggle('hidden', nextState !== GAME_STATES.LEVEL_COMPLETE);
    this.dom.overlayVictory.classList.toggle('hidden', nextState !== GAME_STATES.VICTORY);

    if (nextState === GAME_STATES.PAUSED) {
      this.renderChamberSelect();
    } else if (nextState === GAME_STATES.PLAYING) {
      this.canvas.focus();
    }
  }

  startCampaign() {
    this.loadLevel(this.currentLevelIndex);
    this.setState(GAME_STATES.PLAYING);
  }

  openPauseMenu() {
    this.setState(GAME_STATES.PAUSED);
  }

  resumeGame() {
    this.setState(GAME_STATES.PLAYING);
  }

  loadLevel(index) {
    this.currentLevelIndex = Math.max(0, Math.min(LEVELS.length - 1, index));
    const level = LEVELS[this.currentLevelIndex];

    this.board = {
      id: level.id,
      name: level.name,
      brief: level.brief,
      rails: level.rails.map((p) => ({ ...p })),
      entities: level.entities.map((ent) => ({
        ...ent,
        visualAngle:
          ent.orientation === '/'
            ? -Math.PI / 4
            : ent.orientation === '\\'
            ? Math.PI / 4
            : 0,
        openAnim: 0,
        glowAnim: 0,
      })),
    };

    this.cursor = { ...level.startCursor };
    this.clampedEntity = null;
    this.undoStack = [];
    this.moves = 0;
    this.solveCountdown = -1;

    this.recomputeOptics(false);
    this.updateHud();
  }

  resetLevel() {
    this.loadLevel(this.currentLevelIndex);
    if (this.state === GAME_STATES.LEVEL_COMPLETE) {
      this.setState(GAME_STATES.PLAYING);
    }
    this.sound.play('clamp');
  }

  nextLevel() {
    if (this.currentLevelIndex + 1 < LEVELS.length) {
      this.loadLevel(this.currentLevelIndex + 1);
      this.setState(GAME_STATES.PLAYING);
    } else {
      this.showVictoryOverlay();
    }
  }

  snapshotBoardState() {
    return {
      entities: this.board.entities.map((e) => ({
        r: e.r,
        c: e.c,
        orientation: e.orientation,
      })),
      cursor: { ...this.cursor },
      moves: this.moves,
    };
  }

  undo() {
    if (this.state !== GAME_STATES.PLAYING || this.undoStack.length === 0) {
      this.triggerError();
      return;
    }
    const prev = this.undoStack.pop();
    prev.entities.forEach((saved, idx) => {
      const ent = this.board.entities[idx];
      ent.r = saved.r;
      ent.c = saved.c;
      ent.orientation = saved.orientation;
    });
    this.cursor = { ...prev.cursor };
    this.clampedEntity = null;
    this.moves = prev.moves;
    this.solveCountdown = -1;
    this.sound.play('slide');
    this.recomputeOptics(false);
    this.updateHud();
  }

  setCursor(r, c) {
    this.cursor.r = Math.max(0, Math.min(CONFIG.ROWS - 1, r));
    this.cursor.c = Math.max(0, Math.min(CONFIG.COLS - 1, c));
    this.updateInspector();
  }

  getEntityAt(r, c) {
    return this.board.entities.find((e) => e.r === r && e.c === c) || null;
  }

  isRailCell(r, c) {
    return this.board.rails.some((p) => p.r === r && p.c === c);
  }

  moveCursorOrSlide(dr, dc) {
    if (this.solveCountdown >= 0) return;

    const nr = this.cursor.r + dr;
    const nc = this.cursor.c + dc;
    if (nr < 0 || nr >= CONFIG.ROWS || nc < 0 || nc >= CONFIG.COLS) {
      this.triggerError();
      return;
    }

    if (this.clampedEntity) {
      // Slide clamped rail periscope onto adjacent unoccupied rail cell
      const occupant = this.getEntityAt(nr, nc);
      if (!this.isRailCell(nr, nc) || occupant) {
        this.triggerError();
        return;
      }
      this.undoStack.push(this.snapshotBoardState());
      this.clampedEntity.r = nr;
      this.clampedEntity.c = nc;
      this.cursor = { r: nr, c: nc };
      this.moves += 1;
      this.sound.play('slide');
      this.particles.emitCellBurst(nr, nc, THEME.cyanMid, 6);
      this.recomputeOptics(true);
      this.updateHud();
      return;
    }

    this.setCursor(nr, nc);
  }

  rotateAtCursor() {
    if (this.solveCountdown >= 0) return;
    const ent = this.getEntityAt(this.cursor.r, this.cursor.c);
    if (!ent || (ent.type !== 'mirror' && ent.type !== 'splitter') || ent.fixed) {
      this.triggerError();
      return;
    }

    this.undoStack.push(this.snapshotBoardState());
    ent.orientation = ent.orientation === '/' ? '\\' : '/';
    this.moves += 1;
    this.sound.play('rotate');
    this.particles.emitCellBurst(
      ent.r,
      ent.c,
      ent.type === 'splitter' ? THEME.violetMid : THEME.amberMid,
      7
    );
    this.recomputeOptics(true);
    this.updateHud();
  }

  toggleClampAtCursor() {
    if (this.solveCountdown >= 0) return;

    if (this.clampedEntity) {
      this.clampedEntity = null;
      this.sound.play('clamp');
      this.updateInspector();
      return;
    }

    const ent = this.getEntityAt(this.cursor.r, this.cursor.c);
    if (!ent || !ent.movable) {
      this.triggerError();
      return;
    }

    this.clampedEntity = ent;
    this.sound.play('clamp');
    this.particles.emitCellBurst(ent.r, ent.c, THEME.reticleClamp, 8);
    this.updateInspector();
  }

  cycleInteractiveNode(direction) {
    if (this.clampedEntity) {
      this.clampedEntity = null;
    }
    const interactive = this.board.entities.filter(
      (e) => ((e.type === 'mirror' || e.type === 'splitter') && !e.fixed) || e.movable
    );
    if (interactive.length === 0) return;

    const currentIdx = interactive.findIndex(
      (e) => e.r === this.cursor.r && e.c === this.cursor.c
    );
    const nextIdx =
      currentIdx === -1
        ? 0
        : (currentIdx + direction + interactive.length) % interactive.length;

    const target = interactive[nextIdx];
    this.setCursor(target.r, target.c);
  }

  toggleLabels() {
    this.showLabels = !this.showLabels;
    this.dom.btnLabels.classList.toggle('accent', this.showLabels);
  }

  toggleMute() {
    const muted = this.sound.toggleMute();
    this.dom.btnMute.classList.toggle('muted', muted);
  }

  triggerError() {
    this.errorFlashTimer = 0.22;
    this.sound.play('error');
  }

  recomputeOptics(playIgniteSound) {
    const prevLitCount = this.optics ? this.optics.energizedTargets.size : 0;
    this.optics = OpticsEngine.trace(this.board);

    if (playIgniteSound && this.optics.energizedTargets.size > prevLitCount) {
      this.sound.play('ignite');
      for (const key of this.optics.energizedTargets) {
        const [r, c] = key.split(',').map(Number);
        this.particles.emitCellBurst(r, c, THEME.amberCore, 14);
      }
    }

    if (this.optics.solved && this.state === GAME_STATES.PLAYING && this.solveCountdown < 0) {
      this.solveCountdown = CONFIG.SOLVE_DELAY_SEC;
      this.clampedEntity = null;
      this.sound.play('solve');
    }
  }

  completeCurrentLevel() {
    const levelId = this.board.id;
    const prevBest = this.progress.bestMoves[levelId];
    if (prevBest === undefined || this.moves < prevBest) {
      this.progress.bestMoves[levelId] = this.moves;
      this.saveProgress();
    }

    const best = this.progress.bestMoves[levelId];
    this.dom.completeMoves.textContent = String(this.moves);
    this.dom.completeBest.textContent = String(best);

    if (this.currentLevelIndex === LEVELS.length - 1) {
      this.showVictoryOverlay();
    } else {
      this.dom.completeSubtitle.textContent = `${this.board.name} stabilized. Proceed to Chamber 0${this.currentLevelIndex + 2}.`;
      this.setState(GAME_STATES.LEVEL_COMPLETE);
    }
  }

  showVictoryOverlay() {
    const solvedCount = Object.keys(this.progress.bestMoves).length;
    const totalBest = Object.values(this.progress.bestMoves).reduce((a, b) => a + b, 0);
    this.dom.victorySolved.textContent = `${Math.max(solvedCount, LEVELS.length)} / ${LEVELS.length}`;
    this.dom.victoryMoves.textContent = String(totalBest || this.moves);
    this.setState(GAME_STATES.VICTORY);
  }

  renderChamberSelect() {
    const grid = this.dom.chamberGrid;
    grid.innerHTML = '';

    LEVELS.forEach((lvl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const best = this.progress.bestMoves[lvl.id];
      btn.className = 'chamber-tile';
      if (idx === this.currentLevelIndex) btn.classList.add('active');
      if (best !== undefined) btn.classList.add('solved');

      btn.innerHTML = `
        <span class="chamber-num">CHAMBER 0${lvl.id}</span>
        <span class="chamber-tile-name">${lvl.name}</span>
        <span class="chamber-meta">${best !== undefined ? `BEST: ${best} MOVES` : 'UNSOLVED'}</span>
      `;
      btn.addEventListener('click', () => {
        this.loadLevel(idx);
        this.setState(GAME_STATES.PLAYING);
      });
      grid.appendChild(btn);
    });
  }

  updateHud() {
    const padNum = String(this.board.id).padStart(2, '0');
    const padTotal = String(LEVELS.length).padStart(2, '0');
    this.dom.chamber.textContent = `${padNum} / ${padTotal}`;
    this.dom.name.textContent = this.board.name;
    this.dom.targets.textContent = `${this.optics.energizedTargets.size} / ${this.optics.totalTargets}`;
    this.dom.moves.textContent = String(this.moves);
    this.updateInspector();
  }

  updateInspector() {
    const { r, c } = this.cursor;
    this.dom.inspectorCoords.textContent = `[R${r + 1}:C${c + 1}]`;
    const ent = this.getEntityAt(r, c);

    this.dom.inspectorDot.className = 'status-dot';
    if (this.clampedEntity) {
      this.dom.inspectorDot.classList.add('clamped');
      this.dom.inspectorText.textContent =
        'RAIL POD CLAMPED — Arrows/WASD to slide along cyan track, F to release';
      return;
    }

    if (!ent) {
      this.dom.inspectorText.textContent = this.isRailCell(r, c)
        ? 'MAGNETIC RAIL TRACK — Slide a clamped rail periscope here'
        : this.board.brief;
      return;
    }

    switch (ent.type) {
      case 'mirror':
        if (ent.fixed) {
          this.dom.inspectorText.textContent = 'FIXED TITANIUM PERISCOPE — Bolted 45° reflector';
        } else if (ent.movable) {
          this.dom.inspectorDot.classList.add('amber');
          this.dom.inspectorText.textContent =
            'RAIL PERISCOPE — Press F to clamp & slide, SPACE/E to rotate 90°';
        } else {
          this.dom.inspectorDot.classList.add('amber');
          this.dom.inspectorText.textContent =
            'ROTATABLE PERISCOPE — Press SPACE or E to rotate 90°';
        }
        break;
      case 'splitter':
        this.dom.inspectorDot.classList.add('amber');
        this.dom.inspectorText.textContent =
          'BEAM SPLITTER — Passes 50% straight & reflects 50% at 90° (SPACE/E to rotate)';
        break;
      case 'emitter':
        this.dom.inspectorDot.classList.add('amber');
        this.dom.inspectorText.textContent =
          `TUNGSTEN EMITTER — Continuous ${ent.spectrum.toUpperCase()} vacuum beam`;
        break;
      case 'target': {
        const lit = this.optics.energizedTargets.has(`${r},${c}`);
        this.dom.inspectorText.textContent = lit
          ? `VACUUM TRIODE [${ent.spectrum.toUpperCase()}] — ENERGIZED`
          : `VACUUM TRIODE — Requires ${ent.spectrum.toUpperCase()} filament beam`;
        break;
      }
      case 'ionizer':
        this.dom.inspectorText.textContent =
          'NEON IONIZER CELL — Excites passing Amber beam into Cyan plasma';
        break;
      case 'sensor': {
        const open = this.optics.energizedSensors.has(ent.channel);
        this.dom.inspectorText.textContent =
          `RELAY SENSOR CH-${ent.channel} — ${open ? 'ENERGIZED (Valve Open)' : 'STANDBY (Pass beam through)'}`;
        break;
      }
      case 'valve': {
        const open = this.optics.energizedSensors.has(ent.channel);
        this.dom.inspectorText.textContent =
          `VACUUM VALVE CH-${ent.channel} — ${open ? 'OPEN' : 'LOCKED (Energize S-' + ent.channel + ')'}`;
        break;
      }
      case 'wall':
        this.dom.inspectorText.textContent = 'ARMORED BULKHEAD — Absorbs optical beams';
        break;
    }
  }

  updateAnimations(dt) {
    if (this.errorFlashTimer > 0) {
      this.errorFlashTimer = Math.max(0, this.errorFlashTimer - dt);
    }

    // Smooth visual interpolation for mirror blades, valves, and triode glow
    for (const ent of this.board.entities) {
      if (ent.type === 'mirror' || ent.type === 'splitter') {
        const targetAngle = ent.orientation === '/' ? -Math.PI / 4 : Math.PI / 4;
        ent.visualAngle += (targetAngle - ent.visualAngle) * Math.min(1, dt * 18);
      } else if (ent.type === 'valve') {
        const targetOpen = this.optics.energizedSensors.has(ent.channel) ? 1 : 0;
        ent.openAnim += (targetOpen - ent.openAnim) * Math.min(1, dt * 12);
      } else if (ent.type === 'target') {
        const lit = this.optics.energizedTargets.has(`${ent.r},${ent.c}`) ? 1 : 0;
        ent.glowAnim += (lit - ent.glowAnim) * Math.min(1, dt * 10);
      }
    }

    if (this.solveCountdown > 0) {
      this.solveCountdown -= dt;
      if (this.solveCountdown <= 0) {
        this.solveCountdown = -1;
        this.completeCurrentLevel();
      }
    }

    this.particles.update(dt);
  }

  loop(timestamp) {
    if (!this.lastTime) this.lastTime = timestamp;
    const dt = Math.min(0.05, (timestamp - this.lastTime) / 1000);
    this.lastTime = timestamp;

    this.updateAnimations(dt);
    this.renderer.render(this, timestamp / 1000);

    requestAnimationFrame((ts) => this.loop(ts));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__filamentGame = new Game();
});
