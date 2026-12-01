const MB = 1024 ** 2;

/**
 * A total size limit for a store held in memory and saved as one JSON file
 * (notes, missions): each save stringifies all of it, so the whole has to
 * stay far below what JSON.stringify and a Pi's memory can take, even when
 * every record is at its own limit. Sizes are JSON lengths, per record id.
 */
export class ByteBudget {
  private readonly sizes = new Map<string, number>();

  constructor(readonly max: number) {}

  /** STORE_MAX_MB from the environment (at least 1), else DEFAULT_MB. */
  static fromEnv(name: string, defaultMb: number): ByteBudget {
    const mb = Number(process.env[name]);
    return new ByteBudget((Number.isFinite(mb) && mb >= 1 ? mb : defaultMb) * MB);
  }

  get total(): number {
    let sum = 0;
    for (const s of this.sizes.values()) sum += s;
    return sum;
  }

  /** Whether ID may take BYTES: always when it doesn't grow, else when the total stays within the limit. */
  fits(id: string, bytes: number): boolean {
    const old = this.sizes.get(id) ?? 0;
    return bytes <= old || this.total - old + bytes <= this.max;
  }

  set(id: string, bytes: number): void {
    this.sizes.set(id, bytes);
  }

  delete(id: string): void {
    this.sizes.delete(id);
  }

  clear(): void {
    this.sizes.clear();
  }
}
