import type { SupabaseClient } from '@supabase/supabase-js';
import type { ForYouUserData, RecommendationSeed } from './recommendations.js';

export const LIBRARY_STATUSES = ['Watching', 'Completed', 'Plan to Watch', 'On Hold', 'Dropped'] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
export type MediaType = 'movie' | 'tv';

/** Raw row shape shared by library, favorite and watchlist selects. */
interface RecommendationRow {
  tmdb_id?: unknown;
  media_type?: unknown;
  title?: unknown;
  release_date?: unknown;
  status?: unknown;
  tv_id?: unknown;
}

function recommendationYear(releaseDate: unknown): number | undefined {
  if (typeof releaseDate !== 'string') return undefined;
  const match = /^\s*(\d{4})/.exec(releaseDate);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1880 && year <= 2200 ? year : undefined;
}

function toRecommendationSeed(row: RecommendationRow): RecommendationSeed | null {
  const tmdbId = Number(row.tmdb_id);
  const mediaType = row.media_type;
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return null;
  if (mediaType !== 'movie' && mediaType !== 'tv') return null;

  const seed: RecommendationSeed = { tmdbId, mediaType };
  if (typeof row.title === 'string' && row.title.trim()) seed.title = row.title.trim();
  const year = recommendationYear(row.release_date);
  if (year !== undefined) seed.year = year;
  return seed;
}

function toRecommendationSeeds(rows: unknown): RecommendationSeed[] {
  if (!Array.isArray(rows)) return [];
  const seeds: RecommendationSeed[] = [];
  for (const row of rows) {
    const seed = toRecommendationSeed(row as RecommendationRow);
    if (seed) seeds.push(seed);
  }
  return seeds;
}

