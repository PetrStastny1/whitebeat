import type { Pose } from './athlete.ts'

/**
 * Procedural poses. Angles are in the character frame, relative to the parent bone: x bends forward
 * (negative: limb swings forward / up; positive: knee bends, torso leans forward), y turns, z spreads
 * sideways (positive: towards the character's left).
 */

/** Classic diagonal stride. `cycle` runs 0 … 1 over two pushes (left, right); `drive` 0 … 1 is effort. */
export function stride(cycle: number, drive: number, lean: number): Pose {
  const a = Math.sin(cycle * Math.PI * 2)
  const k = 0.35 + 0.65 * drive
  const thighL = -0.62 * a * k - 0.12
  const thighR = 0.62 * a * k - 0.12
  // The gliding (front) leg is bent, the kicking (back) leg nearly straight.
  const kneeL = 0.12 + 0.4 * Math.max(0, a) * k
  const kneeR = 0.12 + 0.4 * Math.max(0, -a) * k
  const armL = 0.85 * a * k
  const armR = -0.85 * a * k
  return {
    lie: 0,
    turn: 0,
    bones: {
      Hips: [0.42 + lean, 0.08 * a * k, 0],
      Abdomen: [0.08, 0, 0],
      Torso: [0.05, -0.12 * a * k, 0],
      Neck: [-0.28 - lean * 0.6, 0, 0],
      Head: [-0.1, 0, 0],
      UpperArmL: [armL - 0.15, 0, 0.12],
      UpperArmR: [armR - 0.15, 0, -0.12],
      LowerArmL: [-0.35 - 0.45 * Math.max(0, -a) * k, 0, 0],
      LowerArmR: [-0.35 - 0.45 * Math.max(0, a) * k, 0, 0],
      UpperLegL: [thighL, 0, 0.04],
      UpperLegR: [thighR, 0, -0.04],
      LowerLegL: [kneeL, 0, 0],
      LowerLegR: [kneeR, 0, 0],
      FootL: [0, 0, 0],
      FootR: [0, 0, 0],
    },
  }
}

/**
 * Skating (V2): each half of the cycle one leg pushes out to the side while the body rides the other ski, and
 * the arms double-pole with every leg push. `cycle` 0 … 1 covers a left and a right push; `drive` is effort,
 * `lean` the climb (more forward lean, shorter glide).
 */
export function skate(cycle: number, drive: number, lean: number): Pose {
  const a = Math.sin(cycle * Math.PI * 2)
  const pole = Math.sin(cycle * Math.PI * 4 + 0.6)
  const k = 0.45 + 0.55 * drive
  const pushL = Math.max(0, a) * k
  const pushR = Math.max(0, -a) * k
  // Poles: arms forward and high (pole plant), then pulled down past the hips.
  const reach = -0.55 - 0.75 * Math.max(0, pole) * k + 0.55 * Math.max(0, -pole) * k
  const crunch = 0.1 + 0.22 * Math.max(0, -pole) * k
  return {
    lie: 0,
    turn: 0,
    bones: {
      Hips: [0.46 + lean * 0.7 + crunch * 0.45, 0.12 * a * k, -0.1 * a * k],
      Abdomen: [0.05 + crunch * 0.3, 0, 0.04 * a * k],
      Torso: [0.03 + crunch * 0.2, -0.06 * a * k, 0],
      Neck: [-0.38 - lean * 0.6 - crunch, 0, 0],
      Head: [-0.12, 0, 0],
      UpperArmL: [reach, 0, 0.2],
      UpperArmR: [reach, 0, -0.2],
      LowerArmL: [-0.55 + Math.max(0, -pole) * 0.35, 0, 0],
      LowerArmR: [-0.55 + Math.max(0, -pole) * 0.35, 0, 0],
      // The pushing leg goes out and back, nearly straight; the gliding leg is bent under the body.
      UpperLegL: [-0.6 + pushL * 0.6, -0.12, 0.02 + pushL * 0.36],
      UpperLegR: [-0.6 + pushR * 0.6, 0.12, -0.02 - pushR * 0.36],
      LowerLegL: [0.95 - pushL * 0.7, 0, 0],
      LowerLegR: [0.95 - pushR * 0.7, 0, 0],
      FootL: [0, 0, 0],
      FootR: [0, 0, 0],
    },
  }
}

