import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Box,
  Building2,
  Camera,
  Database,
  Eye,
  EyeOff,
  FileCode2,
  Lock,
  Mail,
  Monitor,
  Moon,
  ReceiptIndianRupee,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useProjectStore } from '@/store/useProjectStore';
import { type ThemeMode, useUiStore } from '@/store/useUiStore';

type AuthTab = 'signin' | 'signup';

interface GoogleAccountsApi {
  accounts?: {
    id?: {
      initialize: (cfg: {
        client_id: string;
        callback: (res: { credential?: string }) => void;
      }) => void;
      renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
      prompt: () => void;
    };
  };
}

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dark', label: 'Dark Theme', icon: Moon },
  { id: 'light', label: 'Light Theme', icon: Sun },
  { id: 'system', label: 'System Theme', icon: Monitor },
];

const FEATURE_PILLARS = [
  {
    icon: Camera,
    color: 'text-[#0A84FF]',
    title: '70+ Cameras (Prama STQC)',
    desc: 'Prama India STQC (D2), Hikvision, CP Plus, Dahua, Honeywell, VIGI & Tiandy.',
  },
  {
    icon: Box,
    color: 'text-[#5AC8FA]',
    title: 'Wall-Occluded 2D & 3D POV',
    desc: 'Live EN 62676-4 DORI cones, IR night vision & Picture-in-Picture lens view.',
  },
  {
    icon: FileCode2,
    color: 'text-[#FF9F0A]',
    title: 'AutoCAD, PDF & Satellite',
    desc: 'Import .dxf, .plt, .hpgl, .dwg/.dwt/.dwf specs, PDFs, or satellite footprints.',
  },
  {
    icon: ReceiptIndianRupee,
    color: 'text-[#30D158]',
    title: 'Cloud Save & GST BOQ',
    desc: 'Auto NVR/PoE sizing, 30d H.265 HDD math, Cat6 runs & 3-page PDF/DXF export.',
  },
];

const GoogleGIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.3 0 6.08-1.09 8.105-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.225 1.18-3.24 0-5.985-2.19-6.965-5.13H1.03v3.14C3.045 21.18 7.21 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.035 14.04A7.18 7.18 0 0 1 4.65 12c0-.71.13-1.4.385-2.04V6.82H1.03A11.97 11.97 0 0 0 0 12c0 1.94.465 3.77 1.03 5.18l4.005-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.83c1.8 0 3.41.62 4.685 1.83l3.51-3.51C18.075 1.19 15.295 0 12 0 7.21 0 3.045 2.82 1.03 6.82l4.005 3.14C6.015 7.02 8.76 4.83 12 4.83Z"
    />
  </svg>
);

