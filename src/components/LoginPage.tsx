import React, { useState } from 'react';
import {
  ArrowRight,
  Box,
  Building2,
  Camera,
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
} from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useProjectStore } from '@/store/useProjectStore';
import { type ThemeMode, useUiStore } from '@/store/useUiStore';

type AuthTab = 'signin' | 'signup';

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
    title: '43+ Camera Library',
    desc: 'Prama India, Hikvision, CP Plus, Dahua, Honeywell, VIGI & Tiandy optics.',
  },
  {
    icon: Box,
    color: 'text-[#5AC8FA]',
    title: 'Wall-Occluded 2D & 3D POV',
    desc: 'Live EN 62676-4 DORI cones, IR night vision & Picture-in-Picture camera lens.',
  },
  {
    icon: FileCode2,
    color: 'text-[#FF9F0A]',
    title: 'AutoCAD, PDF & Satellite',
    desc: 'Import .dxf, .plt, .hpgl, .dwg/.dwt/.dwf specs, PDFs, or Google/OSM buildings.',
  },
  {
    icon: ReceiptIndianRupee,
    color: 'text-[#30D158]',
    title: 'GST BOQ & 3-Page Proposals',
    desc: 'Auto NVR/PoE sizing, 30d H.265 HDD math, Cat6 runs & instant PDF/DXF export.',
  },
];

export const LoginPage: React.FC = () => {
  const signIn = useAuthStore((s) => s.signIn);
  const register = useAuthStore((s) => s.register);
  const continueAsGuest = useAuthStore((s) => s.continueAsGuest);
  const savedUsersCount = useAuthStore((s) => s.users.length);

  const themeMode = useUiStore((s) => s.themeMode);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const setBomSettings = useProjectStore((s) => s.setBomSettings);
  const currentCompanyName = useProjectStore((s) => s.bomSettings.companyName);

  const [tab, setTab] = useState<AuthTab>('signin');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  const handleGuestContinue = () => {
    const guestSession = continueAsGuest();
    pushToast(`Entered workspace as ${guestSession.name}.`, 'info');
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
                Sign in to save your integrator branding and access your workspace, or jump straight in with{' '}
                <strong className="font-semibold text-[color:var(--text-primary)]">Continue with Guest</strong>{' '}
                with zero setup.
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
                Local-first privacy: Floor plans, CAD drawings, and quotations remain stored securely on your device.
              </span>
            </div>
          </section>

          {/* Right Auth Card */}
          <section className="lg:col-span-5">
            <div className="glass-panel p-6 sm:p-7 space-y-5 shadow-2xl">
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
                    ? savedUsersCount > 0
                      ? 'Enter your credentials to resume your workspace.'
                      : 'New here? Switch to Create Account or continue immediately as a guest.'
                    : 'Set up your name and company profile for branded PDF proposals.'}
                </p>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="px-3 py-2 rounded-[8px] bg-[#FF375F]/12 border border-[#FF375F]/40 text-xs text-[#FF375F] font-medium"
                >
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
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

              {/* Divider */}
              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-[color:var(--border-hairline)]" />
                <span className="px-3 text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
                  Or instant access
                </span>
                <div className="flex-grow border-t border-[color:var(--border-hairline)]" />
              </div>

              {/* Continue with Guest */}
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={handleGuestContinue}
                  className="w-full h-9 rounded-[9px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-strong)] text-xs font-semibold text-[color:var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] glass-spring"
                >
                  <UserCheck className="w-4 h-4 text-[color:var(--accent-ai)]" />
                  <span>Continue with Guest</span>
                </button>
                <p className="text-[10px] text-center text-[color:var(--text-muted)]">
                  Full access to 2D Plan, Satellite Map, 3D Lens POV & PDF/DXF exports without registration.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
