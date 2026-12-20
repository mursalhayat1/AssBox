import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { WatchboxRepository } from '../server/repository';

interface RecordedLimit {
  table: string;
  limit: number;
}

/**
 * Minimal stand-in for the Supabase query builder: chains are no-ops that
 * resolve to the table's rows, and `limit` truncates like PostgREST does while
 * recording what each table asked for.
 */
function fakeSupabase(tables: Record<string, unknown[]>) {
  const limits: RecordedLimit[] = [];

  class Query {
    private rows: unknown[];

    constructor(private readonly table: string) {
      this.rows = [...(tables[table] ?? [])];
    }

    select() {
      return this;
    }

    eq() {
      return this;
    }

    not() {
      return this;
    }

    order() {
      return this;
    }

    range() {
      return this;
    }

    limit(value: number) {
      limits.push({ table: this.table, limit: value });
      this.rows = this.rows.slice(0, value);
      return this;
    }

    then<TResult1 = { data: unknown[]; error: null }, TResult2 = never>(
      onfulfilled?: ((value: { data: unknown[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve({ data: this.rows, error: null }).then(onfulfilled, onrejected);
    }
  }

  const client = {
    from: (table: string) => new Query(table),
  } as unknown as SupabaseClient;

  return { client, limits };
}

function favoriteRow(index: number) {
  return {
    tmdb_id: index,
    media_type: 'movie',
    title: `Favorite ${index}`,
    release_date: '2020-01-01',
  };
}

describe('getRecommendationSignals', () => {
  it('passes the 100 most recent favorites to For You instead of 50', async () => {
    const favorites = Array.from({ length: 120 }, (_, index) => favoriteRow(index + 1));
    const { client, limits } = fakeSupabase({ favorite_items: favorites });

    const signals = await new WatchboxRepository(client).getRecommendationSignals('user-1');

    expect(limits.filter((entry) => entry.table === 'favorite_items')).toEqual([
      { table: 'favorite_items', limit: 100 },
    ]);
    expect(signals.favorites).toHaveLength(100);
    expect(signals.favorites[0]).toEqual({ tmdbId: 1, mediaType: 'movie', title: 'Favorite 1', year: 2020 });
    expect(signals.favorites[99]).toEqual({ tmdbId: 100, mediaType: 'movie', title: 'Favorite 100', year: 2020 });
  });

  it('keeps every favorite in the exclusion set', async () => {
    const favorites = Array.from({ length: 60 }, (_, index) => favoriteRow(index + 1));
    const { client } = fakeSupabase({ favorite_items: favorites });

    const signals = await new WatchboxRepository(client).getRecommendationSignals('user-1');

    expect(signals.excludeTmdbIds).toHaveLength(60);
    expect(signals.excludeTmdbIds).toContain('movie:60');
  });
});