/** Downhill tuck: deep knees, chest on the thighs, fists forward, poles under the arms. */
export function tuck(wobble: number): Pose {
  return {
    lie: 0,
    turn: 0,
    bones: {
      Hips: [0.95, 0, 0],
      Abdomen: [0.2, 0, 0],
      Torso: [0.1, 0, 0],
      Neck: [-0.75, 0, 0],
      Head: [-0.25, 0, 0],
      UpperArmL: [-0.75, 0, 0.25],
      UpperArmR: [-0.75, 0, -0.25],
      LowerArmL: [-1.25, 0, 0],
      LowerArmR: [-1.25, 0, 0],
      UpperLegL: [-1.05 + wobble, 0, 0.06],
      UpperLegR: [-1.05 - wobble, 0, -0.06],
      LowerLegL: [1.55, 0, 0],
      LowerLegR: [1.55, 0, 0],
      FootL: [0, 0, 0],
      FootR: [0, 0, 0],
    },
  }
}

/** Standing still on the mat or at the start, rifle on the back. */
export function stand(breath: number): Pose {
  return {
    lie: 0,
    turn: 0,
    bones: {
      Hips: [0.08, 0, 0],
      Torso: [0.02 + breath * 0.03, 0, 0],
      Neck: [-0.05, 0, 0],
      UpperArmL: [-0.1, 0, 0.15],
      UpperArmR: [-0.1, 0, -0.15],
      LowerArmL: [-0.5, 0, 0],
      LowerArmR: [-0.5, 0, 0],
      UpperLegL: [-0.08, 0, 0.08],
      UpperLegR: [-0.08, 0, -0.08],
      LowerLegL: [0.16, 0, 0],
      LowerLegR: [0.16, 0, 0],
      FootL: [-0.08, 0, 0],
      FootR: [-0.08, 0, 0],
    },
  }
}

/** Prone: lying on the mat, chest up on the elbows, rifle forward to the target. */
export function prone(breath: number): Pose {
  return {
    lie: 1.42,
    turn: 0,
    bones: {
      Hips: [-0.28, 0, 0],
      Abdomen: [-0.22 - breath * 0.02, 0, 0],
      Torso: [-0.12, 0.08, 0],
      Neck: [-0.55, 0, 0],
      Head: [-0.15, 0.06, 0],
      UpperArmL: [-2.2, 0, 0.32],
      UpperArmR: [-2.1, 0, -0.38],
      LowerArmL: [-0.75, 0, -0.25],
      LowerArmR: [-0.55, 0, 0.3],
      UpperLegL: [0.05, 0, 0.2],
      UpperLegR: [0.05, 0, -0.2],
      LowerLegL: [0.05, 0, 0],
      LowerLegR: [0.05, 0, 0],
      FootL: [0.9, 0, 0],
      FootR: [0.9, 0, 0],
    },
  }
}

/** Standing shot: side-on, left arm under the fore-end, right elbow up, cheek on the stock. */
export function aimStanding(breath: number): Pose {
  return {
    lie: 0,
    turn: -0.9,
    bones: {
      Hips: [0, 0, -0.06],
      Abdomen: [-0.04, 0.1, 0],
      Torso: [-0.06 - breath * 0.02, 0.12, 0.04],
      Neck: [0.12, 0.62, 0],
      Head: [0.18, 0.12, -0.12],
      UpperArmL: [-1.3, 0.75, 0],
      UpperArmR: [0, 0.45, -1.3],
      LowerArmL: [-0.55, 0, 0],
      LowerArmR: [-1.95, 0, 0],
      UpperLegL: [-0.04, 0, 0.17],
      UpperLegR: [0.04, 0, -0.17],
      LowerLegL: [0.06, 0, 0],
      LowerLegR: [0.06, 0, 0],
      FootL: [0, 0.5, 0],
      FootR: [0, 0.5, 0],
    },
  }
}

/** A spectator cheering (arms up) or clapping. */
export function cheer(variant: number): Pose {
  const up = variant % 2 === 0
  return {
    lie: 0,
    turn: 0,
    bones: {
      Hips: [0.02, 0, 0],
      Neck: [-0.1, 0, 0],
      UpperArmL: up ? [-2.75, 0, 0.35] : [-1.0, 0, 0.25],
      UpperArmR: up ? [-2.75, 0, -0.35] : [-1.0, 0, -0.25],
      LowerArmL: up ? [-0.3, 0, 0] : [-1.2, 0, -0.5],
      LowerArmR: up ? [-0.3, 0, 0] : [-1.2, 0, 0.5],
      UpperLegL: [0, 0, 0.06],
      UpperLegR: [0, 0, -0.06],
    },
  }
}
