// PROTOCOL.md §7 — (src, pktid) dedup ring. Leaf endpoints need ≥128; we keep 256.
export class DedupRing {
  private keys: string[];
  private set = new Set<string>();
  private head = 0;
  hits = 0;
  misses = 0;

  constructor(private size = 256) {
    this.keys = new Array(size);
  }

  /** true = already seen (drop); false = new (now recorded). */
  seen(src: string, pktid: number): boolean {
    const k = `${src}:${pktid}`;
    if (this.set.has(k)) {
      this.hits++;
      return true;
    }
    const evict = this.keys[this.head];
    if (evict !== undefined) this.set.delete(evict);
    this.keys[this.head] = k;
    this.set.add(k);
    this.head = (this.head + 1) % this.size;
    this.misses++;
    return false;
  }
}
