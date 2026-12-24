export class Mutex {
  private locked = false;
  private waiting: Array<{
    fn: () => Promise<unknown>;
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
  }> = [];

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.locked) {
      this.locked = true;
      try {
        return await fn();
      } finally {
        this.locked = false;
        const next = this.waiting.shift();
        if (next !== undefined) {
          this.run(next.fn).then(next.resolve, next.reject).catch(() => {});
        }
      }
    }
    return await new Promise<T>((resolve, reject) => {
      this.waiting.push({ fn, resolve: resolve as (value: unknown) => void, reject: reject as (reason?: unknown) => void });
    });
  }
}
