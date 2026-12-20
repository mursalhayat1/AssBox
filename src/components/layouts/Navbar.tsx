import { useState, useRef, useEffect, useCallback, type MouseEvent as ReactMouseEvent } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Search, X, Clapperboard, Star, Home, Compass, Sparkles, BookOpen, LogIn,
  BarChart2, LogOut, ShieldCheck, Blocks, Menu, type LucideIcon,
} from 'lucide-react';
import LiquidGlassExpandableSidebar, {
  type GlassNavGroup,
  type GlassNavItem,
  type GlassSidebarItem,
} from '@/components/ui/liquid-glass-expandable-sidebar';
import { useMovieSearch } from '@/hooks/useTMDB';
import { tmdbImageUrl } from '@/services/tmdb';
import type { Movie } from '@/services/tmdb';
import { GlassButton, GlassIconButton, GlassFilterDef } from '@/components/ui/liquid-glass';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import Dock, { type DockItemData } from '@/components/ui/Dock';
import IncognitoToggle from '@/components/layouts/IncognitoToggle';
import { useAuth, getAvatarUrl, getDisplayName, hasProviderAvatar, getNameInitial } from '@/contexts/AuthContext';
import { toast } from 'sonner';

// ── Profile avatar / initial badge (shared between mobile + desktop) ─────────
function ProfileBadge({
  size = 24,
  active = false,
}: {
  size?: number;
  active?: boolean;
}) {
  const { user, profile } = useAuth();
  const avatarUrl   = getAvatarUrl(profile);
  const displayName = getDisplayName(profile);
  const showAvatar  = hasProviderAvatar(profile, user);
  const initial     = getNameInitial(profile);

  if (showAvatar && avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={displayName}
        className="rounded-full object-cover"
        style={{
          width: size, height: size,
          border: active ? '2px solid #e2e8f0' : '2px solid rgba(255,255,255,0.2)',
        }}
      />
    );
  }

  // Email user — show initial letter badge
  return (
    <span
      className="rounded-full flex items-center justify-center font-bold text-white select-none"
      style={{
        width: size, height: size,
        fontSize: size * 0.45,
        background: 'linear-gradient(135deg, hsl(214 10% 32%), hsl(220 12% 20%))',
        border: active ? '2px solid #e2e8f0' : '2px solid rgba(255,255,255,0.2)',
      }}
    >
      {initial}
    </span>
  );
}

// ── Mobile bottom tab bar (React Bits Dock) ──────────────────────────────────
export function MobileTabBar({ onSearchOpen }: { onSearchOpen: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const isActive = (to: string) =>
    to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);

  const tabIcon = (Icon: LucideIcon, active: boolean) => (
    <span style={{ display: 'flex', color: active ? '#f4f4f5' : 'rgba(244,244,245,0.5)' }}>
      <Icon size={20} strokeWidth={active ? 2.4 : 1.8} />
    </span>
  );

  const items: DockItemData[] = [
    {
      icon: tabIcon(Home, isActive('/')),
      label: 'Home',
      active: isActive('/'),
      onClick: () => navigate('/'),
    },
    {
      icon: tabIcon(Compass, isActive('/discover')),
      label: 'Discover',
      active: isActive('/discover'),
      onClick: () => navigate('/discover'),
    },
    { icon: tabIcon(Search, false), label: 'Search', onClick: onSearchOpen },
    {
      icon: tabIcon(BookOpen, isActive('/library')),
      label: 'Library',
      active: isActive('/library'),
      onClick: () => navigate('/library'),
    },
    user
      ? {
          icon: <ProfileBadge size={22} active={isActive('/stats')} />,
          label: 'Profile',
          active: isActive('/stats'),
          onClick: () => navigate('/stats'),
        }
      : {
          icon: tabIcon(LogIn, isActive('/login')),
          label: 'Sign In',
          active: isActive('/login'),
          onClick: () => navigate('/login'),
        },
  ];

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 md:hidden h-[96px] pointer-events-none">
      <Dock
        items={items}
        baseItemSize={42}
        magnification={58}
        distance={140}
        panelHeight={56}
        gap={6}
        roundness={0.5}
        showLabels={false}
        className="pointer-events-auto"
        style={{
          bottom: 'calc(10px + env(safe-area-inset-bottom, 0px))',
          '--dock-panel': 'rgba(10, 12, 16, 0.82)',
          '--dock-tile': 'linear-gradient(180deg, rgba(255, 255, 255, 0.10) 0%, rgba(255, 255, 255, 0.04) 100%)',
          '--dock-tile-edge': 'rgba(255, 255, 255, 0.10)',
          '--dock-tile-highlight': 'rgba(255, 255, 255, 0.14)',
        }}
      />
    </div>
  );
}

