/** Frame budget in milliseconds while the view changes, and while it stands still. */
const MOVING = 22;
const STILL = 40;
const MAX_SAMPLES = 16;
const MAX_SHRINK = 4;

export interface Plan {
  samples: number;
  shrink: number;
}

/** Picks how much work to give the GPU each frame, based on how long the last frames took. */
export class Pacer {
  /** Milliseconds for one sample per pixel at full size. */
  private cost = MOVING;

  report(milliseconds: number, { samples, shrink }: Plan): void {
    const measured = (milliseconds * shrink * shrink) / samples;
    this.cost += (measured - this.cost) * 0.25;
  }

  plan(moving: boolean): Plan {
    if (moving) {
      const shrink = Math.ceil(Math.sqrt(this.cost / MOVING) * 2) / 2;
      return { samples: 1, shrink: Math.min(MAX_SHRINK, Math.max(1, shrink)) };
    }
    const samples = Math.floor(STILL / this.cost);
    return { samples: Math.min(MAX_SAMPLES, Math.max(1, samples)), shrink: 1 };
  }
}
