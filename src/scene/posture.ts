import { clamp, mix, smooth } from "./kit/motion";
import { WAY, type Stage } from "./stage";

/**
 * Everything about Santa's body language, in his own space (origin at the belly button).
 * At rest he is beaming: this is the best job he has ever had.
 */
export const REST = {
  handLx: -1.5, handLy: -0.2, handLz: 0.6,
  handRx: 1.5, handRy: -0.2, handRz: 0.6,
  footLx: -0.55, footLy: -1.98, footLz: 0.2,
  footRx: 0.55, footRy: -1.98, footRz: 0.2,
  /** Elbows out, like the arms of a claw. */
  bow: 0,
  /** 1 lifts the long hat up like a third arm; its tip then goes to hatX, hatY, hatZ. */
  hat: 0,
  hatX: 0, hatY: 2.7, hatZ: 1.3,
  /** -1 pleading, 1 furious. */
  brow: -0.3,
  browLift: 0.4,
  /** 0 shut, 1 wide open. */
  lid: 0.95,
  squint: 0.22,
  lookX: 0,
  lookY: 0,
  pupil: 1.12,
  mouthOpen: 0.42,
  mouthWide: 1.05,
  /** -1 frown, 1 grin. */
  mouthCurve: 1,
  puff: 0,
  flush: 0.1,
  nod: -0.06,
  turn: 0,
  roll: 0,
  lean: 0,
  twist: 0,
  sway: 0,
  beard: 0.08,
  inflate: 0,
};
export type Posture = typeof REST;

type Hand = "L" | "R";
const hand = (p: Posture, which: Hand, x: number, y: number, z: number) => {
  const side = which === "L" ? -1 : 1;
  p[`hand${which}x`] = side * x;
  p[`hand${which}y`] = y;
  p[`hand${which}z`] = z;
};
const foot = (p: Posture, which: Hand, x: number, y: number, z: number) => {
  const side = which === "L" ? -1 : 1;
  p[`foot${which}x`] = side * x;
  p[`foot${which}y`] = y;
  p[`foot${which}z`] = z;
};
const both = (put: typeof hand, p: Posture, x: number, y: number, z: number) => {
  put(p, "L", x, y, z);
  put(p, "R", x, y, z);
};
const raise = (p: Posture, x: number, y: number, z: number) => {
  p.hat = 1;
  p.hatX = x;
  p.hatY = y;
  p.hatZ = z;
};

/** Ho, ho, ho: head back, mittens on a belly that will not hold still. */
function laugh(p: Posture, t: number) {
  const ho = Math.abs(Math.sin(t * 9));
  both(hand, p, 0.62, -0.3 + 0.1 * ho, 1.36);
  p.squint = 0.8;
  p.browLift = 0.7;
  p.mouthOpen = 0.6 + 0.4 * ho;
  p.mouthWide = 1.15;
  p.nod = -0.2 - 0.08 * ho;
  p.inflate = 0.35 * ho;
  p.beard = 0.25 * ho;
  p.flush = 0.3;
  p.footLy += 0.18 * ho;
  p.footRy += 0.18 * ho;
}

/** Shoulders up, mittens out, still smiling. */
function shrug(p: Posture, t: number) {
  both(hand, p, 1.62, 0.55 + 0.06 * Math.sin(t * 7), 0.9);
  p.roll = 0.16;
  p.browLift = 0.85;
  p.brow = -0.5;
  p.mouthOpen = 0.25;
  p.lookY = 0.1;
}

