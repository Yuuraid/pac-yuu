export interface GameAssets {
  player: HTMLImageElement;
  blinky: HTMLImageElement;
  pinky: HTMLImageElement;
  inky: HTMLImageElement;
  clyde: HTMLImageElement;
  frightened: HTMLImageElement;
  frightenedFlash: HTMLImageElement;
  eaten: HTMLImageElement;
  pellet: HTMLImageElement;
  powerPellet: HTMLImageElement;
  bonus: HTMLImageElement;
  // Ryokan theme tiles
  wallTilesRyokan: HTMLImageElement;
  doorRyokan: HTMLImageElement;
  floorRyokan: HTMLImageElement;
  // Steampunk theme tiles
  wallTilesSteampunk: HTMLImageElement;
  doorSteampunk: HTMLImageElement;
  floorSteampunk: HTMLImageElement;
  /** Optional full-map PNG overrides (map-1.png .. map-4.png, 448x496). */
  customMaps: (HTMLImageElement | null)[];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load asset: ${src}`));
    img.src = src;
  });
}

function loadOptionalImage(src: string): Promise<HTMLImageElement | null> {
  return loadImage(src).catch(() => null);
}

export async function loadAssets(): Promise<GameAssets> {
  const [
    player,
    blinky,
    pinky,
    inky,
    clyde,
    frightened,
    frightenedFlash,
    eaten,
    pellet,
    powerPellet,
    bonus,
    wallTilesRyokan,
    doorRyokan,
    floorRyokan,
    wallTilesSteampunk,
    doorSteampunk,
    floorSteampunk,
    map1,
    map2,
    map3,
    map4,
  ] = await Promise.all([
    loadImage("/assets/yuura.png"),
    loadImage("/assets/galih-1.png"),
    loadImage("/assets/galih-2.png"),
    loadImage("/assets/galih-3.png"),
    loadImage("/assets/galih-4.png"),
    loadImage("/assets/frightened.png"),
    loadImage("/assets/frightened-flash.png"),
    loadImage("/assets/eaten.png"),
    loadImage("/assets/yoyu.png"),
    loadImage("/assets/power-yoyu.png"),
    loadImage("/assets/super-yoyu.png"),
    loadImage("/assets/wall-tiles.png"),
    loadImage("/assets/door.png"),
    loadImage("/assets/floor.png"),
    loadImage("/assets/wall-tiles-steampunk.png"),
    loadImage("/assets/door-steampunk.png"),
    loadImage("/assets/floor-steampunk.png"),
    loadOptionalImage("/assets/map-1.png"),
    loadOptionalImage("/assets/map-2.png"),
    loadOptionalImage("/assets/map-3.png"),
    loadOptionalImage("/assets/map-4.png"),
  ]);

  return {
    player,
    blinky,
    pinky,
    inky,
    clyde,
    frightened,
    frightenedFlash,
    eaten,
    pellet,
    powerPellet,
    bonus,
    wallTilesRyokan,
    doorRyokan,
    floorRyokan,
    wallTilesSteampunk,
    doorSteampunk,
    floorSteampunk,
    customMaps: [map1, map2, map3, map4],
  };
}
