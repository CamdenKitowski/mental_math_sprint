/** A critically damped spring: it eases towards `to` and can be redirected at any moment. */
export class Spring {
  value: number;
  to: number;
  private speed = 0;

  constructor(value: number) {
    this.value = value;
    this.to = value;
  }

  /** Advances by `dt` seconds; `time` is roughly how long a move takes. Returns whether it is still moving. */
  step(dt: number, time: number): boolean {
    const omega = 2 / time;
    const x = omega * dt;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const offset = this.value - this.to;
    const push = (this.speed + omega * offset) * dt;
    this.speed = (this.speed - omega * push) * decay;
    this.value = this.to + (offset + push) * decay;
    if (Math.abs(this.value - this.to) < 4e-4 && Math.abs(this.speed) < 4e-3) {
      this.snap();
      return false;
    }
    return true;
  }

  snap(): void {
    this.value = this.to;
    this.speed = 0;
  }
}