/** Showing off for whoever walks past. */
function show(p: Posture, t: number) {
  const beat = t % 13;
  p.lookX = Math.sin(t * 0.7) * 0.4;
  p.roll = Math.sin(t * 1.8) * 0.07;
  p.sway = Math.sin(t * 1.8) * 0.05;
  if (beat < 3.6) {
    // Waves with one mitten and, in case you missed it, his hat.
    const wave = Math.sin(t * 9);
    hand(p, "R", 1.55 + 0.34 * wave, 1.75 - 0.08 * Math.abs(wave), 0.8);
    raise(p, -1.0 - 0.45 * wave, 2.6, 1.25);
    p.mouthOpen = 0.55;
    p.roll = -0.1 + 0.05 * wave;
    p.lookX = 0;
  } else if (beat < 7) {
    // "Watch this. Claw!" Both mittens and the hat, open and shut.
    const snap = smooth(0.35, 0.6, (beat * 1.1) % 1) * (1 - smooth(0.88, 1, (beat * 1.1) % 1));
    both(hand, p, mix(1.75, 0.42, snap), mix(1.35, 1.6, snap) , mix(1.1, 1.75, snap));
    raise(p, 0, mix(2.75, 2.0, snap), mix(1.7, 2.0, snap));
    p.bow = 1;
    p.lookY = -0.1;
    p.browLift = 0.8;
    p.mouthOpen = mix(0.8, 0.35, snap);
    p.pupil = 1.3;
  } else if (beat < 9.6) laugh(p, t);
  else {
    // A little dance in mid-air.
    const step = Math.sin(t * 7);
    hand(p, "L", 1.5, 0.35 + 0.55 * step, 0.7);
    hand(p, "R", 1.5, 0.35 - 0.55 * step, 0.7);
    foot(p, "L", 0.6, -1.95 + 0.4 * Math.max(0, step), 0.45);
    foot(p, "R", 0.6, -1.95 + 0.4 * Math.max(0, -step), 0.45);
    p.sway = 0.12 * step;
    p.roll = -0.12 * step;
    p.squint = 0.6;
  }
}

