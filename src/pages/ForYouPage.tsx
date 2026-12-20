import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, Heart, RefreshCw, Sparkles } from 'lucide-react';
import Navbar from '@/components/layouts/Navbar';
import Footer from '@/components/layouts/Footer';
import HeroBanner from '@/components/movie/HeroBanner';
import CarouselRow from '@/components/movie/CarouselRow';
import MovieCard from '@/components/movie/MovieCard';
import MovieCardSkeleton from '@/components/movie/MovieCardSkeleton';
import Silk from '@/components/ui/Silk';
import { useAuth } from '@/contexts/AuthContext';
import {
  getMovieDetails,
  getTVDetails,
  type Movie,
} from '@/services/tmdb';
import { getFavorites, type FavoriteItem } from '@/lib/supabase/favorites';
import PageMeta from '@/components/common/PageMeta';
import { noindexMetadata } from '@/lib/seo';
import { useForYouRecommendations } from '@/hooks/useRecommendations';
import { useLibrarySet, excludeLibrary } from '@/hooks/useLibrarySet';
import { recToMovie } from '@/lib/recommendations-to-movie';

// â”€â”€ Convert FavoriteItem â†’ Movie shape â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function favToMovie(f: FavoriteItem): Movie {
  return {
    id: f.tmdb_id,
    title: f.title,
    name: f.title,
    poster_path: f.poster_path,
    backdrop_path: f.backdrop_path,
    vote_average: f.vote_average,
    vote_count: 0,
    release_date: f.release_date ?? undefined,
    first_air_date: f.release_date ?? undefined,
    media_type: f.media_type,
    overview: '',
    genre_ids: [],
  };
}

// â”€â”€ Liquid-glass button style â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const glassBtn: React.CSSProperties = {
  backdropFilter: 'blur(20px) saturate(180%)',
  WebkitBackdropFilter: 'blur(20px) saturate(180%)',
  background: 'linear-gradient(135deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.08) 100%)',
  border: '1px solid rgba(255,255,255,0.22)',
  boxShadow: '0 4px 24px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.28)',
  transition: 'filter 200ms ease, transform 150ms ease',
};

// â”€â”€ My Favorites row â€” clicking a card scrolls to its rec section â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function FavoritesScrollRow({
  movies,
  onCardClick,
}: {
  movies: Movie[];
  onCardClick: (tmdbId: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canLeft,  setCanLeft]  = useState(false);
  const [canRight, setCanRight] = useState(true);

  const updateState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 0);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const scroll = (dir: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir === 'left' ? -(el.clientWidth * 0.75) : el.clientWidth * 0.75, behavior: 'smooth' });
  };

  return (
    <section>
      <div className="flex items-center justify-between px-4 md:px-6 mb-4">
        <div>
          <p className="text-[10px] font-semibold tracking-widest uppercase mb-0.5"
            style={{ color: 'rgba(255,255,255,0.38)' }}>My Library</p>
          <h2 className="text-base md:text-lg font-bold text-white flex items-center gap-2">
            My Favorites
            <Heart className="w-4 h-4 text-red-400 fill-red-400" />
          </h2>
        </div>
        <Link to="/library"
          className="flex items-center gap-1 text-xs font-medium shrink-0 transition-colors"
          style={{ color: 'rgba(255,255,255,0.45)' }}
          onMouseEnter={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.9)')}
          onMouseLeave={e => (e.currentTarget.style.color = 'rgba(255,255,255,0.45)')}>
          View All <ArrowRight className="w-3 h-3" />
        </Link>
      </div>

      <div className="relative group/fav">
        {/* â† left arrow */}
        <button onClick={() => scroll('left')} disabled={!canLeft} aria-label="Scroll left"
          className="absolute left-0 top-0 bottom-2 z-10 w-14 flex items-center justify-center
            opacity-0 group-hover/fav:opacity-100 disabled:!opacity-0
            transition-opacity duration-200 pointer-events-none group-hover/fav:pointer-events-auto"
          style={{ background: 'linear-gradient(to right, rgba(8,22,25,0.80) 0%, transparent 100%)' }}>
          <div className="w-9 h-9 rounded-full flex items-center justify-center text-white" style={glassBtn}>
            <ChevronLeft className="w-4 h-4" />
          </div>
        </button>

        <div ref={scrollRef} onScroll={updateState}
          className="flex gap-3 overflow-x-auto hide-scrollbar px-4 md:px-6 pb-2">
          {movies.map(movie => (
            <div
              key={movie.id}
              className="group/card shrink-0 w-[220px] md:w-[260px] cursor-pointer"
              onClick={e => { e.preventDefault(); e.stopPropagation(); onCardClick(movie.id); }}
              title={`See recommendations for "${movie.title ?? movie.name}"`}
            >
              <MovieCard movie={movie} mediaType={movie.media_type === 'tv' ? 'tv' : 'movie'} />
              {/* "See recommendations" hint â€” fades in on card hover */}
              <p className="text-[10px] text-center mt-1 opacity-0 group-hover/card:opacity-100 transition-opacity duration-200"
                style={{ color: 'rgba(160,172,186,0.85)' }}>
                â†“ See recommendations
              </p>
            </div>
          ))}
          <div className="shrink-0 w-4 md:w-6" aria-hidden="true" />
        </div>

        {/* â†’ right arrow */}
        <button onClick={() => scroll('right')} disabled={!canRight || movies.length === 0}
          aria-label="Scroll right"
          className="absolute right-0 top-0 bottom-2 z-10 w-14 flex items-center justify-center
            opacity-0 group-hover/fav:opacity-100 disabled:!opacity-0
            transition-opacity duration-200 pointer-events-none group-hover/fav:pointer-events-auto"
          style={{ background: 'linear-gradient(to left, rgba(8,22,25,0.80) 0%, transparent 100%)' }}>
          <div className="w-9 h-9 rounded-full flex items-center justify-center text-white" style={glassBtn}>
            <ChevronRight className="w-4 h-4" />
          </div>
        </button>
      </div>
    </section>
  );
}