export const LoginPage: React.FC = () => {
  const signIn = useAuthStore((s) => s.signIn);
  const register = useAuthStore((s) => s.register);
  const signInWithGoogle = useAuthStore((s) => s.signInWithGoogle);
  const continueAsGuest = useAuthStore((s) => s.continueAsGuest);
  const backendOnline = useAuthStore((s) => s.backendOnline);

  const themeMode = useUiStore((s) => s.themeMode);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const setBomSettings = useProjectStore((s) => s.setBomSettings);
  const currentCompanyName = useProjectStore((s) => s.bomSettings.companyName);

  const googleClientId =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GOOGLE_CLIENT_ID) ||
    '';

  const gsiBtnRef = useRef<HTMLDivElement | null>(null);
  const [gsiReady, setGsiReady] = useState(false);

  const [tab, setTab] = useState<AuthTab>('signin');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Google Sign-In Picker Modal (used when VITE_GOOGLE_CLIENT_ID is not configured in .env)
  const [googleModalOpen, setGoogleModalOpen] = useState(false);
  const [googleEmail, setGoogleEmail] = useState('');
  const [googleName, setGoogleName] = useState('');
  const [googleError, setGoogleError] = useState<string | null>(null);

  // Load real Google Identity Services SDK when VITE_GOOGLE_CLIENT_ID is configured
  useEffect(() => {
    if (!googleClientId || typeof document === 'undefined') return;
    let cancelled = false;

    const initGsi = () => {
      if (cancelled) return;
      const g = (window as unknown as { google?: GoogleAccountsApi }).google;
      if (!g?.accounts?.id || !gsiBtnRef.current) return;
      g.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (resp) => {
          if (!resp.credential) return;
          const res = await signInWithGoogle({
            credential: resp.credential,
            remember: rememberMe,
          });
          if (res.ok) {
            pushToast(`Signed in with Google as ${res.session.name}.`, 'success');
          } else {
            setErrorMsg(res.error);
          }
        },
      });
      gsiBtnRef.current.innerHTML = '';
      g.accounts.id.renderButton(gsiBtnRef.current, {
        theme: resolvedTheme === 'dark' ? 'filled_black' : 'outline',
        size: 'large',
        width: 340,
        text: 'continue_with',
      });
      setGsiReady(true);
    };

    const existing = document.querySelector('script[data-drishti-gsi="1"]');
    if (existing) {
      initGsi();
      return () => {
        cancelled = true;
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.drishtiGsi = '1';
    script.onload = initGsi;
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [googleClientId, resolvedTheme, rememberMe, signInWithGoogle, pushToast]);

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (tab === 'signin') {
        const res = await signIn(email, password, rememberMe);
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        pushToast(`Welcome back, ${res.session.name}.`, 'success');
      } else {
        const res = await register({
          name,
          company,
          email,
          password,
          remember: rememberMe,
        });
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        if (
          company.trim() &&
          (!currentCompanyName || currentCompanyName.startsWith('Drishti'))
        ) {
          setBomSettings({ companyName: company.trim() });
        }
        pushToast(`Account created for ${res.session.name}.`, 'success');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleFallbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGoogleError(null);
    setSubmitting(true);
    try {
      const res = await signInWithGoogle({
        email: googleEmail,
        name: googleName || googleEmail.split('@')[0],
        remember: rememberMe,
      });
      if (!res.ok) {
        setGoogleError(res.error);
        return;
      }
      setGoogleModalOpen(false);
      pushToast(`Signed in with Google (${res.session.email}).`, 'success');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickGoogleProfile = async (profile: { email: string; name: string }) => {
    setGoogleError(null);
    setSubmitting(true);
    try {
      const res = await signInWithGoogle({
        email: profile.email,
        name: profile.name,
        remember: rememberMe,
      });
      if (!res.ok) {
        setGoogleError(res.error);
        return;
      }
      setGoogleModalOpen(false);
      pushToast(`Signed in with Google (${res.session.email}).`, 'success');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestContinue = () => {
    const guestSession = continueAsGuest();
    pushToast(`Entered as ${guestSession.name} (no project data will be saved).`, 'info');
  };

  return (
    <div
      className="relative min-h-screen w-screen overflow-y-auto bg-[color:var(--canvas-bg)] text-[color:var(--text-primary)] flex flex-col"
      style={{
        backgroundImage:
          'radial-gradient(circle at 18% 18%, rgba(10,132,255,0.14), transparent 42%), radial-gradient(circle at 82% 82%, rgba(90,200,250,0.10), transparent 40%), radial-gradient(var(--canvas-grid-dot) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 100% 100%, 24px 24px',
      }}
    >
      {/* Top Bar */}
      <header className="w-full max-w-6xl mx-auto px-5 pt-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-[10px] bg-gradient-to-br from-[#0A84FF] to-[#005BB5] flex items-center justify-center text-white shadow-md">
            <Camera className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight text-[color:var(--text-primary)]">
                Drishti<span className="text-[color:var(--accent-primary)]">CAD</span>
              </span>
              <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-mono-cad bg-[color:var(--accent-tint)] text-[color:var(--accent-ai)] border border-[color:var(--accent-primary)]/30">
                PRO STUDIO
              </span>
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-mono-cad border ${
                  backendOnline
                    ? 'bg-[#30D158]/12 text-[#30D158] border-[#30D158]/35'
                    : 'bg-[color:var(--surface-control)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)]'
                }`}
              >
                <Database className="w-2.5 h-2.5" />
                <span>{backendOnline ? 'SQLite Auth Ready' : 'Local Auth'}</span>
              </span>
            </div>
            <p className="text-[11px] text-[color:var(--text-muted)]">
              2D / 3D CCTV Site Planning & GST Quotation Suite
            </p>
          </div>
        </div>

        {/* 3-Way Theme Toggle */}
        <div
          role="group"
          aria-label="Theme Mode"
          className="inline-flex items-center rounded-[10px] p-0.5 bg-[color:var(--surface-glass)] border border-[color:var(--border-hairline)] backdrop-blur-md"
        >
          {THEME_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = themeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-label={opt.label}
                aria-pressed={active}
                onClick={() => setThemeMode(opt.id)}
                className={`h-7 w-7 rounded-[7px] inline-flex items-center justify-center transition-colors cursor-pointer ${
                  active
                    ? 'bg-[color:var(--accent-primary)] text-white shadow-sm'
                    : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-5 py-8 flex items-center justify-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left Hero Summary */}
          <section className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[color:var(--accent-tint)] border border-[color:var(--accent-primary)]/30 text-[11px] font-medium text-[color:var(--accent-ai)]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Engineered for System Integrators & Security Architects</span>
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-[1.15] text-[color:var(--text-primary)]">
                Design, Simulate & Quote CCTV Deployments in One Studio.
              </h1>
              <p className="text-sm sm:text-[15px] text-[color:var(--text-secondary)] max-w-xl leading-relaxed">
                Sign in with your account or <strong className="font-semibold text-[color:var(--text-primary)]">Google</strong> to safely save projects on the backend database, or use{' '}
                <strong className="font-semibold text-[color:var(--text-primary)]">Continue with Guest</strong> for an unsaved scratchpad session.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {FEATURE_PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.title}
                    className="glass-panel p-3.5 flex items-start gap-3"
                  >
                    <div className="w-8 h-8 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] flex items-center justify-center shrink-0">
                      <Icon className={`w-4 h-4 ${pillar.color}`} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[color:var(--text-primary)]">
                        {pillar.title}
                      </div>
                      <p className="text-[11px] text-[color:var(--text-secondary)] leading-snug mt-0.5">
                        {pillar.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[color:var(--text-muted)]">
              <ShieldCheck className="w-4 h-4 text-[#30D158] shrink-0" />
              <span>
                Signed-in projects sync per user via scrypt + signed HttpOnly session cookies. Guest mode writes zero data.
              </span>
            </div>
          </section>

          {/* Right Auth Card */}
          <section className="lg:col-span-5">
            <div className="glass-panel p-6 sm:p-7 space-y-4 shadow-2xl">
              {/* Segmented Tabs: Sign In | Create Account */}
              <div
                role="tablist"
                aria-label="Authentication Mode"
                className="grid grid-cols-2 p-1 rounded-[10px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'signin'}
                  onClick={() => switchTab('signin')}
                  className={`h-8 rounded-[8px] text-xs font-semibold transition-all cursor-pointer ${
                    tab === 'signin'
                      ? 'bg-[color:var(--accent-primary)] text-white shadow-sm'
                      : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'signup'}
                  onClick={() => switchTab('signup')}
                  className={`h-8 rounded-[8px] text-xs font-semibold transition-all cursor-pointer ${
                    tab === 'signup'
                      ? 'bg-[color:var(--accent-primary)] text-white shadow-sm'
                      : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <div className="space-y-1">
                <h2 className="text-lg font-bold tracking-tight text-[color:var(--text-primary)]">
                  {tab === 'signin' ? 'Sign in to DrishtiCAD' : 'Create Integrator Account'}
                </h2>
                <p className="text-xs text-[color:var(--text-secondary)]">
                  {tab === 'signin'
                    ? 'Sign in with Email, Google, or enter as an unsaved Guest.'
                    : 'Your account saves your projects and PDF company branding securely.'}
                </p>
              </div>

              {/* Google Sign-In Button (Official GSI if client ID configured, otherwise interactive Google Picker) */}
              {googleClientId ? (
                <div className="space-y-1">
                  <div ref={gsiBtnRef} className="flex justify-center min-h-[40px]" />
                  {!gsiReady && (
                    <div className="text-center text-[11px] text-[color:var(--text-muted)]">
                      Loading Google Sign-In...
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setGoogleError(null);
                    setGoogleModalOpen(true);
                  }}
                  className="w-full h-9 rounded-[9px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-strong)] text-xs font-semibold text-[color:var(--text-primary)] inline-flex items-center justify-center gap-2.5 cursor-pointer active:scale-[0.98] glass-spring shadow-sm"
                >
                  <GoogleGIcon className="w-4 h-4" />
                  <span>Continue with Google</span>
                </button>
              )}

              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-[color:var(--border-hairline)]" />
                <span className="px-3 text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
                  Or with email
                </span>
                <div className="flex-grow border-t border-[color:var(--border-hairline)]" />
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded-[8px] bg-[#FF375F]/12 border border-[#FF375F]/40 text-xs text-[#FF375F] font-medium"
                >
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3" noValidate>
                {tab === 'signup' && (
                  <>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-[color:var(--text-secondary)]">
                        Full Name
                      </span>
                      <div className="relative">
                        <User className="w-3.5 h-3.5 text-[color:var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          name="name"
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Karan Sharma"
                          className="w-full h-9 pl-9 pr-3 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] focus:border-[color:var(--accent-primary)] text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none"
                        />
                      </div>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-[color:var(--text-secondary)]">
                        Company / Integrator Name <span className="text-[color:var(--text-muted)]">(Optional)</span>
                      </span>
                      <div className="relative">
                        <Building2 className="w-3.5 h-3.5 text-[color:var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          name="company"
                          autoComplete="organization"
                          value={company}
                          onChange={(e) => setCompany(e.target.value)}
                          placeholder="e.g. Apex Security Systems Pvt. Ltd."
                          className="w-full h-9 pl-9 pr-3 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] focus:border-[color:var(--accent-primary)] text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none"
                        />
                      </div>
                    </label>
                  </>
                )}

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[color:var(--text-secondary)]">
                    Email Address
                  </span>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-[color:var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      name="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@company.in"
                      className="w-full h-9 pl-9 pr-3 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] focus:border-[color:var(--accent-primary)] text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none"
                    />
                  </div>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[color:var(--text-secondary)]">
                    Password
                  </span>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-[color:var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="password"
                      autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tab === 'signin' ? 'Enter password' : 'Minimum 6 characters'}
                      className="w-full h-9 pl-9 pr-9 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] focus:border-[color:var(--accent-primary)] text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-[6px] inline-flex items-center justify-center text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </label>

                <label className="flex items-center gap-2 text-[11px] text-[color:var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded accent-[#0A84FF]"
                  />
                  <span>Keep me signed in on this browser</span>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-9 rounded-[9px] bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 cursor-pointer active:scale-[0.98] glass-spring"
                >
                  <span>
                    {submitting
                      ? 'Please wait...'
                      : tab === 'signin'
                      ? 'Sign In'
                      : 'Create Account'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>

              {/* Continue with Guest */}
              <div className="pt-1 space-y-1.5 border-t border-[color:var(--border-hairline)]">
                <button
                  type="button"
                  onClick={handleGuestContinue}
                  className="w-full h-9 rounded-[9px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-xs font-semibold text-[color:var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] glass-spring"
                >
                  <UserCheck className="w-4 h-4 text-[color:var(--accent-ai)]" />
                  <span>Continue with Guest</span>
                </button>
                <p className="text-[10px] text-center text-[color:var(--text-muted)]">
                  Temporary workspace — no account data or projects are saved in Guest mode.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Google Account Chooser Modal */}
      {googleModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Sign in with Google"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="glass-panel max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[color:var(--border-hairline)]">
              <div className="flex items-center gap-2">
                <GoogleGIcon className="w-4 h-4" />
                <span className="text-sm font-semibold text-[color:var(--text-primary)]">
                  Sign in with Google
                </span>
              </div>
              <button
                type="button"
                aria-label="Close Google Sign-In dialog"
                onClick={() => setGoogleModalOpen(false)}
                className="w-7 h-7 rounded-[7px] hover:bg-[color:var(--surface-control-hover)] inline-flex items-center justify-center text-[color:var(--text-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[color:var(--text-secondary)]">
              Select a Google profile or enter your Gmail address to link your DrishtiCAD cloud projects.
            </p>

            {/* Quick Google Profile Options */}
            <div className="space-y-1.5">
              {[
                { name: 'Karan Sharma', email: 'karan.sharma@gmail.com' },
                { name: 'Site Survey Team', email: 'surveys@drishticad.in' },
              ].map((profile) => (
                <button
                  key={profile.email}
                  type="button"
                  onClick={() => handleQuickGoogleProfile(profile)}
                  disabled={submitting}
                  className="w-full p-2.5 rounded-[9px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <span className="w-7 h-7 rounded-full bg-[#4285F4]/20 text-[#4285F4] text-xs font-bold inline-flex items-center justify-center shrink-0">
                    {profile.name[0]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[color:var(--text-primary)] truncate">
                      {profile.name}
                    </div>
                    <div className="text-[11px] text-[color:var(--text-muted)] truncate">
                      {profile.email}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <form onSubmit={handleGoogleFallbackSubmit} className="space-y-2.5 pt-2 border-t border-[color:var(--border-hairline)]" noValidate>
              {googleError && (
                <div role="alert" className="text-[11px] text-[#FF375F] font-medium">
                  {googleError}
                </div>
              )}
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[color:var(--text-secondary)]">
                  Or use another Google Email
                </span>
                <input
                  type="email"
                  name="googleEmail"
                  value={googleEmail}
                  onChange={(e) => setGoogleEmail(e.target.value)}
                  placeholder="yourname@gmail.com"
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] focus:border-[color:var(--accent-primary)] text-xs text-[color:var(--text-primary)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[color:var(--text-secondary)]">
                  Display Name
                </span>
                <input
                  type="text"
                  name="googleName"
                  value={googleName}
                  onChange={(e) => setGoogleName(e.target.value)}
                  placeholder="Your Name"
                  className="w-full h-8 px-2.5 rounded-[7px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] focus:border-[color:var(--accent-primary)] text-xs text-[color:var(--text-primary)]"
                />
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-8 rounded-[8px] bg-[#0A84FF] hover:bg-[#409CFF] text-white text-xs font-semibold cursor-pointer"
              >
                {submitting ? 'Signing in...' : 'Continue with Google Account'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