/** The target pose for this instant. Pure: the rig adds the bounce. */
export function poseFor(stage: Stage, p: Posture): Posture {
  Object.assign(p, REST);
  const { time: t, phase, progress, since, charge, level, push, blast, dizzy, santa } = stage;
  const swing = clamp(santa.v.x / 9, -1, 1);
  const swingZ = clamp(santa.v.z / 9, -1, 1);
  const effort = Math.max(charge, level, blast * 0.8);

  // Arms out for balance, limbs trailing behind the swing.
  both(hand, p, 1.52, -0.05 + 0.1 * Math.sin(t * 2.1), 0.65);
  p.footLx -= swing * 0.55;
  p.footRx -= swing * 0.55;
  p.footLz -= swingZ * 0.6;
  p.footRz -= swingZ * 0.6;
  p.handLx -= swing * 0.25;
  p.handRx -= swing * 0.25;
  p.handLy += Math.max(0, swing) * 0.5;
  p.handRy += Math.max(0, -swing) * 0.5;
  p.lookX = swing * 0.8;
  p.turn = swing * 0.3;

  if (phase === "attract") show(p, t);

  if (phase === "aiming" || phase === "risking") {
    if (phase === "aiming" && effort < 0.1 && Math.abs(swing) + Math.abs(swingZ) < 0.12 && dizzy < 0.2) {
      // Hanging about, thrilled to be hanging about.
      p.roll = Math.sin(t * 1.6) * 0.1;
      p.lookX = Math.sin(t * 0.8) * 0.5;
      p.lookY = -0.5 * smooth(0.1, 0.9, Math.sin(t * 0.6));
      foot(p, "L", 0.55, -1.95, 0.2 + 0.35 * Math.sin(t * 2.6));
      foot(p, "R", 0.55, -1.95, 0.2 - 0.35 * Math.sin(t * 2.6));
    }
    if (phase === "risking") {
      // Rubbing his mittens at the big shiny box.
      const want = clamp((stage.jackpot.at.x - santa.at.x) / 4, -1, 1);
      p.lookX = want;
      p.turn = want * 0.4;
      p.lookY = -0.75;
      p.nod = 0.14;
      p.lid = 1;
      p.pupil = 1.45;
      p.browLift = 0.8;
      p.mouthOpen = 0.5;
      const rub = Math.sin(t * 16) * 0.12;
      hand(p, "L", 0.2, 0.0 + rub, 1.45);
      hand(p, "R", 0.2, 0.02 - rub, 1.45);
    }
    if (charge > 0.03) {
      // Fills up like a birthday balloon.
      p.puff = charge;
      p.inflate = charge;
      p.flush = 0.1 + charge * 0.8;
      p.browLift = 0.4 + charge * 0.6;
      p.lid = 1;
      p.squint = 0.3 * (1 - charge);
      p.pupil = mix(1.1, 0.8, charge);
      p.mouthOpen = 0.08;
      p.mouthWide = mix(0.8, 0.3, charge);
      p.mouthCurve = 0.5;
      both(hand, p, 1.55, 0.1 + 0.6 * charge, 0.6);
      p.roll = Math.sin(t * 38) * 0.05 * charge;
      p.lookX = push.x;
    } else if (level > 0.06) {
      p.mouthOpen = 0.45 + 0.6 * level;
      p.mouthWide = 0.95 + 0.2 * level;
      p.flush = 0.1 + level * 0.4;
      p.nod = -0.18 * level;
      p.beard = 0.3 * level;
      p.browLift = 0.5 + 0.3 * level;
    }
    if (blast > 0.12) {
      p.mouthOpen = 0.6 + 0.6 * blast;
      p.mouthWide = 1.1;
      p.mouthCurve = 0.7;
      p.squint = 0.65;
      p.nod = -0.25;
      p.beard = 0.7 * blast;
      p.puff = 0;
    }
    // Running in mid-air.
    if (effort > 0.05) {
      const step = t * (9 + 12 * effort);
      const size = 0.16 + 0.42 * effort;
      p.footLx += Math.sin(step) * size * 0.35;
      p.footLy += 0.25 * effort + Math.max(0, Math.sin(step)) * size;
      p.footLz += Math.cos(step) * size;
      p.footRx += Math.sin(step + Math.PI) * size * 0.35;
      p.footRy += 0.25 * effort + Math.max(0, Math.sin(step + Math.PI)) * size;
      p.footRz += Math.cos(step + Math.PI) * size;
      if (charge <= 0.03 && phase === "aiming") {
        p.handLy += 0.4 * Math.sin(step);
        p.handRy -= 0.4 * Math.sin(step);
      }
    }
    if (Math.abs(push.x) + Math.abs(push.z) > 0.2) {
      p.sway = -push.x * 0.12;
      p.lean = push.z * 0.14;
      p.turn = push.x * 0.35;
      p.lookX = push.x;
      p.lookY = -push.z * 0.4;
    }
    if (dizzy > 0.25 && charge < 0.2) {
      // Wheeeee.
      const d = smooth(0.25, 0.7, dizzy);
      p.roll += Math.sin(t * 5) * 0.28 * d;
      p.nod += Math.cos(t * 5) * 0.14 * d;
      p.lid = mix(p.lid, 1, d);
      p.squint = mix(p.squint, 0, d);
      p.browLift = mix(p.browLift, 0.8, d);
      p.mouthOpen = Math.max(p.mouthOpen, 0.75 * d);
      p.mouthWide = mix(p.mouthWide, 1, d);
      p.handLy = mix(p.handLy, 0.9, d * 0.6);
      p.handRy = mix(p.handRy, 0.9, d * 0.6);
    }
    if (stage.elf.windup > 0.35 && charge < 0.3) {
      // He has spotted a friend, and waves. He is not a quick learner.
      const [x, z] = WAY[stage.elf.dir];
      const wave = Math.sin(t * 13) * 0.2;
      p.lookX = -x;
      p.lookY = z > 0 ? 0.3 : -0.1;
      p.turn = -x * 0.5;
      p.lid = 1;
      p.browLift = 0.9;
      p.pupil = 0.9;
      p.mouthOpen = 0.6;
      if (z >= 0) hand(p, x > 0 ? "L" : "R", 1.5 + wave, 1.15, 0.8);
      else both(hand, p, 1.5 + wave, 1.15, 0.8);
    }
    if (santa.press > 0.15) {
      // Nose to the glass, both mittens flat on it: hello out there!
      const wall = clamp(santa.pressX * 1.2, -1, 1);
      const front = santa.pressZ;
      p.turn = wall * 0.75;
      p.roll = -wall * 0.12;
      p.squint = 0.55;
      p.mouthOpen = 0.6;
      p.mouthWide = 1.2;
      if (Math.abs(wall) > 0.5) hand(p, wall > 0 ? "R" : "L", 1.4, 0.75, 0.75);
      else both(hand, p, 1.15, 0.8, front > 0 ? 1.7 : 0.3);
    }
  }

  // Head first with everything open: two mittens and a hat.
  if (phase === "plunging") {
    const gulp = 1 - smooth(0.1, 0.26, progress);
    const open = smooth(0.22, 0.6, progress);
    both(hand, p, mix(1.35, 1.98, open), mix(1.3, 2.3, open), mix(0.9, 0.55, open));
    both(foot, p, mix(0.5, 0.62, open), mix(-1.5, -1.85, open), mix(0.75, -0.15, open));
    p.bow = 1;
    raise(p, 0, mix(2.6, 3.35, open), mix(1.3, 2.2, open));
    p.lid = 1;
    p.squint = 0;
    p.pupil = mix(0.75, 1.3, open);
    p.browLift = 1;
    p.brow = -0.35;
    p.lookY = open;
    p.mouthOpen = mix(0.35, 1, open);
    p.mouthWide = mix(0.7, 1.1, open);
    p.puff = 0.5 * gulp * smooth(0, 0.1, progress);
    p.nod = -0.12 * open;
    p.beard = 0.35 * open;
  }

  const empty = stage.carry === "nothing";
  if (phase === "grabbing" || (phase === "lifting" && !empty) || phase === "carrying") {
    // The rig glues mittens and hat to the present; this is the rest of him.
    const { dive } = santa;
    both(hand, p, mix(0.62, 0.7, dive), mix(-0.62, 2.8, dive), mix(1.85, 0.3, dive));
    raise(p, 0, 3.3, 0.95);
    p.bow = dive;
    p.lookY = dive;
    const kick = Math.sin(t * 11) * 0.22 * dive;
    foot(p, "L", 0.6, mix(-1.95, -1.6, dive) + kick, 0.35 * dive);
    foot(p, "R", 0.6, mix(-1.95, -1.6, dive) - kick, 0.35 * dive);
    p.flush = 0.1 + 0.4 * dive;
    p.nod = mix(-0.02, -0.1, dive);
    if (phase === "grabbing") {
      const bite = smooth(0.05, 0.35, progress);
      p.squint = 0.3 * bite;
      p.mouthOpen = mix(1, 0.5, bite);
      p.mouthWide = 1.15;
      p.pupil = 1.5;
      if (empty && progress > 0.45) {
        // Closed on nothing at all.
        p.squint = 0;
        p.lid = 1;
        p.mouthOpen = 0.3;
        p.mouthWide = 0.6;
        p.mouthCurve = 0.2;
      }
    } else if (phase === "lifting") {
      p.squint = 0.8 - 0.45 * dive;
      p.pupil = 1.3;
      p.mouthOpen = 0.55;
      p.mouthWide = 1.15;
      p.roll = Math.sin(t * 3) * 0.08;
    } else {
      // Rocks it like a baby and hums.
      const rock = Math.sin(t * 5);
      p.roll = 0.12 * rock;
      p.sway = -0.07 * rock;
      p.squint = 0.62;
      p.mouthOpen = 0.4 + 0.12 * Math.sin(t * 10);
      p.footLx -= 0.3 * rock;
      p.footRx -= 0.3 * rock;
      p.lookX = -0.4;
      p.flush = 0.35;
    }
  } else if (phase === "lifting") {
    // Comes up with three hands full of nothing, and finds that very funny.
    const { dive } = santa;
    const look = smooth(0.4, 0.55, progress);
    both(hand, p, mix(mix(0.4, 0.95, look), 0.8, dive), mix(0.05, 2.5, dive), mix(1.4, 0.7, dive));
    p.bow = dive;
    p.hat = dive;
    p.lookY = dive > 0.5 ? 1 : -0.8 * (1 - smooth(0.75, 0.9, progress));
    p.browLift = 0.9;
    p.mouthOpen = 0.2;
    p.mouthWide = 0.7;
    p.mouthCurve = 0.4;
    if (progress > 0.82) shrug(p, t);
  }

  if (phase === "dropping") {
    // Everything flies open at once. Then he hangs over to watch it go.
    const fling = smooth(0.06, 0.16, progress);
    const watch = smooth(0.2, 0.34, progress);
    both(hand, p, mix(0.8, mix(1.95, 1.5, watch), fling), mix(-0.5, mix(0.9, 0.5, watch), fling), mix(1.8, 1.0, fling));
    p.bow = 0.6;
    raise(p, 0.4, 2.7, 1.5);
    p.hat = fling * (1 - watch);
    p.lookY = -0.9;
    p.nod = 0.22 * watch;
    p.lean = 0.12 * watch;
    p.browLift = 0.9;
    p.lid = 1;
    p.pupil = 1.25;
    p.mouthOpen = 0.65;
    if (progress > 0.82) cheer(p, t, 0.6);
  }

  if (phase === "slipped") {
    if (since < 0.62) {
      // Whoops! Three hands grabbing at thin air.
      const flap = Math.sin(t * 26) * 0.24;
      hand(p, "L", 0.6, -0.45 + flap, 1.7);
      hand(p, "R", 0.6, -0.45 - flap, 1.7);
      raise(p, Math.sin(t * 24) * 0.5, 2.6, 1.7);
      p.lookY = -1;
      p.nod = 0.3;
      p.lid = 1;
      p.squint = 0;
      p.pupil = 0.6;
      p.brow = -1;
      p.browLift = 0.9;
      p.mouthOpen = 0.85;
      p.mouthWide = 0.62;
      p.mouthCurve = -0.4;
      p.footLy += 0.3;
      p.footLz = 0.6;
    } else shrug(p, t);
  }

  if (phase === "snatched") {
    const { dive } = santa;
    if (progress < 0.26) {
      // Claw still open, watching somebody else's mitten take it.
      both(hand, p, mix(0.95, 1.75, dive), mix(-0.2, 2.1, dive), 0.9);
      p.bow = dive;
      raise(p, 0, mix(2.6, 3.1, dive), 2.1);
      p.lookY = dive > 0.5 ? 0.9 : -0.9;
      p.lid = 1;
      p.browLift = 0.8;
      p.mouthOpen = 0.35;
      p.mouthCurve = 0.4;
      p.mouthWide = 0.7;
    } else if (progress < 0.62) {
      // Mittens to cheeks.
      both(hand, p, 0.98, 1.22, 1.12);
      raise(p, 0.9, 2.9, 1.2);
      p.lookY = dive > 0.5 ? 0.9 : -0.9;
      p.lid = 1;
      p.squint = 0;
      p.pupil = 0.65;
      p.brow = -0.9;
      p.browLift = 1;
      p.mouthOpen = 0.9;
      p.mouthWide = 0.62;
      p.mouthCurve = 0;
    } else {
      // Fair play. He waves back at the mitten.
      hand(p, "R", 1.45 + 0.3 * Math.sin(t * 12), 1.3, 1);
      p.lookY = -0.7;
      p.nod = 0.1;
      p.squint = 0.6;
      p.mouthOpen = 0.65;
    }
  }

  if (phase === "unwrapping") {
    const side = clamp((stage.toy.at.x - santa.at.x) / 3, -1, 1);
    if (!stage.toy.opened) {
      // Can hardly bear it.
      const shake = Math.sin(t * 24) * 0.06;
      both(hand, p, 0.6, 0.55 + shake, 1.35);
      p.lookX = 0.6;
      p.turn = 0.25;
      p.lookY = -0.3;
      p.lid = 1;
      p.pupil = 1.5;
      p.browLift = 0.9;
      p.mouthOpen = 0.45;
      p.sway = shake * 0.6;
    } else {
      cheer(p, t, 1);
      p.lookX = side;
      p.turn = side * 0.3;
    }
  }

  if (phase === "deciding") {
    // Mitten to chin, eyes going between the sure thing and the shiny thing.
    const tempted = Math.sin(since * 1.9) > -0.15;
    const toy = stage.toy.at.x > santa.at.x ? 1 : -1;
    hand(p, toy > 0 ? "L" : "R", 0.38, 0.6, 1.5);
    hand(p, toy > 0 ? "R" : "L", 1.7, tempted ? -0.25 : 0.5, 0.8);
    const box = clamp((stage.jackpot.at.x - santa.at.x) / 3, -1, 1);
    p.lookX = tempted ? box : toy;
    p.lookY = tempted ? -0.9 : -0.1;
    p.turn = p.lookX * 0.35;
    p.nod = tempted ? 0.18 : 0;
    p.lid = 1;
    p.pupil = tempted ? 1.45 : 1.1;
    p.browLift = tempted ? 0.9 : 0.4;
    p.mouthOpen = tempted ? 0.4 : 0.15;
    p.roll = 0.1 * toy;
  }

  if (phase === "coal") {
    if (since < 0.16) {
      // Eyes shut, mittens out, waiting for something wonderful.
      both(hand, p, 0.42, -0.15, 1.55);
      p.lid = 0;
      p.browLift = 0.7;
    } else if (since < 1.15) {
      const look = smooth(0.34, 0.5, since);
      both(hand, p, mix(1.5, 0.38, look), mix(0.9, -0.38, look), mix(0.7, 1.52, look));
      p.lid = 1;
      p.squint = 0;
      p.pupil = mix(0.5, 0.9, look);
      p.brow = -0.9;
      p.browLift = 0.9;
      p.mouthOpen = mix(0.6, 0.1, look);
      p.mouthCurve = -0.7;
      p.mouthWide = 0.6;
      p.nod = 0.2 * look;
      p.lookY = -0.9 * look;
    } else {
      // Then again, it is a present. He loves it.
      const rock = Math.sin(t * 5);
      both(hand, p, 0.42, 0.12, 1.42);
      p.roll = 0.2 + 0.08 * rock;
      p.nod = 0.1;
      p.squint = 0.85;
      p.browLift = 0.7;
      p.mouthOpen = 0.4;
      p.sway = 0.06 * rock;
    }
  }

  return p;
}

function cheer(p: Posture, t: number, amount: number) {
  const hop = Math.sin(t * 9);
  both(hand, p, 1.45 + 0.08 * hop, (1.5 + 0.16 * hop) * amount, 0.8);
  raise(p, 0.5 * hop, 2.65 + 0.12 * hop, 1.35);
  p.hat = amount;
  both(foot, p, 0.9, -1.75, 0.35);
  p.footLy += 0.3 * Math.max(0, hop);
  p.footRy += 0.3 * Math.max(0, -hop);
  p.browLift = 0.9;
  p.lid = 1;
  p.squint = 0.4;
  p.pupil = 1.25;
  p.mouthOpen = 0.9;
  p.mouthWide = 1.2;
  p.flush = 0.3;
  p.beard = 0.25;
  p.nod = -0.08;
  p.roll = hop * 0.08;
}
