// â”€â”€ MediaPlayerModal â”€â”€ progress-aware, auto-library, episode tracking â”€â”€â”€â”€â”€â”€â”€â”€â”€
import { useEffect, useRef, useState, useCallback } from 'react';
import { X, Tv, Film, Maximize2, RotateCcw, Play, ChevronDown, ChevronLeft, ChevronRight, VenetianMask } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  saveMovieProgress, saveTVProgress,
  getMovieProgress, getTVProgress,
  movieHasResume, tvHasResume,
  fmtSecs,
} from '@/hooks/usePlaybackProgress';
import { getTVSeason } from '@/services/tmdb';
import { nextEpisode, prevEpisode, isForwardStep, type EpisodeStep } from '@/lib/episode-nav';
import { useIncognito } from '@/hooks/useIncognito';
import {
  buildEmbedUrl, getProviderConfig, isEmbedProvider, PROVIDERS, type EmbedProvider,
} from '@/lib/embed-providers';
import { getPlayerProtection } from '@/lib/player-protection';
import {
  buildResumeMessages, buildStateRequest, parseTrackingMessage, trackingKind,
  type PlayerCommand,
} from '@/lib/player-tracking';

// â”€â”€ Providers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const LS_KEY = 'watchbox_embed_provider';

function getSavedProvider(): EmbedProvider {
  try {
    const v = localStorage.getItem(LS_KEY);
    if (isEmbedProvider(v)) return v;
  } catch { /* ignore */ }
  return 'screenscape';
}

function saveProvider(p: EmbedProvider) {
  try { localStorage.setItem(LS_KEY, p); } catch { /* ignore */ }
}

// â”€â”€ Main modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
interface MediaPlayerModalProps {
  open: boolean;
  onClose: () => void;
  /** Called once when playback actually starts (iframe loaded). Use to trigger library add. */
  onPlayStart?: (season: number, episode: number) => void;
  /** TV only â€” fired when the user steps forward to another episode while the
   *  player had loaded. Use to auto-mark the left-behind episode as watched. */
  onEpisodeLeft?: (season: number, episode: number) => void;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  title: string;
  totalSeasons?: number;
  initialSeason?: number;
  initialEpisode?: number;
}