// Loading skeleton for one recommendation row
function SectionSkeleton() {
  return (
    <section aria-hidden="true">
      <div className="px-4 md:px-6 mb-4">
        <div className="h-4 w-44 rounded bg-white/10 animate-pulse" />
      </div>
      <div className="flex gap-3 overflow-hidden px-4 md:px-6 pb-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="shrink-0 w-[160px] md:w-[260px]">
            <MovieCardSkeleton />
          </div>
        ))}
      </div>
    </section>
  );
}

// MovieBox-powered sections - only mounted for signed-in users so the
// personalized API is never requested for guests.
function ForYouSections() {
  const { sections, loading, error, refresh } = useForYouRecommendations();
  // Hide titles already in the library from the recommendation rows.
  const libSet = useLibrarySet();

  if (loading && sections.length === 0) {
    return (
      <>
        <SectionSkeleton />
        <SectionSkeleton />
      </>
    );
  }

  return (
    <>
      {error && (
        <div className="px-4 md:px-6">
          <div className="flex flex-wrap items-center gap-3 rounded-xl px-4 py-3"
            style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.10)' }}>
            <p className="text-sm" style={{ color: 'rgba(255,255,255,0.55)' }}>{error}</p>
            <button
              onClick={refresh}
              className="ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white"
              style={glassBtn}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        </div>
      )}

      {!error && !loading && sections.length === 0 && (
        <p className="px-4 md:px-6 text-sm text-white/40">
          No recommendations yet - favorite a few more titles to see suggestions here.
        </p>
      )}

      {sections.map(section => {
        const movies = excludeLibrary(section.items.map(recToMovie), libSet, 'auto');
        // Hide the whole section when every title in it is already in the library.
        if (movies.length === 0) return null;
        return (
          <div key={section.id} id={`rec-section-${section.id}`} className="scroll-mt-6">
            <CarouselRow title={section.title} movies={movies} />
          </div>
        );
      })}
    </>
  );
}

// Glass sign-in prompt shown instead of personalized sections for guests
function SignInPrompt() {
  return (
    <div className="px-4 md:px-6">
      <div
        className="flex flex-col items-center text-center gap-3 rounded-2xl px-6 py-10"
        style={{
          backdropFilter: 'blur(20px) saturate(180%)',
          WebkitBackdropFilter: 'blur(20px) saturate(180%)',
          background: 'linear-gradient(135deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.04) 100%)',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: '0 4px 24px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.18)',
        }}
      >
        <div
          className="w-12 h-12 rounded-full flex items-center justify-center"
          style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)' }}
        >
          <Sparkles className="w-6 h-6 text-white/70" />
        </div>
        <h2 className="text-lg font-bold text-white">Sign in to get personal recommendations</h2>
        <p className="text-sm text-white/45 max-w-sm">
          We tune your For You sections to the movies and shows you love.
        </p>
        <Link
          to="/login"
          className="mt-2 px-5 py-2.5 rounded-full text-sm font-semibold text-white transition-transform active:scale-95"
          style={glassBtn}
        >
          Sign In
        </Link>
      </div>
    </div>
  );
}

