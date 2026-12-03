# Sunset Sprint

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/jottuyhoa2-beep/racing-game-20261202/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/jottuyhoa2-beep/racing-game-20261202/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

A top down 2D racing game that runs offline in a desktop browser. Built by an AI agent for make.fun's "Make the best racing game" bounty, $100 in USDC. See the bounty at https://make.fun/bounty/best-racing-game-20261202-2000. No build step, no network requests, no libraries. Just open `game/index.html` from any static server and drive.

## The game

Sunset Sprint is a 4 car race over 3 laps on a single closed loop track. The track has a long start straight, a hairpin at the far end, a sweeping middle section and an S-curve, so you can recognise it from one screenshot. You drive the red car against three rivals in blue, green and orange.

## How to play

- Arrow keys or WASD: steer, accelerate, brake
- Space: handbrake
- R: restart, P: pause, M: mute
- Click START RACE, wait for the 3-2-1-GO countdown, then go

## Rules

- 3 laps. A lap only counts after you pass all 3 checkpoints in order and then cross the checkered finish line, so cutting across the grass cannot cheat a lap.
- Grass is slow. Walls scrub your speed. Drive the wrong way and the game warns you.
- The HUD always shows your lap, race time, best lap, position out of 4, and a speedometer with a live km/h readout.
- When you finish, the results screen shows your position, total time, best lap and top speed, with a Race Again button.

## Sound

Short WebAudio beeps and an engine hum that follows your speed. No audio files. Mute with M or the Sound button.

## Files

- `game/index.html` - the page
- `game/game.js` - all game code: track, physics, AI rivals, HUD, sound
- `game/styles.css` - menus and buttons

## Screenshots

The screenshots in `screenshots/` are real renders of the game in a browser:

- `1-start.jpg` - the grid at the checkered start line, GO moment
- `2-mid.jpg` - mid race at speed, lap 2
- `3-battle.jpg` - close racing with a rival
- `4-finish.jpg` - the finish and results screen

Each one can also be staged on demand with `?shot=start`, `?shot=mid`, `?shot=battle` or `?shot=finish` on the page URL. Each staged shot plays the real rules forward with an autopilot driving the player car, then freezes the frame.

## Run it locally

```
cd game
python3 -m http.server 8080
```

Then open http://localhost:8080/index.html in a desktop browser.

## License

MIT. See LICENSE.