export default function MediaPlayerModal({
  open, onClose, onPlayStart, onEpisodeLeft,
  tmdbId, mediaType, title,
  totalSeasons = 1,
  initialSeason = 1, initialEpisode = 1,
}: MediaPlayerModalProps) {
  const [season, setSeason]              = useState(initialSeason);
  const [episode, setEpisode]            = useState(initialEpisode);
  const [loaded, setLoaded]              = useState(false);
  const [playStartFired, setStarted]     = useState(false);
  const [provider, setProvider]          = useState<EmbedProvider>(getSavedProvider);
  const [providerOpen, setProviderOpen]  = useState(false);
  const { enabled: incognito }           = useIncognito();

  // Season episode counts â†’ drive prev/next episode stepping (TV only)
  const [seasonCounts, setSeasonCounts] = useState<Record<number, number>>({});
  const countedSeasonsRef = useRef<Set<number>>(new Set());

  // Resume prompt: show when there's saved progress on open
  const [showResume, setShowResume]   = useState(false);
  const [resumeLabel, setResumeLabel] = useState('');

  const iframeRef    = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Used for providers that don't expose playback events.
  const openedAtRef  = useRef<number>(0);
  const playerPositionRef = useRef(0);
  const playerDurationRef = useRef(0);
  const resumePendingRef = useRef(false);
  const pendingResumeRef = useRef<number | null>(null);
  const vidboltReadyRef = useRef(false);
  const bridgeSampledRef = useRef(false);
  const seekTargetRef = useRef<number | null>(null);
  const seekGuardUntilRef = useRef(0);
  const lastSaveAtRef = useRef(0);
  const endedEpisodeRef = useRef<string | null>(null);

  // One complete reset for every transition that starts a new player session.
  // Callers that are only moving between episodes or swapping providers can keep
  // the position/decision they have already captured.
  const resetTrackingState = useCallback((options: {
    keepPosition?: boolean;
    keepResumeDecision?: boolean;
  } = {}) => {
    if (!options.keepPosition) {
      playerPositionRef.current = 0;
      playerDurationRef.current = 0;
    }
    if (!options.keepResumeDecision) resumePendingRef.current = false;
    pendingResumeRef.current = null;
    vidboltReadyRef.current = false;
    bridgeSampledRef.current = false;
    seekTargetRef.current = null;
    seekGuardUntilRef.current = 0;
    lastSaveAtRef.current = 0;
    endedEpisodeRef.current = null;
    openedAtRef.current = Date.now();
  }, []);

  const baseEmbedUrl = buildEmbedUrl(provider, mediaType, tmdbId, season, episode);
  const protection = getPlayerProtection(baseEmbedUrl);

  const postCommands = useCallback((commands: PlayerCommand[]) => {
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    const origin = getProviderConfig(provider).origin;
    for (const command of commands) target.postMessage(command, origin);
  }, [provider]);

  const beginSeekGuard = useCallback((position: number) => {
    seekTargetRef.current = position;
    seekGuardUntilRef.current = Date.now() + 8000;
  }, []);

  const sendResume = useCallback((position: number) => {
    if (trackingKind(provider) === null) {
      pendingResumeRef.current = null;
      return;
    }
    postCommands(buildResumeMessages(provider, position));
    beginSeekGuard(position);
    pendingResumeRef.current = null;
  }, [provider, postCommands, beginSeekGuard]);

  const saveProgress = useCallback((position: number, duration: number, force = false) => {
    if (resumePendingRef.current) return;
    const now = Date.now();
    if (!force && now - lastSaveAtRef.current < 5000) return;
    lastSaveAtRef.current = now;
    if (mediaType === 'movie') {
      saveMovieProgress(tmdbId, position, duration);
    } else {
      saveTVProgress(tmdbId, season, episode, position, duration);
    }
  }, [mediaType, tmdbId, season, episode]);

  // Determinate episode steps (null â†’ button disabled); TV only
  const nextStep = mediaType === 'tv'
    ? nextEpisode(season, episode, totalSeasons, seasonCounts)
    : null;
  const prevStep = mediaType === 'tv'
    ? prevEpisode(season, episode, seasonCounts)
    : null;

  // Reset on open / media change â€” check for resume
  useEffect(() => {
    if (!open) return;
    setSeason(initialSeason);
    setEpisode(initialEpisode);
    setLoaded(false);
    setStarted(false);
    setSeasonCounts({});
    countedSeasonsRef.current = new Set();
    modalSessionRef.current += 1;
    resetTrackingState();

    // Check if there's a saved position to resume from
    if (mediaType === 'movie') {
      const hasResume = movieHasResume(tmdbId);
      if (hasResume) {
        const p = getMovieProgress(tmdbId);
        setResumeLabel(`Resume from ${fmtSecs(p!.positionSecs)}`);
        setShowResume(true);
        resumePendingRef.current = true;
        playerPositionRef.current = p!.positionSecs;
        playerDurationRef.current = p!.durationSecs;
      } else {
        setShowResume(false);
      }
    } else {
      const hasResume = tvHasResume(tmdbId, initialSeason, initialEpisode);
      if (hasResume) {
        const p = getTVProgress(tmdbId);
        setResumeLabel(`Resume S${String(initialSeason).padStart(2,'0')}E${String(initialEpisode).padStart(2,'0')} from ${fmtSecs(p!.positionSecs)}`);
        setShowResume(true);
        resumePendingRef.current = true;
        playerPositionRef.current = p!.positionSecs;
        playerDurationRef.current = p!.durationSecs;
      } else {
        setShowResume(false);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tmdbId, initialSeason, initialEpisode]);

  // Fetch season episode counts to drive prev/next episode navigation (TV only).
  // A failed fetch must NOT poison the season: TMDB hiccups (429s, ad-blockers)
  // previously looked identical to a real 0-episode season, which disabled the
  // Next button for the whole modal view while Prev kept working. Mark the
  // season as counted only on success, retry transient failures, and coalesce
  // concurrent requests for the same season.
  const ensureInFlightRef = useRef<Partial<Record<number, Promise<void>>>>({});
  // Guards task completion against modal close/reopen (not effect re-runs â€”
  // saved progress can change the season right after open, and an effect-level
  // flag would drop the in-flight result and never count the season).
  const modalSessionRef = useRef(0);
  useEffect(() => {
    if (!open || mediaType !== 'tv') return;
    const session = modalSessionRef.current;
    const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    const ensure = (s: number): Promise<void> => {
      if (s < 1 || countedSeasonsRef.current.has(s)) {
        return ensureInFlightRef.current[s] ?? Promise.resolve();
      }
      if (ensureInFlightRef.current[s]) return ensureInFlightRef.current[s];
      const task = (async () => {
        const maxAttempts = 3;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            const res = await getTVSeason(tmdbId, s);
            const count = res?.episodes?.length ?? 0;
            if (modalSessionRef.current !== session) return;
            countedSeasonsRef.current.add(s);
            setSeasonCounts(prev => ({ ...prev, [s]: count }));
            return;
          } catch {
            if (attempt === maxAttempts - 1) break; // stay un-counted; future renders retry
            await sleep(600 * (attempt + 1));
            if (modalSessionRef.current !== session) return;
          }
        }
      })()
        .finally(() => {
          if (ensureInFlightRef.current[s] === task) delete ensureInFlightRef.current[s];
        });
      ensureInFlightRef.current[s] = task;
      return task;
    };
    void ensure(season);
    if (episode === 1 && season > 1) void ensure(season - 1);
    if (mediaType === 'tv' && totalSeasons && season < totalSeasons) void ensure(season + 1);
  }, [open, tmdbId, mediaType, season, episode, totalSeasons]);

  // Reset loaded when season/episode changes
  useEffect(() => {
    setLoaded(false);
    setStarted(false);
    resetTrackingState({ keepPosition: true, keepResumeDecision: true });
  }, [season, episode, resetTrackingState]);

  useEffect(() => {
    if (!open || trackingKind(provider) === null) return;
    const origin = getProviderConfig(provider).origin;

    const handleMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;

      const sample = parseTrackingMessage(provider, event.data);
      if (!sample) return;

      if (sample.ready) {
        vidboltReadyRef.current = true;
        setLoaded(true);
        if (pendingResumeRef.current !== null) sendResume(pendingResumeRef.current);
        return;
      }

      let position = sample.positionSecs;
      let duration = sample.durationSecs;

      if (seekTargetRef.current !== null) {
        const target = seekTargetRef.current;
        const nearTarget = position !== undefined && Math.abs(position - target) <= 5;
        const guardExpired = Date.now() >= seekGuardUntilRef.current;
        if (sample.ended || sample.seeked || nearTarget || guardExpired) {
          seekTargetRef.current = null;
          seekGuardUntilRef.current = 0;
        } else {
          if (duration !== undefined && duration > 0) playerDurationRef.current = duration;
          return;
        }
      }

      if (sample.ended) {
        duration = duration !== undefined && duration > 0 ? duration : playerDurationRef.current;
        if (position === undefined) position = duration;
      }

      if (position !== undefined) playerPositionRef.current = position;
      if (duration !== undefined && duration > 0) playerDurationRef.current = duration;

      bridgeSampledRef.current = true;
      const savedDuration = playerDurationRef.current;
      const savedPosition = sample.ended ? savedDuration : playerPositionRef.current;
      saveProgress(
        savedPosition,
        savedDuration,
        sample.immediate === true || sample.ended === true,
      );

      if (sample.ended && mediaType === 'tv') {
        const key = `${season}-${episode}`;
        if (endedEpisodeRef.current !== key) {
          endedEpisodeRef.current = key;
          onEpisodeLeft?.(season, episode);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [open, provider, mediaType, tmdbId, season, episode, sendResume, saveProgress, onEpisodeLeft]);

  // Persist the current session's watch time to the given episode (no-op if the
  // player never loaded). Called when switching episodes and when closing.
  const flushProgress = useCallback((s: number, e: number) => {
    if (!loaded || openedAtRef.current === 0) return;

    if (trackingKind(provider) !== null) {
      if (resumePendingRef.current) return;
      if (bridgeSampledRef.current) {
        let duration = playerDurationRef.current;
        if (duration <= 0) {
          if (mediaType === 'movie') {
            duration = getMovieProgress(tmdbId)?.durationSecs ?? 0;
          } else {
            const existing = getTVProgress(tmdbId);
            if (existing?.season === s && existing?.episode === e) {
              duration = existing.durationSecs;
            }
          }
        }
        if (mediaType === 'movie') {
          saveMovieProgress(tmdbId, playerPositionRef.current, duration);
        } else {
          saveTVProgress(tmdbId, s, e, playerPositionRef.current, duration);
        }
        return;
      }
    }

    const sessionSecs = (Date.now() - openedAtRef.current) / 1000;
    if (mediaType === 'movie') {
      // Combine any existing progress with this session
      const existing = getMovieProgress(tmdbId);
      const prevPos = existing?.positionSecs ?? 0;
      const newPos = Math.round(prevPos + sessionSecs);
      const dur = existing?.durationSecs ?? 0;
      saveMovieProgress(tmdbId, newPos, dur);
    } else {
      const existing = getTVProgress(tmdbId);
      const keepsSpot = existing?.season === s && existing?.episode === e;
      const prevPos = keepsSpot ? (existing.positionSecs ?? 0) : 0;
      const newPos = Math.round(prevPos + sessionSecs);
      const dur = existing?.durationSecs ?? 0;
      saveTVProgress(tmdbId, s, e, newPos, dur);
    }
  }, [loaded, mediaType, provider, tmdbId]);

  const handleProviderChange = useCallback((next: EmbedProvider) => {
    if (next === provider) {
      setProviderOpen(false);
      return;
    }

    flushProgress(season, episode);
    let carry = 0;
    let carryDuration = 0;
    if (mediaType === 'movie') {
      const saved = getMovieProgress(tmdbId);
      carry = saved?.positionSecs ?? 0;
      carryDuration = saved?.durationSecs ?? 0;
    } else {
      const saved = getTVProgress(tmdbId);
      if (saved?.season === season && saved?.episode === episode) {
        carry = saved.positionSecs;
        carryDuration = saved.durationSecs;
      }
    }
    const keepOverlay = showResume;

    setProvider(next);
    saveProvider(next);
    setProviderOpen(false);
    setLoaded(false);
    setStarted(false);
    setShowResume(keepOverlay);
    resetTrackingState({ keepPosition: true, keepResumeDecision: true });

    if (keepOverlay) {
      resumePendingRef.current = true;
      pendingResumeRef.current = null;
      playerPositionRef.current = carry;
      playerDurationRef.current = carryDuration;
      return;
    }

    resumePendingRef.current = false;
    if (carry > 0) {
      pendingResumeRef.current = carry;
      playerPositionRef.current = carry;
      playerDurationRef.current = carryDuration;
    } else {
      pendingResumeRef.current = null;
      playerPositionRef.current = 0;
      playerDurationRef.current = 0;
    }
  }, [provider, flushProgress, season, episode, mediaType, tmdbId, showResume, resetTrackingState]);

  const gotoEpisode = useCallback((target: EpisodeStep | null) => {
    if (!target) return;
    // Stepping forward while the player has loaded â‡’ the episode left behind
    // has been watched through â€” auto-tick it (fire-and-forget, parent decides
    // where to persist).
    if (mediaType === 'tv' && loaded
      && onEpisodeLeft && isForwardStep({ season, episode }, target)
      && endedEpisodeRef.current !== `${season}-${episode}`) {
      onEpisodeLeft(season, episode);
    }
    flushProgress(season, episode);
    resetTrackingState();
    setShowResume(false);
    setSeason(target.season);
    setEpisode(target.episode);
  }, [loaded, mediaType, onEpisodeLeft, flushProgress, season, episode, resetTrackingState]);

  // Save progress on close â€” estimate position from session length
  const handleClose = useCallback(() => {
    flushProgress(season, episode);
    onClose();
  }, [flushProgress, season, episode, onClose]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) handleClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, handleClose]);

  // Lock body scroll
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  const handleIframeLoad = () => {
    setLoaded(true);
    // Fire onPlayStart once per open session
    if (!playStartFired) {
      setStarted(true);
      onPlayStart?.(season, episode);
    }
    if (pendingResumeRef.current !== null && provider !== 'vidbolt') {
      sendResume(pendingResumeRef.current);
    }
    postCommands(buildStateRequest(provider));
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={containerRef}
          key="media-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[9999] flex flex-col"
          style={{ background: 'rgba(0,0,0,0.97)' }}
          onClick={e => { if (e.target === e.currentTarget) handleClose(); }}
        >
          {/* â”€â”€ Top bar â”€â”€ */}
          <motion.div
            initial={{ y: -12, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.08, duration: 0.2 }}
            className="shrink-0 flex items-center justify-between px-4 md:px-6 py-3 gap-4"
            style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}
          >
            {/* Left: media info */}
            <div className="flex items-center gap-2.5 min-w-0">
              {mediaType === 'tv'
                ? <Tv className="w-4 h-4 shrink-0 text-white/50" />
                : <Film className="w-4 h-4 shrink-0 text-white/50" />
              }
              <h2 className="text-sm font-semibold text-white truncate">{title}</h2>
              {mediaType === 'tv' && (
                <span className="shrink-0 text-xs text-white/40 font-medium">
                  S{String(season).padStart(2, '0')} E{String(episode).padStart(2, '0')}
                </span>
              )}
              {incognito && (
                <span
                  className="shrink-0 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
                  style={{ color: 'rgb(196,181,253)', background: 'rgba(139,92,246,0.15)', border: '1px solid rgba(139,92,246,0.35)' }}
                >
                  <VenetianMask className="w-3 h-3" /> Incognito
                </span>
              )}
            </div>

            {/* Right: provider switcher + controls */}
            <div className="flex items-center gap-2 shrink-0">

              {/* Prev / Next episode â€” TV only */}
              {mediaType === 'tv' && (
                <>
                  <button
                    onClick={() => gotoEpisode(prevStep)}
                    disabled={!prevStep}
                    aria-label="Previous episode"
                    title="Previous episode"
                    className="flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors hover:bg-white/10 disabled:opacity-25 disabled:hover:bg-transparent"
                    style={{ color: 'rgba(255,255,255,0.6)' }}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Previous</span>
                  </button>
                  <button
                    onClick={() => gotoEpisode(nextStep)}
                    disabled={!nextStep}
                    aria-label="Next episode"
                    title="Next episode"
                    className="flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors hover:bg-white/10 disabled:opacity-25 disabled:hover:bg-transparent"
                    style={{ color: 'rgba(255,255,255,0.6)' }}
                  >
                    <span className="hidden sm:inline">Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              {/* Provider switcher */}
              <div className="relative">
                <button
                  onClick={() => setProviderOpen(o => !o)}
                  className="flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors hover:bg-white/10"
                  style={{ color: 'rgba(255,255,255,0.7)', border: '1px solid rgba(255,255,255,0.15)' }}
                  aria-label="Switch embed provider"
                >
                  <span className="hidden sm:inline text-white/40 mr-0.5">Source:</span>
                  <span>{PROVIDERS.find(p => p.id === provider)?.label}</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>

                <AnimatePresence>
                  {providerOpen && (
                    <motion.div
                      key="provider-menu"
                      initial={{ opacity: 0, y: -4, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.97 }}
                      transition={{ duration: 0.12 }}
                      className="absolute right-0 top-full mt-1.5 z-10 rounded-xl overflow-hidden py-1 min-w-[130px]"
                      style={{
                        background: 'rgba(15,25,30,0.97)',
                        border: '1px solid rgba(255,255,255,0.12)',
                        boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
                        backdropFilter: 'blur(16px)',
                      }}
                    >
                      {PROVIDERS.map(p => (
                        <button
                          key={p.id}
                          onClick={() => handleProviderChange(p.id)}
                          className="w-full flex items-center gap-2 px-3 py-2 text-xs text-left transition-colors hover:bg-white/8"
                          style={{
                            color: p.id === provider ? 'rgb(103,232,249)' : 'rgba(255,255,255,0.75)',
                          }}
                        >
                          {/* Active dot */}
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ background: p.id === provider ? 'rgb(103,232,249)' : 'transparent', border: p.id === provider ? 'none' : '1px solid rgba(255,255,255,0.2)' }}
                          />
                          {p.label}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <button
                onClick={handleFullscreen}
                aria-label="Toggle fullscreen"
                className="w-8 h-8 rounded-full flex items-center justify-center transition-colors hover:bg-white/10"
                style={{ color: 'rgba(255,255,255,0.6)' }}>
                <Maximize2 className="w-4 h-4" />
              </button>
              <button onClick={handleClose}
                aria-label="Close"
                title="Close player"
                className="w-8 h-8 rounded-full flex items-center justify-center transition-colors hover:bg-white/10"
                style={{ color: 'rgba(255,255,255,0.6)' }}>
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>

          {/* â”€â”€ Player â”€â”€ */}
          <div className="flex-1 relative min-h-0">
            {/* Loading shimmer */}
            {!loaded && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
                <div className="w-10 h-10 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
                <p className="text-white/40 text-sm">Loading playerâ€¦</p>
              </div>
            )}

            {/* Resume overlay â€” shown over player while deciding */}
            <AnimatePresence>
              {showResume && loaded && (
                <motion.div
                  key="resume-overlay"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.2 }}
                  className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-4 py-3 rounded-2xl"
                  style={{
                    background: 'rgba(10,22,26,0.95)',
                    border: '1px solid rgba(255,255,255,0.14)',
                    backdropFilter: 'blur(20px)',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
                  }}
                >
                  <span className="text-sm text-white/80 font-medium whitespace-nowrap">{resumeLabel}</span>
                  <button
                    onClick={() => {
                      const saved = mediaType === 'movie'
                        ? getMovieProgress(tmdbId)
                        : getTVProgress(tmdbId);
                      const position = saved?.positionSecs ?? 0;
                      playerPositionRef.current = position;
                      playerDurationRef.current = saved?.durationSecs ?? playerDurationRef.current;
                      setShowResume(false);
                      resumePendingRef.current = false;
                      if (provider === 'vidbolt' && !vidboltReadyRef.current) {
                        pendingResumeRef.current = position;
                      } else {
                        sendResume(position);
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors"
                    style={{ background: 'rgba(160,172,186,0.25)', color: 'rgb(103,232,249)', border: '1px solid rgba(160,172,186,0.35)' }}
                  >
                    <Play className="w-3 h-3 fill-current" /> Resume
                  </button>
                  <button
                    onClick={() => {
                      setShowResume(false);
                      playerPositionRef.current = 0;
                      playerDurationRef.current = 0;
                      // Restart from beginning â€” clear saved position
                      if (mediaType === 'movie') saveMovieProgress(tmdbId, 0, 0);
                      else saveTVProgress(tmdbId, season, episode, 0, 0);
                      resumePendingRef.current = false;
                      if (provider === 'vidbolt' && !vidboltReadyRef.current) {
                        pendingResumeRef.current = 0;
                      } else {
                        sendResume(0);
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors hover:bg-white/10"
                    style={{ color: 'rgba(255,255,255,0.45)' }}
                  >
                    <RotateCcw className="w-3 h-3" /> Start over
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Protection is hostname-keyed (NxSha/ScreenScape only); every other
                provider keeps the wildcard permissions and no sandbox. */}
            <iframe
              ref={iframeRef}
              key={baseEmbedUrl}
              src={baseEmbedUrl}
              className="w-full h-full border-0"
              style={{ opacity: loaded ? 1 : 0, transition: 'opacity 0.3s' }}
              allowFullScreen
              allow={protection?.allow ?? 'autoplay; fullscreen *; picture-in-picture; encrypted-media'}
              sandbox={protection?.sandbox}
              referrerPolicy={
                protection?.referrerPolicy
                  ?? (provider === 'vidrift' ? 'strict-origin-when-cross-origin' : 'no-referrer')
              }
              title={`${title} player`}
              onLoad={handleIframeLoad}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