const NAV_LINKS: { label: string; to: string; icon: LucideIcon }[] = [
  { label: 'Home',     to: '/',         icon: Home    },
  { label: 'Discover', to: '/discover', icon: Compass },
  { label: 'For You',  to: '/for-you',  icon: Sparkles },
  { label: 'Library',  to: '/library',  icon: BookOpen },
  { label: 'MCP',      to: '/connect',  icon: Blocks  },
];


// ── Full-page search overlay ─────────────────────────────────────────────────
function SearchOverlay({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const { results, loading } = useMovieSearch(query);
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const t = requestAnimationFrame(() => setVisible(true));
    inputRef.current?.focus();
    return () => cancelAnimationFrame(t);
  }, []);

  const close = useCallback(() => {
    setVisible(false);
    setTimeout(onClose, 220);
  }, [onClose]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [close]);

  const handleSelect = (item: Movie) => {
    const type = item.media_type === 'tv' ? 'tv' : 'movie';
    navigate(`/detail/${type}/${item.id}`);
    close();
  };

  const displayTitle = (m: Movie) => m.title ?? m.name ?? 'Unknown';
  const year = (m: Movie) => (m.release_date ?? m.first_air_date ?? '').slice(0, 4);

  return (
    <div
      className="fixed inset-0 z-[200] flex flex-col"
      style={{
        background: 'rgba(0,0,0,0.88)',
        backdropFilter: 'blur(28px)',
        WebkitBackdropFilter: 'blur(28px)',
        opacity: visible ? 1 : 0,
        transition: 'opacity 220ms cubic-bezier(0.4,0,0.2,1)',
      }}
    >
      <GlassIconButton onClick={close} size={40} className="absolute top-5 right-5 z-10" aria-label="Close search">
        <X className="w-5 h-5" />
      </GlassIconButton>

      <div className="flex flex-col items-center pt-24 px-4 md:px-8"
        style={{ transform: visible ? 'translateY(0)' : 'translateY(-16px)', transition: 'transform 280ms cubic-bezier(0.4,0,0.2,1)' }}>
        <p className="text-white/40 text-sm font-medium tracking-widest uppercase mb-5">Search</p>
        <div className="relative w-full max-w-2xl">
          <Search className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-white/40 pointer-events-none" />
          <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Movies, shows, actors..."
            className="w-full pl-14 pr-6 py-4 rounded-2xl bg-white/10 border border-white/15 text-white text-xl placeholder:text-white/30 outline-none focus:border-white/40 focus:bg-white/15 transition-all"
            style={{ caretColor: 'white' }} />
          {query && (
            <button onClick={() => setQuery('')}
              className="absolute right-4 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto mt-8 px-4 md:px-8 pb-16">
        <div className="max-w-5xl mx-auto">
          {loading && (
            <div className="flex justify-center pt-12">
              <div className="flex gap-1.5">
                {[0,1,2].map(i => (
                  <div key={i} className="w-2 h-2 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: `${i * 120}ms` }} />
                ))}
              </div>
            </div>
          )}
          {!loading && query.length > 1 && results.length === 0 && (
            <div className="text-center pt-16 text-white/40">
              <Search className="w-12 h-12 mx-auto mb-4 opacity-30" />
              <p className="text-lg">No results for <span className="text-white/70">"{query}"</span></p>
            </div>
          )}
          {query.length <= 1 && !loading && (
            <p className="text-center text-white/25 text-sm pt-8">Start typing to search across movies &amp; TV shows</p>
          )}
          {!loading && results.length > 0 && (
            <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 md:gap-4">
              {results.slice(0, 18).map((item) => (
                <button key={item.id} onClick={() => handleSelect(item)}
                  className="group flex flex-col text-left rounded-xl overflow-hidden bg-white/5 hover:bg-white/12 border border-white/8 hover:border-white/20 transition-all hover:scale-[1.03]">
                  <div className="aspect-[2/3] w-full overflow-hidden bg-white/5">
                    {item.poster_path ? (
                      <img src={tmdbImageUrl(item.poster_path, 'w342') ?? ''} alt={displayTitle(item)}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Clapperboard className="w-8 h-8 text-white/20" />
                      </div>
                    )}
                  </div>
                  <div className="p-2">
                    <p className="text-xs font-medium text-white truncate leading-tight">{displayTitle(item)}</p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      {year(item) && <span className="text-[10px] text-white/40">{year(item)}</span>}
                      {item.vote_average > 0 && (
                        <span className="flex items-center gap-0.5 text-[10px] text-yellow-400/80">
                          <Star className="w-2.5 h-2.5 fill-yellow-400/80" />
                          {item.vote_average.toFixed(1)}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Profile dropdown menu ─────────────────────────────────────────────────────
function ProfileDropdown({ onClose }: { onClose: () => void }) {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const displayName = getDisplayName(profile);
  const isAdmin = profile?.role === 'admin';
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const handleSignOut = async () => {
    onClose();
    await signOut();
    toast.success('Signed out');
    navigate('/');
  };

  return (
    <div
      ref={ref}
      className="absolute right-0 top-full mt-2 w-52 rounded-2xl overflow-hidden z-[100]"
      style={{
        background: 'rgba(10,12,16,0.96)',
        backdropFilter: 'blur(24px)',
        WebkitBackdropFilter: 'blur(24px)',
        border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: '0 16px 40px rgba(0,0,0,0.6)',
      }}
    >
      {/* User info header */}
      <div className="px-4 py-3 border-b border-white/[0.08]">
        <p className="text-sm font-semibold text-white truncate">{displayName}</p>
        {profile?.email && (
          <p className="text-xs text-white/40 truncate mt-0.5">{profile.email}</p>
        )}
      </div>

      {/* Menu items */}
      <div className="py-1.5">
        <Link
          to="/oauth/consent"
          onClick={onClose}
          className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-300 hover:text-white hover:bg-white/[0.07] transition-colors"
        >
          <Sparkles className="w-4 h-4 shrink-0 text-slate-400" />
          Connect AI / Claude
        </Link>
        <Link
          to="/stats"
          onClick={onClose}
          className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-white/70 hover:text-white hover:bg-white/[0.07] transition-colors"
        >
          <BarChart2 className="w-4 h-4 shrink-0" />
          Stats &amp; Profile
        </Link>
        {isAdmin && (
          <Link
            to="/admin/dashboard"
            onClick={onClose}
            className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-white/70 hover:text-white hover:bg-white/[0.07] transition-colors"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            Admin Dashboard
          </Link>
        )}
      </div>

      <div className="border-t border-white/[0.08] py-1.5">
        <button
          onClick={handleSignOut}
          className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-red-400/80 hover:text-red-400 hover:bg-white/[0.05] transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          Sign Out
        </button>
      </div>
    </div>
  );
}

// ── Mobile right-side sidebar ────────────────────────────────────────────────
function MobileMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, profile, signOut } = useAuth();
  const isAdmin = profile?.role === 'admin';

  const isActive = (to: string) =>
    to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);

  const close = () => onOpenChange(false);

  const handleSignOut = async () => {
    close();
    await signOut();
    toast.success('Signed out');
    navigate('/');
  };

  const browseItems: GlassSidebarItem[] = NAV_LINKS.map((link) => {
    const Icon = link.icon;
    return { id: link.to, label: link.label, href: link.to, icon: <Icon /> };
  });

  const accountItems: GlassSidebarItem[] = user
    ? [
        { id: '/oauth/consent', label: 'Connect AI / Claude', href: '/oauth/consent', icon: <Sparkles /> },
        ...(isAdmin
          ? [{ id: '/admin/dashboard', label: 'Admin Dashboard', href: '/admin/dashboard', icon: <ShieldCheck /> }]
          : []),
        { id: 'sign-out', label: 'Sign Out', href: '#sign-out', icon: <LogOut /> },
      ]
    : [{ id: '/login', label: 'Sign In', href: '/login', icon: <LogIn /> }];

  const groups: GlassNavGroup[] = [
    { label: 'Browse', items: browseItems },
    { label: 'Account', items: accountItems },
  ];

  const activeId =
    [...NAV_LINKS.map((link) => link.to), '/stats', '/oauth/consent', '/admin/dashboard', '/login']
      .find(isActive) ?? '';

  const handleNavigate = (item: GlassNavItem, event: ReactMouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (item.id === 'sign-out') {
      void handleSignOut();
      return;
    }
    close();
    if (item.href.startsWith('/')) navigate(item.href);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-[300px] max-w-[86vw] p-0 border-l border-white/10 bg-transparent text-white shadow-none [&>button]:hidden"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Navigation menu</SheetTitle>
        </SheetHeader>

        <div className="flex h-full items-center justify-center overflow-hidden px-1 py-2">
          <LiquidGlassExpandableSidebar
            groups={groups}
            activeId={activeId || undefined}
            brand="AssBox"
            brandDetail={user ? getDisplayName(profile) : 'Watch & track'}
            brandIcon={<img src="/brand/assbox-icon.png" alt="" draggable={false} />}
            account={user ? {
              id: '/stats',
              name: getDisplayName(profile),
              detail: profile?.email ?? 'Signed in',
              initials: getNameInitial(profile),
              href: '/stats',
            } : undefined}
            theme="dark"
            glass={{ blur: 3, edge: 0.85, distortion: 16 }}
            onNavigate={handleNavigate}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── Navbar ───────────────────────────────────────────────────────────────────
export default function Navbar() {
  const [searchOpen, setSearchOpen]   = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuOpen, setMenuOpen]       = useState(false);
  const location  = useLocation();
  const { user } = useAuth();

  const isActive = (to: string) =>
    to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);

  return (
    <>
      <GlassFilterDef />

      <header className="fixed top-0 left-0 right-0 z-50">
        <div className="max-w-screen-2xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-4">

          {/* Brand — glass icon + typographic wordmark */}
          <Link
            to="/"
            aria-label="AssBox home"
            className="flex items-center gap-2.5 group"
          >
            <GlassIconButton asChild size={40} style={{ borderRadius: '12px' }}>
              <span className="flex items-center justify-center">
                <img src="/brand/assbox-icon.png" alt="AssBox" width={24} height={24} className="w-6 h-6 object-contain" draggable={false} />
              </span>
            </GlassIconButton>
            <span className="hidden sm:flex items-baseline gap-1.5 select-none">
              <span className="text-white font-bold text-[17px] tracking-tight leading-none">
                Ass<span className="text-slate-300">Box</span>
              </span>
            </span>
          </Link>

          {/* Centered nav — desktop only */}
          <nav className="hidden md:flex items-center gap-1.5">
            {NAV_LINKS.map((link) => {
              const active = isActive(link.to);
              const Icon = link.icon;
              return (
                <GlassButton key={link.to} asChild size="sm" active={active} liquidFilter={false}>
                  <Link to={link.to} className="flex items-center gap-1.5">
                    {active && <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />}
                    {link.label}
                  </Link>
                </GlassButton>
              );
            })}
          </nav>

          {/* Right actions */}
          <div className="flex items-center gap-2">
            {/* Incognito toggle — visible at every breakpoint */}
            <IncognitoToggle />

            {/* Search — always visible */}
            <GlassIconButton onClick={() => setSearchOpen(true)} size={36} aria-label="Open search">
              <Search className="w-4 h-4" />
            </GlassIconButton>

            {/* Menu — mobile only */}
            <span className="md:hidden">
              <GlassIconButton
                onClick={() => setMenuOpen(true)}
                size={36}
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </GlassIconButton>
            </span>

            {/* Auth — desktop only */}
            {user ? (
              <div className="relative hidden md:flex">
                <GlassIconButton
                  size={36}
                  aria-label="Open profile menu"
                  onClick={() => setProfileOpen((o) => !o)}
                >
                  <ProfileBadge size={24} active={profileOpen} />
                </GlassIconButton>
                {profileOpen && (
                  <ProfileDropdown onClose={() => setProfileOpen(false)} />
                )}
              </div>
            ) : (
              <GlassButton asChild size="sm" liquidFilter={false} className="hidden md:flex">
                <Link to="/login" className="flex items-center gap-1.5">
                  <LogIn className="w-3.5 h-3.5" />
                  Sign In
                </Link>
              </GlassButton>
            )}
          </div>
        </div>
      </header>

      {/* Mobile bottom tab bar */}
      <MobileTabBar onSearchOpen={() => setSearchOpen(true)} />

      {/* Mobile slide-out menu */}
      <MobileMenu open={menuOpen} onOpenChange={setMenuOpen} />

      {searchOpen && <SearchOverlay onClose={() => setSearchOpen(false)} />}
    </>
  );
}