function dedupeSeeds(seeds: RecommendationSeed[]): RecommendationSeed[] {
  const seen = new Set<string>();
  const unique: RecommendationSeed[] = [];
  for (const seed of seeds) {
    const key = `${seed.mediaType}:${seed.tmdbId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(seed);
  }
  return unique;
}

export interface LibraryFilters {
  mediaType?: MediaType;
  status?: LibraryStatus;
  limit: number;
  sortBy: 'updated_at' | 'added_at' | 'user_rating' | 'title';
}

export class AssBoxDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssBoxDataError';
  }
}

function ensureNoError(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  if (error.code === 'PGRST116') throw new AssBoxDataError('No matching AssBox item was found for your account.');
  if (error.code === '23505') throw new AssBoxDataError('That title already exists in this AssBox list.');
  if (error.code === '23514' || error.code === '22P02') throw new AssBoxDataError('The requested AssBox values are not valid for the existing database schema.');
  throw new AssBoxDataError('AssBox could not complete the database request. Check the project schema and account permissions.');
}

export class WatchboxRepository {
  constructor(private readonly db: SupabaseClient) {}

  async listLibrary(userId: string, filters: LibraryFilters): Promise<unknown[]> {
    let query = this.db.from('library_items').select('*').eq('user_id', userId);
    if (filters.mediaType) query = query.eq('media_type', filters.mediaType);
    if (filters.status) query = query.eq('status', filters.status);
    const ascending = filters.sortBy === 'title';
    const { data, error } = await query
      .order(filters.sortBy, { ascending, nullsFirst: false })
      .limit(filters.limit);
    ensureNoError(error);
    return data ?? [];
  }

  async searchLibrary(
    userId: string,
    queryText: string,
    filters: Omit<LibraryFilters, 'sortBy'> & { minRating?: number; maxRating?: number; releaseYear?: number },
  ): Promise<unknown[]> {
    let query = this.db.from('library_items').select('*').eq('user_id', userId);
    if (queryText?.trim()) query = query.ilike('title', `%${queryText.trim()}%`);
    if (filters.mediaType) query = query.eq('media_type', filters.mediaType);
    if (filters.status) query = query.eq('status', filters.status);
    if (filters.minRating !== undefined) query = query.gte('user_rating', filters.minRating);
    if (filters.maxRating !== undefined) query = query.lte('user_rating', filters.maxRating);
    if (filters.releaseYear !== undefined) query = query.ilike('release_date', `${filters.releaseYear}%`);
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(filters.limit);
    ensureNoError(error);
    return data ?? [];
  }

  async listWatchlist(userId: string, mediaType?: MediaType, limit = 100): Promise<unknown[]> {
    let query = this.db.from('watchlist_items').select('*').eq('user_id', userId);
    if (mediaType) query = query.eq('media_type', mediaType);
    const { data, error } = await query.order('added_at', { ascending: false }).limit(limit);
    ensureNoError(error);
    return data ?? [];
  }

  async listFavorites(userId: string, mediaType?: MediaType, limit = 100): Promise<unknown[]> {
    let query = this.db.from('favorite_items').select('*').eq('user_id', userId);
    if (mediaType) query = query.eq('media_type', mediaType);
    const { data, error } = await query.order('added_at', { ascending: false }).limit(limit);
    ensureNoError(error);
    return data ?? [];
  }

  async getStatistics(userId: string): Promise<Record<string, unknown>> {
    const count = async (table: 'library_items' | 'watchlist_items' | 'favorite_items' | 'actor_favorites', column: 'status' | 'media_type' | null, value: string | null) => {
      let query = this.db.from(table).select('id', { count: 'exact', head: true }).eq('user_id', userId);
      if (column && value) query = query.eq(column, value);
      const { count: result, error } = await query;
      ensureNoError(error);
      return result ?? 0;
    };

    const [total, movies, tv, watchlist, favorites, actorFavorites, ...statusCounts] = await Promise.all([
      count('library_items', null, null),
      count('library_items', 'media_type', 'movie'),
      count('library_items', 'media_type', 'tv'),
      count('watchlist_items', null, null),
      count('favorite_items', null, null),
      count('actor_favorites', null, null),
      ...LIBRARY_STATUSES.map((status) => count('library_items', 'status', status)),
    ]);

    const { data: ratings, error: ratingError } = await this.db
      .from('library_items')
      .select('user_rating')
      .eq('user_id', userId)
      .not('user_rating', 'is', null)
      .order('updated_at', { ascending: false })
      .limit(1000);
    ensureNoError(ratingError);
    const ratingValues = (ratings ?? [])
      .map((row) => Number((row as { user_rating?: unknown }).user_rating))
      .filter((rating) => Number.isFinite(rating));

    const { data: recent, error: recentError } = await this.db
      .from('library_items')
      .select('id,title,tmdb_id,media_type,status,updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(1);
    ensureNoError(recentError);

    return {
      total,
      movies,
      tv_shows: tv,
      watchlist,
      favorites,
      favorite_actors: actorFavorites,
      by_status: Object.fromEntries(LIBRARY_STATUSES.map((status, index) => [status, statusCounts[index] ?? 0])),
      rated_items_in_sample: ratingValues.length,
      average_rating_in_sample: ratingValues.length
        ? Math.round((ratingValues.reduce((sum, rating) => sum + rating, 0) / ratingValues.length) * 10) / 10
        : null,
      rating_sample_limit: 1000,
      most_recent: recent?.[0] ?? null,
    };
  }

  async listEpisodeProgress(userId: string, tvId?: number, limit = 100): Promise<unknown[]> {
    let query = this.db.from('episode_progress').select('*').eq('user_id', userId);
    if (tvId !== undefined) query = query.eq('tv_id', tvId);
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(limit);
    ensureNoError(error);
    return data ?? [];
  }

  async listTrackedTitles(userId: string): Promise<Array<{ tmdb_id: number; media_type: MediaType; status: LibraryStatus }>> {
    const rows: Array<{ tmdb_id: number; media_type: MediaType; status: LibraryStatus }> = [];
    const pageSize = 1000;
    for (let page = 0; page < 20; page += 1) {
      const from = page * pageSize;
      const { data, error } = await this.db
        .from('library_items')
        .select('tmdb_id,media_type,status')
        .eq('user_id', userId)
        .range(from, from + pageSize - 1);
      ensureNoError(error);
      const batch = (data ?? []) as Array<{ tmdb_id: number; media_type: MediaType; status: LibraryStatus }>;
      rows.push(...batch);
      if (batch.length < pageSize) return rows;
    }
    throw new AssBoxDataError('The library is larger than this discovery operation can safely inspect.');
  }

  async topRatedTvItems(userId: string, limit = 100): Promise<unknown[]> {
    const { data, error } = await this.db
      .from('library_items')
      .select('*')
      .eq('user_id', userId)
      .eq('media_type', 'tv')
      .not('user_rating', 'is', null)
      .order('user_rating', { ascending: false, nullsFirst: false })
      .limit(limit);
    ensureNoError(error);
    return data ?? [];
  }

  /**
   * Personalization signals for MovieBox recommendations.
   *
   * Seeds come from favorites (most recent first), rated library items
   * (rating desc) and recent viewing (`episode_progress` first, then library
   * items in progress), and the exclusion set carries every seeded, library
   * and watchlist title so a recommendation can never be something the user
   * already has.
   */
  async getRecommendationSignals(userId: string): Promise<ForYouUserData> {
    const [favoriteResult, ratedResult, progressResult, libraryRows, watchlistRows] = await Promise.all([
      this.db
        .from('favorite_items')
        .select('tmdb_id,media_type,title,release_date')
        .eq('user_id', userId)
        .order('added_at', { ascending: false })
        .limit(100),
      this.db
        .from('library_items')
        .select('tmdb_id,media_type,title,release_date')
        .eq('user_id', userId)
        .not('user_rating', 'is', null)
        .order('user_rating', { ascending: false, nullsFirst: false })
        .limit(50),
      this.db
        .from('episode_progress')
        .select('tv_id')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(200),
      this.allUserRows('library_items', 'tmdb_id,media_type,title,release_date,status', userId, 'updated_at'),
      this.allUserRows('watchlist_items', 'tmdb_id,media_type', userId, 'added_at'),
    ]);

    ensureNoError(favoriteResult.error);
    ensureNoError(ratedResult.error);
    ensureNoError(progressResult.error);

    const favorites = dedupeSeeds(toRecommendationSeeds(favoriteResult.data));
    const rated = dedupeSeeds(toRecommendationSeeds(ratedResult.data));
    const watched = dedupeSeeds(toRecommendationSeeds(libraryRows));

    const libraryByKey = new Map(watched.map((seed) => [`${seed.mediaType}:${seed.tmdbId}`, seed]));
    const progressSeeds: RecommendationSeed[] = [];
    const progressIds: number[] = [];
    for (const row of (progressResult.data ?? []) as RecommendationRow[]) {
      const tvId = Number(row.tv_id);
      if (!Number.isSafeInteger(tvId) || tvId <= 0) continue;
      progressIds.push(tvId);
      progressSeeds.push(libraryByKey.get(`tv:${tvId}`) ?? { tmdbId: tvId, mediaType: 'tv' });
    }
    const inProgress = libraryRows
      .filter((row) => row.status === 'Watching')
      .map(toRecommendationSeed)
      .filter((seed): seed is RecommendationSeed => seed !== null);
    const recentlyWatched = dedupeSeeds([...progressSeeds, ...inProgress]);

    const excluded = new Set<string>();
    for (const seed of [...favorites, ...rated, ...watched]) excluded.add(`${seed.mediaType}:${seed.tmdbId}`);
    for (const tvId of progressIds) excluded.add(`tv:${tvId}`);
    for (const row of watchlistRows) {
      const seed = toRecommendationSeed(row);
      if (seed) excluded.add(`${seed.mediaType}:${seed.tmdbId}`);
    }

    return { favorites, rated, recentlyWatched, watched, excludeTmdbIds: [...excluded] };
  }

  /** Pages through every row of a user-owned table, newest first. */
  private async allUserRows(
    table: 'library_items' | 'watchlist_items',
    columns: string,
    userId: string,
    orderBy: 'updated_at' | 'added_at',
  ): Promise<RecommendationRow[]> {
    const rows: RecommendationRow[] = [];
    const pageSize = 1000;
    for (let page = 0; page < 20; page += 1) {
      const from = page * pageSize;
      const { data, error } = await this.db
        .from(table)
        .select(columns)
        .eq('user_id', userId)
        .order(orderBy, { ascending: false })
        .range(from, from + pageSize - 1);
      ensureNoError(error);
      const batch = (data ?? []) as RecommendationRow[];
      rows.push(...batch);
      if (batch.length < pageSize) return rows;
    }
    throw new AssBoxDataError('The AssBox library is larger than recommendations can safely inspect.');
  }

  async addToWatchlist(userId: string, item: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db
      .from('watchlist_items')
      .upsert({ ...item, user_id: userId }, { onConflict: 'user_id,tmdb_id,media_type' })
      .select('*')
      .single();
    ensureNoError(error);
    if (!data) throw new AssBoxDataError('Watchlist item was not returned after saving.');
    return data;
  }

  async removeFromWatchlist(userId: string, tmdbId: number, mediaType: MediaType): Promise<{ title: string | null }> {
    const { data, error } = await this.db
      .from('watchlist_items')
      .delete({ count: 'exact' })
      .eq('user_id', userId)
      .eq('tmdb_id', tmdbId)
      .eq('media_type', mediaType)
      .select('title');
    ensureNoError(error);
    if (!data?.length) throw new AssBoxDataError('No matching watchlist title was found for your account.');
    return { title: (data[0] as { title?: string | null }).title ?? null };
  }

  async addToLibrary(userId: string, item: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db
      .from('library_items')
      .upsert({ ...item, user_id: userId }, { onConflict: 'user_id,tmdb_id,media_type' })
      .select('*')
      .single();
    ensureNoError(error);
    if (!data) throw new AssBoxDataError('Library item was not returned after saving.');
    return data;
  }

  async updateLibraryItem(userId: string, tmdbId: number, mediaType: MediaType, updates: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db
      .from('library_items')
      .update(updates)
      .eq('user_id', userId)
      .eq('tmdb_id', tmdbId)
      .eq('media_type', mediaType)
      .select('*')
      .maybeSingle();
    ensureNoError(error);
    if (!data) throw new AssBoxDataError('No matching library title was found for your account.');
    return data;
  }

  async getTitleDetails(userId: string, tmdbId: number, mediaType: MediaType): Promise<{
    library_item: unknown | null;
    is_watchlist: boolean;
    is_favorite: boolean;
    episode_progress: unknown[];
  }> {
    const [libRes, wlRes, favRes, progRes] = await Promise.all([
      this.db.from('library_items').select('*').eq('user_id', userId).eq('tmdb_id', tmdbId).eq('media_type', mediaType).maybeSingle(),
      this.db.from('watchlist_items').select('id').eq('user_id', userId).eq('tmdb_id', tmdbId).eq('media_type', mediaType).maybeSingle(),
      this.db.from('favorite_items').select('id').eq('user_id', userId).eq('tmdb_id', tmdbId).eq('media_type', mediaType).maybeSingle(),
      mediaType === 'tv'
        ? this.db.from('episode_progress').select('*').eq('user_id', userId).eq('tv_id', tmdbId).order('season_number', { ascending: true }).order('episode_number', { ascending: true })
        : Promise.resolve({ data: [] as unknown[], error: null }),
    ]);

    ensureNoError(libRes.error);
    ensureNoError(wlRes.error);
    ensureNoError(favRes.error);
    ensureNoError(progRes.error);

    return {
      library_item: libRes.data ?? null,
      is_watchlist: Boolean(wlRes.data),
      is_favorite: Boolean(favRes.data),
      episode_progress: (progRes.data ?? []) as unknown[],
    };
  }

  async listActorFavorites(userId: string, limit = 100): Promise<unknown[]> {
    const { data, error } = await this.db.from('actor_favorites').select('*').eq('user_id', userId).order('added_at', { ascending: false }).limit(limit);
    ensureNoError(error);
    return data ?? [];
  }

  async addFavoriteTitle(userId: string, item: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db
      .from('favorite_items')
      .upsert({ ...item, user_id: userId }, { onConflict: 'user_id,tmdb_id,media_type' })
      .select('*')
      .single();
    ensureNoError(error);
    if (!data) throw new AssBoxDataError('Favorite item was not returned after saving.');
    return data;
  }

  async removeFavoriteTitle(userId: string, tmdbId: number, mediaType: MediaType): Promise<{ removed: boolean }> {
    const { data, error } = await this.db
      .from('favorite_items')
      .delete({ count: 'exact' })
      .eq('user_id', userId)
      .eq('tmdb_id', tmdbId)
      .eq('media_type', mediaType)
      .select('id');
    ensureNoError(error);
    if (!data?.length) throw new AssBoxDataError('No matching favorite title was found for your account.');
    return { removed: true };
  }

  async addFavoriteActor(userId: string, item: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.db
      .from('actor_favorites')
      .upsert({ ...item, user_id: userId }, { onConflict: 'user_id,person_id' })
      .select('*')
      .single();
    ensureNoError(error);
    if (!data) throw new AssBoxDataError('Favorite actor was not returned after saving.');
    return data;
  }

  async removeFavoriteActor(userId: string, personId: number): Promise<{ removed: boolean }> {
    const { data, error } = await this.db
      .from('actor_favorites')
      .delete({ count: 'exact' })
      .eq('user_id', userId)
      .eq('person_id', personId)
      .select('id');
    ensureNoError(error);
    if (!data?.length) throw new AssBoxDataError('No matching favorite actor was found for your account.');
    return { removed: true };
  }

  async updateEpisodeProgress(
    userId: string,
    progress: { tv_id: number; season_number: number; episode_number: number; watched?: boolean; position_secs?: number; duration_secs?: number },
  ): Promise<unknown> {
    const { data, error } = await this.db
      .from('episode_progress')
      .upsert({ ...progress, user_id: userId }, { onConflict: 'user_id,tv_id,season_number,episode_number' })
      .select('*')
      .single();
    ensureNoError(error);
    if (!data) throw new AssBoxDataError('Episode progress was not returned after saving.');
    return data;
  }
}