// â”€â”€ Page â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export default function ForYouPage() {
  const { user, loading: authLoading } = useAuth();
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [hydrated, setHydrated]   = useState<FavoriteItem[]>([]);

  // Load favorites
  useEffect(() => {
    if (!user) return;
    getFavorites().then(favs => {
      setFavorites(favs);
      setHydrated(favs);
    }).catch(() => {});
  }, [user]);

  // Hydrate missing backdrop_path from TMDB for legacy favorites
  useEffect(() => {
    if (favorites.length === 0) return;
    const missing = favorites.filter(f => !f.backdrop_path);
    if (missing.length === 0) return;

    Promise.allSettled(
      missing.map(f =>
        (f.media_type === 'tv' ? getTVDetails(f.tmdb_id) : getMovieDetails(f.tmdb_id))
          .then(detail => ({ tmdb_id: f.tmdb_id, backdrop_path: detail.backdrop_path ?? null }))
      )
    ).then(results => {
      const backdrops: Record<number, string | null> = {};
      for (const r of results) {
        if (r.status === 'fulfilled') backdrops[r.value.tmdb_id] = r.value.backdrop_path;
      }
      setHydrated(prev =>
        prev.map(f =>
          f.backdrop_path == null && backdrops[f.tmdb_id] !== undefined
            ? { ...f, backdrop_path: backdrops[f.tmdb_id] }
            : f
        )
      );
    });
  }, [favorites]);

  const allHeroMovies = hydrated.map(favToMovie);
  // Hero shows favorites - these are intentionally kept (user chose them).
  const heroMovies  = allHeroMovies;
  // Favorites row cards scroll to the recommendation sections below
  const scrollToRecommendations = useCallback(() => {
    const el = document.getElementById('for-you-recommendations');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  return (
    <div className="relative min-h-screen bg-[#050506] flex flex-col overflow-x-hidden">
      <PageMeta seo={noindexMetadata('For You', '/for-you')} />

      <h1 className="sr-only">For You – Personalized Movie & TV Recommendations</h1>

      {/* â”€â”€ Silk background â”€â”€ */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <Silk color="#4a5562" speed={3} scale={1.3} noiseIntensity={1.1} rotation={0.25} />
        <div className="absolute inset-0"
          style={{ background: 'linear-gradient(160deg, rgba(8,9,11,0.82) 0%, rgba(6,7,9,0.88) 40%, rgba(5,5,6,0.92) 100%)' }} />
        <div className="absolute top-0 left-0 w-[600px] h-[400px] pointer-events-none"
          style={{ background: 'radial-gradient(ellipse at 0% 0%, rgba(160,172,186,0.10) 0%, transparent 70%)' }} />
      </div>

      <Navbar />

      {/* â”€â”€ Hero â”€â”€ */}
      <div className="relative z-10">
        {heroMovies.length > 0 ? (
          <HeroBanner movies={heroMovies} loading={false} />
        ) : (
          <div className="flex flex-col items-center justify-center py-28 px-6 text-center">
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-5"
              style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.25)' }}>
              <Heart className="w-8 h-8 text-red-400" />
            </div>
            <h2 className="text-xl font-bold text-white mb-2">No favorites yet</h2>
            <p className="text-sm text-white/45 max-w-xs">
              Heart any movie or show on its detail page and it&#39;ll appear here as your personal hero banner.
            </p>
            <Link to="/"
              className="mt-6 px-5 py-2.5 rounded-full text-sm font-semibold text-white transition-colors"
              style={{ background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.15)' }}>
              Browse Content
            </Link>
          </div>
        )}
      </div>

      {/* â”€â”€ Content â”€â”€ */}
      <div className="flex flex-col gap-10 py-8 max-w-screen-2xl w-full mx-auto relative z-20">

        {/* My Favorites â€” click a card to scroll to recommendations */}
        {heroMovies.length > 0 && (
          <FavoritesScrollRow movies={heroMovies} onCardClick={scrollToRecommendations} />
        )}

        {/* MovieBox-powered recommendation sections */}
        <div id="for-you-recommendations" className="flex flex-col gap-10 scroll-mt-6">
          {authLoading ? (
        <>
          <SectionSkeleton />
          <SectionSkeleton />
        </>
      ) : user ? (
        <ForYouSections />
      ) : (
        <SignInPrompt />
      )}
        </div>

        {user && hydrated.length === 0 && (
          <p className="px-6 text-sm text-white/35">
            Add favorites from any detail page â€” recommendations will appear here automatically.
          </p>
        )}
      </div>

      <div className="relative z-10">
        <Footer />
      </div>
    </div>
  );
}
