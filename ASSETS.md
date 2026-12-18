# Custom Pixel Art Asset Guide (`public/assets/`)

All game art uses a strict **1:1 pixel ratio** (no mixels) rendered with nearest-neighbor scaling (`imageSmoothingEnabled = false`) and follows the 32-color Galih palette.
Replacing placeholders is just overwriting the PNG files in `public/assets/` with your own pixel art matching the exact dimensions below.

## Characters (`32x32` px per frame)
Draw the visible character roughly `24x24` to `26x26` px centered inside the `32x32` box so it fits classic Pac-Man corridor proportions without clipping into walls.

| File | Dimensions | Notes |
| --- | --- | --- |
| `yuura.png` | `96x32` px | 3-frame horizontal strip (`32x32` each), facing **Right** (`ember` `#fe682b` main hero shared across both themes). Flipped/rotated automatically for Left, Up, and Down. |
| `galih-1.png` | `32x32` px | Blinky AI (relentless pursuer + Cruise Elroy) — nailed club red panda. |
| `galih-2.png` | `32x32` px | Pinky AI (4-tiles-ahead ambusher) — katana red panda. |
| `galih-3.png` | `32x32` px | Inky AI (flanking pincer) — iron/brass pistol red panda. |
| `galih-4.png` | `32x32` px | Clyde AI (opportunist, retreats within 8 tiles) — wooden hammer red panda. |
| `frightened.png` | `32x32` px | Shared panicked red panda (weapon dropped, `gem_dark`/`dusk`/`blossom`). |
| `frightened-flash.png` | `32x32` px | Shared blinking panic state near the end of frightened mode. |
| `eaten.png` | `32x32` px | Spirit eyes returning to the ghost house after being eaten. |

## Food & Collectibles (YoYu)
Shared across all 4 rotating maps.

| File | Dimensions | Notes |
| --- | --- | --- |
| `yoyu.png` | `16x16` px | Regular YoYu droplet (10 pts). `4x4` creamy yogurt drop centered so corridors stay clean. |
| `power-yoyu.png` | `16x16` px | Power YoYu mini bottle (50 pts). Short white-cap bottle with yellow label; blinks automatically. |
| `super-yoyu.png` | `24x24` px | Super YoYu bonus bottle (100–5,000 pts). Tall red-cap bottle with round golden label; spawns twice per stage. |

## Map & Maze Art (4 Rotating Maps, 2 Themes)
Stages rotate endlessly through 4 distinct `28x31` layouts, alternating themes every level:
- **Map 1 (`Sakura Courtyard`)** & **Map 3 (`Lantern Pavilion`)** — **Yozakura Ryokan**
- **Map 2 (`Clockwork Vault`)** & **Map 4 (`Obsidian Reliquary`)** — **Yozakura Kouboou**

You have two options for map artwork:

1. **Modular tilesets (default):**
   - Yozakura Ryokan: `wall-tiles.png` (`256x16`), `door.png` (`16x16`), `floor.png` (`16x16`)
   - Yozakura Kouboou: `wall-tiles-steampunk.png` (`256x16`), `door-steampunk.png` (`16x16`), `floor-steampunk.png` (`16x16`)
   - Each `wall-tiles*.png` contains 16 horizontal `16x16` tiles indexed `0..15` by 4-bit wall neighbor bitmask (`North=1`, `East=2`, `South=4`, `West=8`).
2. **Painted full-map PNGs (optional override):**
   - Drop `map-1.png` through `map-4.png` (`448x496` px each) into `public/assets/`. Whenever a map's PNG exists, the renderer automatically draws it in place of that map's modular tileset.

## Favicon & Discord Link Preview (`public/`)
- `public/favicon.png` (`32x32` px): Browser tab icon sliced from Frame 0 of `yuura.png`.
- `public/og-preview.png` (`600x315` px): OpenGraph / Discord embed banner.
- Whenever you finalize `public/assets/yuura.png` (or `galih-1.png` / YoYu sprites), run `npm run gen:meta` to regenerate both automatically, or overwrite them directly.

## Sound Effects (`public/audio/sfx/`)
Played via Web Audio API with a mute toggle (`M` key / `SFX` button). Overwrite any `.ogg` file below to swap individual sounds without touching code.

| File | Trigger | Source (Born4Yuu) |
| --- | --- | --- |
| `start.ogg` | Run start (`READY!`) | `SFX_Action_Showcase-card_Scene15.ogg` |
| `eat-yoyu.ogg` | Eat Regular YoYu (alternating pitch) | `SFX_UI_Menu.ogg` |
| `eat-power.ogg` | Eat Power YoYu | `sfx_glow.ogg` |
| `eat-super.ogg` | Eat Super YoYu bonus bottle | `SFX_Emoticon_Motion_Twinkle.ogg` |
| `eat-panda.ogg` | Eat frightened red panda (combo pitch ramp) | `SFX_Bite.ogg` |
| `extra-life.ogg` | Extra life awarded at 10,000 pts | `SFX_Emoticon_Motion_Heart.ogg` |
| `stage-clear.ogg` | Clear all pellets on a stage | `SE_Granted_01.ogg` |
| `death.ogg` | Caught by a red panda | `SFX_Action_Cartoonish-punch_Scene18.ogg` |
| `game-over.ogg` | Final life lost | `SFX_Expression_Dissapointed.ogg` |
| `ui-click.ogg` | UI / leaderboard toggle clicks | `SFX_Bottle_Click.ogg` |

## Background Music (`public/audio/bgm/`)
- `public/audio/bgm/bgm.ogg`: Loops seamlessly while a run is active, with its own mute toggle (`B` key / `BGM` button). Currently populated with
