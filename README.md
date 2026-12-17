# Filament Periscope

A single-screen 2D puzzle game set inside a futuristic vacuum-tube optics laboratory, built with **HTML5 Canvas**, **CSS3**, and **Vanilla JavaScript** (zero external game engines).

## Project Structure

```text
Filament Periscope/
├── index.html
├── style.css
├── game.js
├── README.md
└── assets/
    ├── images/
    │   ├── filament-emblem.png
    │   ├── lab-grid-tile.svg
    │   └── vacuum-tube-diagram.svg
    └── sounds/
        ├── clamp.wav
        ├── error.wav
        ├── ignite.wav
        ├── rotate.wav
        ├── slide.wav
        └── solve.wav
```

## Running in VS Code with Live Server

1. Open the `Filament Periscope` folder in **Visual Studio Code**.
2. Install/enable the **Live Server** extension (`ritwickdey.LiveServer`).
3. Right-click `index.html` and choose **Open with Live Server** (or click **Go Live** in the VS Code status bar).
4. The game will launch at `http://127.0.0.1:5500/index.html` (or your configured Live Server port).

## Gameplay & Controls

Route incandescent tungsten beams across evacuated borosilicate chambers so that **every target vacuum triode** is energized simultaneously with its matching spectrum (`AMBER` or `CYAN`).

### Keyboard Controls
- **`WASD` / `Arrow Keys`**: Move the electromagnetic reticle across the 11×7 chamber grid (or slide a clamped rail periscope along its cyan track).
- **`Space` / `E` / `Q` / `R` / `Enter`**: Rotate the selected periscope mirror or beam splitter (`/` ↔ `\`).
- **`F` / `G`**: Clamp / unclamp a rail-mounted periscope pod to slide it along magnetic rail tracks.
- **`Tab` / `Shift + Tab`**: Cycle the reticle directly between interactive optical components.
- **`Z`**: Undo last move.
- **`Backspace` / `Delete` / `X`**: Reset current chamber.
- **`H`**: Toggle diagnostic component labels.
- **`M`**: Mute / unmute sound effects and ambient laboratory hum.
- **`P` / `Esc` / `L`**: Open / close the Chamber Matrix (pause & level select).

*(Mouse hover and click/right-click are also supported for quick inspection, rotation, and rail clamping.)*

## Optical Components

- **Tungsten Emitter**: Fires a continuous Amber or Cyan filament beam.
- **Rotatable Periscope Mirror**: Brass-mounted 45° silvered prism (`/` or `\`) that reflects incoming beams 90°.
- **Fixed Titanium Mirror**: Bolted 45° anchor mirror that cannot be rotated.
- **Magnetic Rail Periscope**: Cyan-bracketed mirror pod that can be clamped (`F`) and slid along slotted magnetic rail tracks.
- **Half-Silvered Beam Splitter**: Violet octagonal prism that transmits 50% of the beam straight through and reflects 50% at 90°.
- **Neon Ionizer Cell**: Gas-discharge cylinder that excites a passing Amber beam into high-energy Cyan plasma.
- **Relay Sensor (`S-A`) & Vacuum Valve (`V-A`)**: Passing a beam through a Relay Sensor energizes its linked channel and irises open the corresponding armored Vacuum Valve shutter.
- **Target Vacuum Triode**: Cold coiled filament bulb that ignites when struck by a beam of the required spectrum (`AMBER` or `CYAN`).

## Architecture Overview (`game.js`)

- `AssetManager`: Preloads SVG/PNG laboratory visuals and builds the metallic deck pattern.
- `SoundManager`: Preloads `.wav` sound effects with polyphonic cloning and a Web Audio API fallback + subtle 58 Hz vacuum hum.
- `OpticsEngine`: Deterministic fixed-point ray tracer that resolves reflections, beam splits, spectrum shifts, and sensor-to-valve interlock relays safely without infinite loops.
- `ParticleSystem` & `Renderer`: HiDPI 60 FPS Canvas 2D renderer for glass tubes, bloomed filament beams, animated photon pulses, smooth mirror rotation, and valve jaw animations.
- `InputHandler` & `Game`: Manages the `TITLE`, `PLAYING`, `PAUSED`, `LEVEL_COMPLETE`, and `VICTORY` state machine, undo history, `localStorage` best-move records, and HUD synchronization.
