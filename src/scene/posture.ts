import { GLOVE } from "../../shared/contact";
import { Quaternion, Vector3 } from "three";
import { clamp, mix, smooth, Spring } from "./kit/motion";
import { HARNESS, REACH, type Stage } from "./stage";

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const direction = new Vector3();
const turn = new Quaternion();

/** Joint targets in the supplied model's coordinates, in metres. +Z points out of the coat. */
export class Arm {
  readonly shoulder: Vector3;
  readonly elbow: Vector3;
  readonly wrist: Vector3;
  readonly palm: Vector3;
  readonly bend = new Vector3();
  readonly cuff = new Vector3();
  readonly hand = new Vector3();
  readonly rotation = new Quaternion();
  readonly curl = new Quaternion();
  private readonly rest: Vector3;

  constructor(readonly side: number) {
    this.shoulder = new Vector3(side * 0.217, 1.174, 0);
    this.elbow = new Vector3(side * 0.371, 1.024, 0.012);
    this.wrist = new Vector3(side * 0.485, 0.843, 0.02);
    this.palm = new Vector3(side * 0.545, 0.746, 0.024);
    this.rest = this.palm.clone().sub(this.wrist).normalize();
  }

  reach(stage: Stage, lag: number) {
    const { side, hand, cuff, bend, palm, shoulder } = this;
    const { grip, radius, santa, time, drop } = stage;
    const flight = santa.flight;
    const hover = (1 - grip) * (1 - clamp(drop));
    const loose = Math.sin(time * 3 + side * 0.9) * 0.014 * hover;
    const arc = radius + GLOVE.pad;
    // Sweep wide on the descent, scoop under the equator, then bring
    // the two palms squarely opposite one another as the cable tightens.
    const spread = GLOVE.open - 0.11 * hover + loose - 0.044 * santa.press * hover;
    const scoop = Math.sin(grip * Math.PI);
    hand.set(
      side * (mix(spread, arc, grip) + 0.025 * scoop),
      HARNESS + (0.04 + lag * hover) * (1 - grip),
      mix(0.44 + loose, REACH, 1 - hover) + 0.055 * scoop,
    );
    hand.add(stage.reachOffset);
    hand.lerp(direction.copy(palm).addScaledVector(Y, loose).addScaledVector(X, lag), 1 - flight);
    direction.set(side * mix(0.27, -0.12, grip), 0.06, 1).normalize();
    this.rotation.setFromUnitVectors(this.rest, direction).slerp(turn.identity(), 1 - flight);
    // Roll the knuckles so all four fingertips follow the tangent instead of cutting
    // diagonally through the shell. Flex them at the last moment to cradle the ball.
    this.rotation.premultiply(turn.setFromAxisAngle(direction, -side * 0.94 * flight));
    this.curl.setFromAxisAngle(Y, -side * 0.42 * grip);
    cuff.subVectors(this.wrist, palm).applyQuaternion(this.rotation).add(hand);
    // A bent elbow opens sideways, with the forearm curving back under the shoulder.
    bend.lerpVectors(shoulder, cuff, 0.5);
    bend.x += side * (0.12 - 0.035 * grip + 0.035 * scoop);
    bend.y -= 0.057;
    bend.lerp(this.elbow, 1 - flight);
  }
}

export class Posture {
  readonly arms = [new Arm(-1), new Arm(1)];
  readonly neck = new Vector3();
  readonly look = new Quaternion();
  readonly pom = new Vector3();
  readonly knees = [new Quaternion(), new Quaternion()];
  private lag = new Spring(0, 95, 11);
  private bounce = new Spring(0, 80, 9);

  update(stage: Stage) {
    const { santa, time, dt, grip, drop } = stage;
    const { flight, v, squash } = santa;
    const lag = this.lag.step(clamp(-v.x / 120, -0.07, 0.07), dt);
    const bounce = this.bounce.step(clamp(v.y / 90, -0.11, 0.11) + squash * 0.22, dt);
    const scan = Math.sin(time * 1.7) * 0.06 + stage.dizzy * Math.sin(time * 7) * 0.11;
    const brace = stage.phase === "grabbing" ? grip
      : stage.phase === "lifting" ? 1 - smooth(0, 0.45, stage.progress) : 0;
    const nod = Math.sin(time * 2.3) * 0.032 - stage.charge * 0.12 + stage.blast * 0.18 + 0.16 * brace;
    // Lift the chin clear of the collar in flight. Look down at the catch as the winch brakes.
    this.neck.set(0, 1.36 + flight * 0.104, 0.012 - flight * 0.022);
    this.look.setFromAxisAngle(X, mix(-0.13, -1.39 + clamp(drop) * 0.26, flight) + nod + bounce);
    this.look.multiply(turn.setFromAxisAngle(Y, scan - flight * (0.76 - 0.35 * clamp(drop)) + lag));
    for (const arm of this.arms) arm.reach(stage, lag);

    // One boot trails the other, both kick up to clear the back glass.
    const tuck = Math.max(smooth(-0.48, -2.08, santa.at.z), smooth(-1.75, -3.36, santa.at.x));
    for (const [i, knee] of this.knees.entries()) {
      const kick = Math.sin(time * 3.1 + i * Math.PI);
      const trail = 0.61 + 0.16 * kick + 0.14 * i + bounce + 0.55 * brace;
      knee.setFromAxisAngle(X, flight * mix(trail, 2.08 + 0.05 * kick + 0.07 * i, tuck) + 0.03 * kick);
    }

    // The felt follows the head, with just the tip lagging behind a swing.
    this.pom.set(0.264 + lag * 0.48, 0.07 + bounce * 0.45, -0.008 + scan * 0.4);
  }
}
