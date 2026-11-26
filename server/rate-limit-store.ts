import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';
import type { Store, Options, IncrementResponse } from 'express-rate-limit';

// Shared counters survive function suspension and apply across Vercel instances.
export class PostgresRateLimitStore implements Store {
  localKeys = false;
  private windowMs = 60000;
  constructor(
    private pool: Pool,
    public prefix: string,
    private secret: string,
  ) {}
  init(options: Options) {
    this.windowMs = options.windowMs;
  }
  private key(ip: string) {
    return `${this.prefix}:${createHmac('sha256', this.secret).update(ip).digest('hex')}`;
  }
  async increment(ip: string): Promise<IncrementResponse> {
    const result = await this.pool.query(
      `INSERT INTO rate_limits(key,hits,reset_at)
      VALUES($1,1,now()+$2*interval '1 millisecond')
      ON CONFLICT(key) DO UPDATE SET
        hits=CASE WHEN rate_limits.reset_at<=now() THEN 1 ELSE rate_limits.hits+1 END,
        reset_at=CASE WHEN rate_limits.reset_at<=now() THEN now()+$2*interval '1 millisecond' ELSE rate_limits.reset_at END
      RETURNING hits,reset_at`,
      [this.key(ip), this.windowMs],
    );
    return { totalHits: result.rows[0].hits, resetTime: result.rows[0].reset_at };
  }
  async decrement(ip: string) {
    await this.pool.query('UPDATE rate_limits SET hits=greatest(0,hits-1) WHERE key=$1', [
      this.key(ip),
    ]);
  }
  async resetKey(ip: string) {
    await this.pool.query('DELETE FROM rate_limits WHERE key=$1', [this.key(ip)]);
  }
}
