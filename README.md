# Ridgeback Haulage

Drive a loaded lorry along the backs of sleeping stone giants, above the clouds.
Open `index.html` in a browser to play. It is one self-contained file: no server, no downloads.

## How it works
- You start with 8 crates. Climb each giant's neck and leap its head to the next ridge.
- Each giant cleared pays £50 x crates x haul number. Landing level with the slope doubles it.
- Boulders, trees, spires, rough landings and falls cost crates. Glowing crates on the road win them back.
- The run ends when the last crate is gone.

| Key | Action |
| --- | --- |
| W / S (or up / down) | Drive, brake. In the air: nose down, nose up |
| A / D (or left / right) | Steer |
| Shift | Turbo (refills slowly, and fully after a clean landing) |
| Space | Handbrake |
| H, C, R, M, P | Horn, jump cameras on/off, reset (costs a crate), mute, pause |

Phones get on-screen buttons and drive forward automatically.

## Changing it
    npm install
    npm run dev      # http://localhost:5178, rebuilds on every refresh
    npm run build    # writes index.html
    node tools/drive-test.mjs   # autopilot physics check, no browser

- `src/track.js`: road shape, gap sizes, difficulty
- `src/physics.js`: engine power, grip, suspension
- `src/lorry.js`: the lorry model, colours and number plate text (in `textures.js`)
- `src/world.js`, `src/materials.js`: giants, forest, rock
- `src/render.js`: sky, cloud sea, dust, motion blur
- `src/main.js`: rules, scoring, cameras

Built with three.js (MIT) and the Bebas Neue and Barlow Condensed fonts (OFL). All models, textures and sounds are generated in code.
