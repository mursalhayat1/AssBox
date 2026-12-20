import type { RecommendationItem } from '@/services/recommendations';
import type { Movie } from '@/services/tmdb';

/** Convert a MovieBox RecommendationItem -> Movie shape for CarouselRow/MovieCard. */
export function recToMovie(item: RecommendationItem): Movie {
  return {
    id: item.tmdbId,
    title: item.title,
    name: item.title,
    poster_path: item.posterPath ?? null,
    backdrop_path: null,
    vote_average: item.voteAverage ?? 0,
    vote_count: 0,
    release_date: item.year ? `${item.year}-01-01` : undefined,
    first_air_date: item.year ? `${item.year}-01-01` : undefined,
    media_type: item.mediaType,
    overview: item.overview ?? '',
    genre_ids: [],
  };
}
