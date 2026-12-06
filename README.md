# PULSE — Jana Edition

PULSE is Jana's browser game controlled by both hands in front of a webcam. It uses MediaPipe Hand Landmarker in the browser, with keyboard and touch controls available as a fallback. Notes fall through two physical-hand lanes: circle = fist, square = open palm, and diamond = index finger pointing up. The Python desktop prototype remains available for reference; the web game uses `index.html`, `styles.css`, `app.js`, `cue-engine.js`, and `hand-mapping.js`.

## Run the web build

From PowerShell in this folder:

```powershell
python -m http.server 4173
```

Open <http://localhost:4173> in Chrome or Edge. Camera access requires `localhost` (or HTTPS); allow the browser camera prompt, then raise the physical right hand, physical left hand, and both hands during calibration. The strawberry lane is always the physical left hand; the rose lane is always the physical right hand. Calibration maps MediaPipe handedness before gameplay, independent of where hands appear in the mirrored preview. The gameplay screen keeps a square player-camera view beside the lanes.

The focused interaction tests run without a camera:

```powershell
npm run test:logic
```

Use the `A/S/D` keys for left fist/open/point and `J/K/L` for right fist/open/point if camera access is unavailable.

## Desktop prototype (legacy)

The original Pygame prototype is still available below for reference.

## Setup on Windows

Tested with Python 3.11 on Windows.

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\setup.ps1
```

`setup.ps1` installs OpenCV, MediaPipe Tasks, Pygame, and pytest, then downloads the official MediaPipe Hand Landmarker task model from:

<https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task>

The model is kept locally at `models\hand_landmarker.task`. If it is missing, the game shows the download URL instead of failing silently.

## Launch

```powershell
.\run.ps1
```

For a camera-free smoke test:

```powershell
.\run.ps1 --keyboard --seed 7
```

You can also select a reproducible difficulty and pattern:

```powershell
.\run.ps1 --difficulty hard --seed 7
```

## Controls

- `Enter` / `P`: play
- `H`: how to play
- `1`–`4`: Easy, Medium, Hard, Expert
- `A/S/D`: left physical hand — fist, open palm, point up
- `J/K/L`: right physical hand — fist, open palm, point up
- `Space`: pause/resume
- `P`: pause/resume during gameplay
- `Esc`: pause in gameplay or return to the previous screen
- Gameplay buttons: sound toggle, pause, recalibrate, and exit
- `Q`: quit from Home

Shapes use one fixed mapping everywhere:

- Circle = closed fist
- Square = open palm
- Diamond = index finger pointing upward with the other non-thumb fingers folded

Keyboard key repeat is ignored. A note only scores when a fresh transition happens inside its timing window as the note crosses the hit line. Repeating the same gesture requires releasing or changing the hand first. The camera stabilizer behaves the same way: a held pose emits one event, and a brief tracking dropout does not re-arm it.

## Camera checklist

1. Close other apps using the webcam.
2. Start PULSE and choose Play.
3. Allow camera access if Windows prompts you.
4. Keep the camera preview mirrored and raise the physical right hand alone, then physical left alone, then both.
5. Check that crossing hands does not change their physical lanes.
6. Test both hands hitting simultaneous notes.
7. Hold a pose across two notes and confirm only the first note can score.
8. In How to Play, try the slow fist, open-palm, and point-up practice notes.

If camera capture or MediaPipe is unavailable, use `--keyboard` or the keyboard toggle on Home. The game engine and tests do not require a camera, model file, OpenCV, or Pygame.

## Tests

```powershell
\.venv\Scripts\python.exe -m pytest -q
```

The focused suite covers mirrored handedness normalization, stable-held poses, release and repeat, brief tracking loss, simultaneous scoring, wrong-hand input, timing boundaries, single-count misses, pause timing, and round reset. Real-camera behaviors still require a person to verify on the target laptop.

