import { ExtrudeGeometry, Path, Shape } from "three";

/**
 * Outlines of the marquee letters: advance width in thousandths of an em, then the path.
 * Traced from Lilita One (SIL Open Font License), the font the page already uses.
 */
const GLYPHS: Record<string, readonly [number, string]> = {
  "S": [531, "M76 244Q95 229 142 203Q188 177 230 177Q273 177 273 210Q273 225 261 236Q249 248 217 263Q185 278 169 286Q153 295 126 314Q100 334 86 355Q46 412 46 500Q46 588 112 648Q177 709 283 709Q355 709 416 694Q477 678 479 653Q479 650 479 647Q479 612 457 558Q435 505 426 499Q362 532 312 532Q261 532 261 496Q261 474 298 457Q306 453 321 446Q336 439 356 430Q375 420 398 406Q420 391 446 367Q499 317 499 235Q499 128 440 60Q381 -8 258 -10Q198 -10 150 0Q101 10 65 39Q29 68 29 109Q29 150 44 190Q59 231 76 244Z"],
  "A": [655, "M520 -2Q433 -2 426 26L393 155L234 155L205 31Q199 0 109 0Q61 0 38 6Q15 11 15 14L192 691Q192 699 329 699Q466 699 466 691L639 13Q639 6 593 2Q547 -2 520 -2ZM259 282L364 282L319 489L313 489Z"],
  "N": [648, "M598 22Q598 1 504 1Q410 1 402 16L235 328L235 17Q235 -1 142 -1Q50 -1 50 17L50 686Q50 701 129 701Q160 701 202 696Q243 690 252 675L412 367L412 681Q412 700 505 700Q598 700 598 681Z"],
  "T": [502, "M351 16Q351 -4 252 -4Q153 -4 153 16L153 518L33 518Q16 518 9 564Q6 586 6 609Q6 632 9 654Q16 700 33 700L468 700Q485 700 492 654Q495 632 495 609Q495 586 492 564Q485 518 468 518L351 518Z"],
  "C": [561, "M449 495Q444 495 438 500Q431 506 408 512Q384 519 367 519Q309 519 274 478Q238 437 238 352Q238 268 274 227Q311 186 367 186Q390 186 418 192Q447 199 459 211Q461 213 467 213Q473 213 490 190Q506 168 520 132Q534 95 534 75Q534 36 474 13Q414 -10 332 -10Q200 -10 115 83Q30 176 30 346Q30 515 118 612Q205 709 336 709Q409 709 464 688Q520 668 520 633Q520 598 494 546Q467 495 449 495Z"],
  "L": [435, "M40 59L40 681Q40 702 142 702Q243 702 243 681L243 191L397 191Q415 191 422 144Q425 121 425 97Q425 73 422 48Q414 0 396 0L88 0Q66 0 53 18Q40 36 40 59Z"],
  "W": [953, "M21 690Q18 701 122 701Q237 701 240 682L289 261L395 687Q400 702 473 702Q546 702 551 688L655 259L713 684Q715 695 759 699Q803 703 830 703Q935 703 932 689L811 26Q807 11 754 4Q701 -3 668 -3Q544 -3 538 25L470 300L396 26Q392 8 326 0Q292 -3 258 -3L194 0Q128 7 124 25Z"],
  "?": [584, "M227 198Q148 198 148 217L148 255Q148 300 223 370Q251 396 274 429Q298 462 298 489Q298 539 240 539Q183 539 125 501Q87 539 72 587Q66 603 66 616Q66 628 71 639Q79 665 146 688Q212 711 286 711Q398 711 454 663Q510 615 510 532Q510 494 492 458Q473 421 446 394Q420 366 394 342Q331 282 331 251L331 221Q331 209 294 204Q257 198 227 198ZM325 -4Q325 -10 242 -10Q160 -10 160 -5L160 152Q160 160 242 160Q325 160 325 155Z"],
};

export const advance = (letter: string) => (GLYPHS[letter]?.[0] ?? 260) / 1000;

/** A chunky extruded letter, one em tall, standing on its baseline and centred in x. */
export function letterGeometry(letter: string, depth: number, bevel: number, steps = 6) {
  const [width, outline] = GLYPHS[letter]!;
  const contours: Path[] = [];
  for (const [, command, numbers] of outline.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const n = numbers!.trim().split(" ").map((v) => Number(v) / 1000);
    const x = (i: number) => n[i]! - width / 2000;
    if (command === "M") contours.push(new Shape().moveTo(x(0), n[1]!) as Shape);
    const path = contours[contours.length - 1]!;
    if (command === "L") path.lineTo(x(0), n[1]!);
    if (command === "Q") path.quadraticCurveTo(x(0), n[1]!, x(2), n[3]!);
    if (command === "Z") path.closePath();
  }
  const [shape, ...holes] = contours;
  // In these letters every contour after the first is a hole, except the dot of "?".
  const solid = letter === "?" ? (contours as Shape[]) : [shape as Shape];
  if (letter !== "?") solid[0]!.holes.push(...holes);
  return new ExtrudeGeometry(solid, {
    depth,
    curveSegments: steps,
    bevelEnabled: bevel > 0,
    bevelSize: bevel * 0.5,
    bevelThickness: bevel,
    bevelSegments: 3,
  });
}
