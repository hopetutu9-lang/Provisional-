import { useEffect, useMemo, useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, Bell, BookOpen,
  Check, CircleHelp, Clock3, Download, Eye, EyeOff, FileText, KeyRound,
  LayoutDashboard, Link2, ListFilter, LoaderCircle,
  LockKeyhole, LogOut, Menu, RefreshCw, ScanLine, Search, Settings2, ShieldAlert,
  ShieldCheck, UserRound, Users, Wallet, Zap,
} from 'lucide-react';
import {
  useLogin, useLogout, useGetSession, getGetSessionQueryKey, useChangePassword,
  useGetDashboard, getGetDashboardQueryKey, useGetMarkets, getGetMarketsQueryKey,
  useGetKlines, getGetKlinesQueryKey, useGetSignals, getGetSignalsQueryKey,
  useScanSignals, useGetTrades, getGetTradesQueryKey, useGetPositions,
  getGetPositionsQueryKey, useClosePosition, useGetOrders, getGetOrdersQueryKey,
  useGetSettings, getGetSettingsQueryKey, useUpdateSettings, useControlBot,
  useEmergencyStop, useValidateBinanceCredentials, useConnectBinance,
  useDisconnectBinance, useGetBinanceAccount, getGetBinanceAccountQueryKey,
  useSetLeverage, useSetMarginMode, useGetLogs, getGetLogsQueryKey,
  useGetUsers, getGetUsersQueryKey, useCreateUser, useUpdateUser, useExportReport,
  getExportReportQueryKey,
} from '@workspace/api-client-react';
import type {
  AccountSnapshot, AppLog, AppUser, AuthState, BotSettings, BotSettingsInput, Candle,
  GetKlinesInterval, GetSignalsStatus, GetTradesStatus, MarketTicker, Position,
  Signal, Trade,
} from '@workspace/api-client-react';
import { Link, Route, Router as WouterRouter, Switch, useLocation } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

const navItems = [
  { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { href: '/markets', label: 'Markets', icon: BarChart3 },
  { href: '/signals', label: 'Signals', icon: ScanLine },
  { href: '/trades', label: 'Trades', icon: Activity },
  { href: '/account', label: 'Account', icon: UserRound },
];

function money(value: number | null | undefined, digits = 2) {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function compact(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return '—';
  return Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
}
function date(value?: string | number | null) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
function errText(error: unknown) {
  if (!error) return '';
  if (typeof error === 'object' && error && 'message' in error) return String((error as { message: unknown }).message);
  return 'Request failed. Check the connection and try again.';
}
function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>{children}</section>;
}
function SectionTitle({ eyebrow, title, detail, action }: { eyebrow?: string; title: string; detail?: string; action?: ReactNode }) {
  return <div className="section-title"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2>{detail && <p>{detail}</p>}</div>{action && <div>{action}</div>}</div>;
}
function StatusPill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'good' | 'bad' | 'warn' | 'muted' | 'gold' }) {
  return <span className={`pill pill-${tone}`}><i />{children}</span>;
}
function Button({ children, onClick, disabled, variant = 'secondary', type = 'button', className = '', title }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; variant?: 'primary' | 'secondary' | 'danger' | 'quiet'; type?: 'button' | 'submit'; className?: string; title?: string;
}) {
  return <button type={type} title={title} onClick={onClick} disabled={disabled} className={`button button-${variant} ${className}`}>{children}</button>;
}
function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
function Empty({ title, detail, icon: Icon = Search }: { title: string; detail: string; icon?: typeof Search }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={19} /></span><strong>{title}</strong><p>{detail}</p></div>;
}
function QueryState({ loading, error, retry, children }: { loading: boolean; error: unknown; retry: () => void; children: ReactNode }) {
  if (loading) return <div className="skeleton-wrap"><div className="skeleton-line wide" /><div className="skeleton-line" /><div className="skeleton-block" /></div>;
  if (error) return <div className="query-error"><ShieldAlert size={18} /><div><strong>Data unavailable</strong><span>{errText(error)}</span></div><Button onClick={retry}><RefreshCw size={14} /> Retry</Button></div>;
  return <>{children}</>;
}
function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`input ${props.className || ''}`} />;
}
function SelectInput({ value, onChange, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} value={value} onChange={onChange} className={`input select ${props.className || ''}`}>{children}</select>;
}
function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span /><b>{label}</b></button>;
}

function LoginPage() {
  const session = useGetSession({ query: { queryKey: getGetSessionQueryKey(), retry: false } });
  const login = useLogin();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (session.data?.authenticated) setLocation('/dashboard'); }, [session.data, setLocation]);
  function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    login.mutate({ data: { email, password } }, {
      onSuccess: (result: AuthState) => {
        queryClient.setQueryData(getGetSessionQueryKey(), result);
        setLocation('/dashboard');
      },
      onError: (e) => setError(errText(e)),
    });
  }
  return <main className="login-screen">
    <div className="login-brand"><div className="brand-mark"><span /></div><div><strong>BINANCE<span> / </span>ICT SMC</strong><small>FUTURES OPERATIONS</small></div></div>
    <div className="login-grid">
      <div className="login-copy"><div className="eyebrow"><span className="live-dot" /> SECURE EXECUTION CONSOLE</div>
        <h1>Clarity at<br /><em>every position.</em></h1>
        <p>Supervise USDT-M futures execution, strategy decisions, and exchange health from one operations cockpit.</p>
        <div className="login-assurance"><ShieldCheck size={16} /><span>Session protected</span><span className="separator-dot" /><span>USDT-M Futures</span><span className="separator-dot" /><span>Testnet-first</span></div>
      </div>
      <Panel className="login-panel">
        <div className="login-panel-head"><span className="panel-icon"><KeyRound size={17} /></span><div><h2>Sign in</h2><p>Use your operations credentials</p></div></div>
        <form onSubmit={submit} className="form-stack">
          <Field label="Email address"><TextInput data-testid="input-login-email" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com" /></Field>
          <Field label="Password"><div className="password-wrap"><TextInput data-testid="input-login-password" type={visible ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" /><button type="button" className="visibility" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></Field>
          {error && <div className="form-error" role="alert">{error}</div>}
          {session.isError && <div className="inline-note"><CircleHelp size={15} /> No active session. Sign in to continue.</div>}
          <Button type="submit" variant="primary" className="full-button" disabled={login.isPending}>{login.isPending ? <><LoaderCircle className="spin" size={16} /> Verifying session</> : <>Open operations console <ArrowRight size={16} /></>}</Button>
        </form>
        <div className="login-foot"><LockKeyhole size={13} /> Authorized personnel only</div>
      </Panel>
    </div>
    <div className="login-footer"><span>ICT + SMC FUTURES CONTROL</span><span>BINANCE USDT-M · PRIVATE WORKSPACE</span></div>
  </main>;
}

function AppShell({ children, session }: { children: ReactNode; session: AuthState }) {
  const [location, setLocation] = useLocation();
  const logout = useLogout();
  const account = useGetBinanceAccount({ query: { queryKey: getGetBinanceAccountQueryKey(), retry: false } });
  const [menuOpen, setMenuOpen] = useState(false);
  const isAdmin = session.role === 'admin';
  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const connect = () => {
      if (closed) return;
      socket = new WebSocket(`${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`);
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type !== 'tickers' || !Array.isArray(message.data)) return;
          queryClient.setQueryData<MarketTicker[]>(getGetMarketsQueryKey(), (current = []) => {
            const updates = new Map<string, MarketTicker>(message.data.map((ticker: MarketTicker) => [ticker.symbol, ticker]));
            const merged = current.map((ticker) => updates.get(ticker.symbol) ?? ticker);
            const known = new Set(current.map((ticker) => ticker.symbol));
            return [...merged, ...message.data.filter((ticker: MarketTicker) => !known.has(ticker.symbol))];
          });
        } catch {
          // Ignore malformed market messages and preserve the last valid snapshot.
        }
      };
      socket.onclose = () => {
        if (!closed) retry = setTimeout(connect, 2500);
      };
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, [session.email]);
  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen ? 'mobile-open' : ''}`}>
      <Link href="/dashboard" className="brand-lockup" onClick={() => setMenuOpen(false)}><div className="brand-mark"><span /></div><div><strong>BINANCE<span> / </span>ICT SMC</strong><small>FUTURES OPERATIONS</small></div></Link>
      <div className="workspace-label">WORKSPACE <span>01</span></div>
      <nav className="side-nav" aria-label="Main navigation">{navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setMenuOpen(false)} className={`nav-link ${location === href || (href === '/dashboard' && location === '/') ? 'active' : ''}`} data-testid={`link-${label.toLowerCase()}`}><Icon size={17} /><span>{label}</span>{label === 'Signals' && <span className="nav-trailing"><span className="tiny-live" /></span>}</Link>)}</nav>
      {isAdmin && <><div className="workspace-label admin-label">CONTROL ROOM <span>ADMIN</span></div><Link href="/admin" onClick={() => setMenuOpen(false)} className={`nav-link ${location === '/admin' ? 'active' : ''}`} data-testid="link-admin"><Settings2 size={17} /><span>Admin controls</span><span className="nav-trailing"><ArrowRight size={13} /></span></Link></>}
      <div className="sidebar-spacer" />
      <div className="connection-card"><div className="connection-head"><span className={`connection-dot ${account.data?.connected ? 'connected' : ''}`} /><b>Exchange link</b><span className={`connection-state ${account.data?.connected ? 'is-connected' : ''}`}>{account.isLoading ? 'CHECKING' : account.data?.connected ? 'ONLINE' : 'OFFLINE'}</span></div><p>{account.data?.connected ? `${account.data.environment.toUpperCase()} account connected` : 'No active Binance account connection.'}</p><Link href="/account" className="connection-link">View connection <ArrowRight size={13} /></Link></div>
      <div className="sidebar-user"><div className="user-initial">{session.email.slice(0, 1).toUpperCase()}</div><div className="user-meta"><b>{session.email}</b><span>{session.role.toUpperCase()} ACCESS</span></div><button className="icon-button" title="Sign out" onClick={() => logout.mutate(undefined, { onSuccess: () => { queryClient.removeQueries({ queryKey: getGetSessionQueryKey() }); setLocation('/'); } })} data-testid="button-logout"><LogOut size={16} /></button></div>
    </aside>
    {menuOpen && <button aria-label="Close menu" className="mobile-shade" onClick={() => setMenuOpen(false)} />}
    <div className="main-column">
      <header className="topbar">
        <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMenuOpen(true)}><Menu size={19} /></button>
        <div className="crumb"><span>Operations</span><span className="crumb-slash">/</span><b>{location === '/admin' ? 'Admin controls' : navItems.find(n => n.href === location)?.label || 'Home'}</b></div>
        <div className="topbar-right"><div className="market-clock"><span className="live-dot" /> MARKET DATA <b>LIVE FEED</b></div><div className="topbar-divider" /><button className="icon-button" aria-label="Notifications"><Bell size={16} /></button><div className="top-avatar">{session.email.slice(0, 1).toUpperCase()}</div></div>
      </header>
      <main className="page-content">{children}</main>
      <nav className="mobile-nav" aria-label="Mobile navigation">{navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={location === href || (href === '/dashboard' && location === '/') ? 'selected' : ''} data-testid={`mobile-${label.toLowerCase()}`}><Icon size={18} /><span>{label}</span></Link>)}</nav>
    </div>
  </div>;
}

function DashboardPage() {
  const q = useGetDashboard({ query: { queryKey: getGetDashboardQueryKey(), refetchInterval: 30000 } });
  const data = q.data;
  const bot = data?.bot;
  const account = data?.account;
  return <div className="page-stack">
    <div className="page-heading"><div><div className="eyebrow">OPERATIONS OVERVIEW · {new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()}</div><h1>Good to have you back.</h1><p>Your execution environment, at a glance.</p></div><div className="heading-actions"><StatusPill tone={account?.connected ? 'good' : 'bad'}>{account?.connected ? 'EXCHANGE CONNECTED' : 'EXCHANGE DISCONNECTED'}</StatusPill><span className="updated-at"><Clock3 size={13} /> Updated {date(data?.updatedAt)}</span></div></div>
    <QueryState loading={q.isLoading} error={q.error} retry={() => q.refetch()}>{data && <>
      <Panel className="bot-banner"><div className="banner-symbol"><Zap size={20} /></div><div className="bot-banner-copy"><span className="eyebrow">EXECUTION ENGINE</span><h2>Bot status <StatusPill tone={bot?.status === 'running' ? 'good' : bot?.status === 'emergency' ? 'bad' : 'warn'}>{bot?.status?.toUpperCase()}</StatusPill></h2><p>{bot?.environment?.toUpperCase()} environment <span className="separator-dot" /> Auto trading {bot?.autoTrading ? 'enabled' : 'disabled'} <span className="separator-dot" /> Entries {bot?.entriesHalted ? 'halted' : 'available'}</p></div><div className="banner-right"><span>LIVE TRADING</span><b className={bot?.liveTradingEnabled ? 'text-warn' : ''}>{bot?.liveTradingEnabled ? 'ENABLED' : 'DISABLED'}</b></div><Link href="/admin" className="banner-action">Operations controls <ArrowRight size={15} /></Link></Panel>
      <div className="metrics-grid">
        <Metric label="Wallet balance" value={account?.walletBalance == null ? '—' : `$${money(account.walletBalance)}`} suffix={account?.connected ? account.environment.toUpperCase() : 'NO EXCHANGE DATA'} icon={Wallet} />
        <Metric label="Realized P&L" value={`${(data.metrics.realizedPnl >= 0 ? '+' : '−')}$${money(Math.abs(data.metrics.realizedPnl))}`} suffix={`${data.metrics.totalTrades} closed trades`} icon={data.metrics.realizedPnl >= 0 ? ArrowUpRight : ArrowDownRight} tone={data.metrics.realizedPnl >= 0 ? 'positive' : 'negative'} />
        <Metric label="Daily P&L" value={`${(data.metrics.dailyPnl >= 0 ? '+' : '−')}$${money(Math.abs(data.metrics.dailyPnl))}`} suffix="Current session" icon={BarChart3} tone={data.metrics.dailyPnl >= 0 ? 'positive' : 'negative'} />
        <Metric label="Win rate" value={`${money(data.metrics.winRate, 1)}%`} suffix="Reported performance" icon={Activity} />
      </div>
      <div className="dashboard-grid">
        <Panel className="account-panel"><SectionTitle eyebrow="EXCHANGE ACCOUNT" title="Account snapshot" detail={`${account?.environment?.toUpperCase()} · refreshed ${date(account?.updatedAt)}`} action={<Link href="/account" className="text-link">Manage <ArrowRight size={14} /></Link>} />
          {!account?.connected ? <Empty title="No exchange account connected" detail="Connect a Binance account to view wallet balance, margin, and open positions." icon={Link2} /> : <div className="account-summary">
            <div className="balance-major"><span>Wallet balance</span><strong>{account.walletBalance == null ? '—' : `$${money(account.walletBalance)}`}<small> USDT</small></strong></div>
            <div className="balance-stats"><div><span>Available margin</span><b>{account.availableMargin == null ? '—' : `$${money(account.availableMargin)}`}</b></div><div><span>Unrealized P&L</span><b className={(account.unrealizedPnl || 0) >= 0 ? 'positive' : 'negative'}>{account.unrealizedPnl == null ? '—' : `${account.unrealizedPnl >= 0 ? '+' : '−'}$${money(Math.abs(account.unrealizedPnl))}`}</b></div></div>
          </div>}
        </Panel>
        <Panel className="positions-panel"><SectionTitle eyebrow="RISK EXPOSURE" title="Open positions" action={<Link href="/trades" className="text-link">View all <ArrowRight size={14} /></Link>} />
          {account?.connected && account.positions?.length ? <div className="mini-position-list">{account.positions.slice(0, 4).map((p, i) => <PositionLine key={`${p.symbol}-${i}`} p={p} />)}</div> : <Empty title="No open positions" detail="Positions from the connected account will appear here." icon={Activity} />}
        </Panel>
      </div>
      <div className="dashboard-grid second-row">
        <Panel><SectionTitle eyebrow="STRATEGY OUTPUT" title="Recent signals" action={<Link href="/signals" className="text-link">All signals <ArrowRight size={14} /></Link>} />
          {data.recentSignals.length ? <div className="signal-list">{data.recentSignals.slice(0, 4).map(s => <SignalLine key={s.id} s={s} />)}</div> : <Empty title="No recent signals" detail="A scan will add strategy decisions here." icon={ScanLine} />}</Panel>
        <Panel><SectionTitle eyebrow="EXECUTION HISTORY" title="Recent trades" action={<Link href="/trades" className="text-link">Trade history <ArrowRight size={14} /></Link>} />
          {data.recentTrades.length ? <div className="trade-list">{data.recentTrades.slice(0, 4).map(t => <TradeLine key={t.id} t={t} />)}</div> : <Empty title="No trades recorded" detail="Executed trades will appear once the strategy submits an order." icon={FileText} />}</Panel>
      </div>
    </>}</QueryState>
  </div>;
}
function Metric({ label, value, suffix, icon: Icon, tone }: { label: string; value: string; suffix: string; icon: typeof Wallet; tone?: string }) {
  return <Panel className="metric-card"><div className="metric-top"><span>{label}</span><Icon size={16} /></div><strong className={tone || ''}>{value}</strong><small>{suffix}</small></Panel>;
}
function PositionLine({ p, onClose }: { p: Position; onClose?: () => void }) {
  return <div className="position-line"><div className={`direction-tag ${p.direction === 'LONG' ? 'long' : 'short'}`}>{p.direction}</div><div className="instrument"><b>{p.symbol}</b><span>{p.leverage}× · {p.marginMode}</span></div><div className="instrument-prices"><span>Entry <b>{money(p.entryPrice, 4)}</b></span><span>Mark <b>{money(p.markPrice, 4)}</b></span></div><strong className={`position-pnl ${p.unrealizedPnl >= 0 ? 'positive' : 'negative'}`}>{p.unrealizedPnl >= 0 ? '+' : '−'}${money(Math.abs(p.unrealizedPnl))}</strong>{onClose && <Button variant="danger" onClick={onClose}>Close</Button>}</div>;
}
function SignalLine({ s }: { s: Signal }) {
  return <div className="signal-line"><div className={`direction-marker ${s.direction === 'LONG' ? 'long' : 'short'}`}>{s.direction === 'LONG' ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />}</div><div className="instrument"><b>{s.symbol}</b><span>{s.timeframe} · {s.confidence}% confidence</span></div><div className="signal-price"><span>ENTRY</span><b>{money(s.entry, 4)}</b></div><StatusPill tone={s.status === 'accepted' || s.status === 'open' ? 'good' : s.status === 'rejected' ? 'bad' : 'muted'}>{s.status.toUpperCase()}</StatusPill></div>;
}
function TradeLine({ t }: { t: Trade }) {
  return <div className="trade-line"><div className={`direction-tag ${t.direction === 'LONG' ? 'long' : 'short'}`}>{t.direction}</div><div className="instrument"><b>{t.symbol}</b><span>{date(t.createdAt)}</span></div><div className="trade-entry"><span>ENTRY</span><b>{money(t.entry, 4)}</b></div><div className="trade-entry"><span>SIZE</span><b>{money(t.quantity, 3)}</b></div><strong className={`position-pnl ${t.pnl >= 0 ? 'positive' : 'negative'}`}>{t.pnl >= 0 ? '+' : '−'}${money(Math.abs(t.pnl))}</strong></div>;
}

function MarketsPage() {
  const tickers = useGetMarkets({ query: { queryKey: getGetMarketsQueryKey(), refetchInterval: 15000 } });
  const [selected, setSelected] = useState('BTCUSDT');
  const [interval, setInterval] = useState<GetKlinesInterval>('1h');
  const candles = useGetKlines({ symbol: selected, interval, limit: 80 }, { query: { queryKey: getGetKlinesQueryKey({ symbol: selected, interval, limit: 80 }), enabled: Boolean(selected), refetchInterval: 60000 } });
  const currentTicker = tickers.data?.find(t => t.symbol === selected);
  return <div className="page-stack">
    <SectionTitle eyebrow="MARKET MONITOR · USDT-M" title="Markets" detail="Live futures tickers and exchange candle data." action={<StatusPill tone={tickers.data ? 'good' : 'muted'}>{tickers.data ? 'FEED ACTIVE' : 'CONNECTING'}</StatusPill>} />
    <QueryState loading={tickers.isLoading} error={tickers.error} retry={() => tickers.refetch()}>{tickers.data && <div className="market-layout">
      <Panel className="market-list-panel"><div className="market-list-head"><div><span className="eyebrow">WATCHLIST</span><h3>USDT perpetuals</h3></div><button className="icon-button" aria-label="Refresh markets" onClick={() => tickers.refetch()}><RefreshCw size={15} /></button></div>
        {tickers.data.length ? <div className="market-list">{tickers.data.map((t: MarketTicker) => <button key={t.symbol} className={`market-row ${selected === t.symbol ? 'chosen' : ''}`} onClick={() => setSelected(t.symbol)} data-testid={`market-${t.symbol}`}><span className="market-token">{t.symbol.replace('USDT', '')}<small>/ USDT</small></span><span className="market-price"><b>{money(t.lastPrice, t.lastPrice < 1 ? 5 : 2)}</b><small className={t.changePercent >= 0 ? 'positive' : 'negative'}>{t.changePercent >= 0 ? '+' : ''}{money(t.changePercent, 2)}%</small></span></button>)}</div> : <Empty title="No market data returned" detail="The exchange did not provide any ticker rows." />}</Panel>
      <div className="chart-column"><Panel className="selected-market"><div><span className="eyebrow">SELECTED CONTRACT</span><h2>{selected.replace('USDT', '')}<small> / USDT</small></h2></div><div className="selected-price"><strong>{currentTicker ? money(currentTicker.lastPrice, currentTicker.lastPrice < 1 ? 5 : 2) : '—'}</strong><span className={currentTicker && currentTicker.changePercent >= 0 ? 'positive' : 'negative'}>{currentTicker ? `${currentTicker.changePercent >= 0 ? '+' : ''}${money(currentTicker.changePercent, 2)}%` : '—'}</span></div><div className="market-meta"><span>24H HIGH <b>{currentTicker ? money(currentTicker.highPrice, 2) : '—'}</b></span><span>24H LOW <b>{currentTicker ? money(currentTicker.lowPrice, 2) : '—'}</b></span><span>QUOTE VOL <b>{currentTicker ? compact(currentTicker.quoteVolume) : '—'}</b></span></div></Panel>
        <Panel className="chart-panel"><div className="chart-toolbar"><div><span className="eyebrow">CANDLE VIEW</span><h3>Price structure</h3></div><div className="interval-tabs">{(['15m', '1h', '4h'] as GetKlinesInterval[]).map(i => <button key={i} className={interval === i ? 'active' : ''} onClick={() => setInterval(i)}>{i}</button>)}</div></div>
          <QueryState loading={candles.isLoading} error={candles.error} retry={() => candles.refetch()}>{candles.data?.length ? <CandleChart candles={candles.data} /> : <Empty title="No candles available" detail="Candle history is not available for this selection." icon={BarChart3} />}</QueryState>
          <div className="chart-foot"><span><i className="legend-green" /> Up candle</span><span><i className="legend-red" /> Down candle</span><span>Exchange klines · {candles.data?.length || 0} bars</span></div>
        </Panel>
      </div>
    </div>}</QueryState>
  </div>;
}
function CandleChart({ candles }: { candles: Candle[] }) {
  const { shapes, min, max } = useMemo(() => {
    const min = Math.min(...candles.map(c => c.low)); const max = Math.max(...candles.map(c => c.high)); const range = max - min || 1;
    const shapes = candles.map((c, i) => {
      const x = 16 + i * (768 / candles.length) + (768 / candles.length) / 2;
      const y = (v: number) => 18 + ((max - v) / range) * 270;
      return { x, high: y(c.high), low: y(c.low), open: y(c.open), close: y(c.close), green: c.close >= c.open };
    });
    return { shapes, min, max };
  }, [candles]);
  return <div className="chart-svg-wrap"><svg viewBox="0 0 820 330" role="img" aria-label="Candlestick chart"><defs><pattern id="grid" width="80" height="54" patternUnits="userSpaceOnUse"><path d="M 80 0 L 0 0 0 54" fill="none" stroke="rgba(149,161,177,.09)" strokeWidth="1" /></pattern></defs><rect x="0" y="0" width="820" height="310" fill="url(#grid)" />{shapes.map((c, i) => <g key={i} stroke={c.green ? '#25c58a' : '#e45b61'} fill={c.green ? '#25c58a' : '#e45b61'}><line x1={c.x} x2={c.x} y1={c.high} y2={c.low} strokeWidth="1" /><rect x={c.x - 2.3} y={Math.min(c.open, c.close)} width="4.6" height={Math.max(2, Math.abs(c.close - c.open))} /></g>)}<text x="790" y="15" className="chart-label">{money(max, 2)}</text><text x="790" y="302" className="chart-label">{money(min, 2)}</text></svg></div>;
}

function SignalsPage() {
  const [status, setStatus] = useState<GetSignalsStatus>('all');
  const params = useMemo(() => ({ status, limit: 100 }), [status]);
  const signals = useGetSignals(params, { query: { queryKey: getGetSignalsQueryKey(params), refetchInterval: 30000 } });
  const settings = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const scan = useScanSignals();
  const client = useQueryClient();
  const [scanNotice, setScanNotice] = useState('');
  function runScan() {
    const symbols = settings.data?.symbols ?? [];
    if (!symbols.length) { setScanNotice('Configure at least one market symbol in Admin controls before scanning.'); return; }
    setScanNotice('');
    scan.mutate({ data: { symbols } }, { onSuccess: () => { setScanNotice(`Scan complete · ${symbols.length} configured markets checked.`); client.invalidateQueries({ queryKey: getGetSignalsQueryKey(params) }); client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); }, onError: e => setScanNotice(errText(e)) });
  }
  const rows = signals.data || [];
  return <div className="page-stack">
    <SectionTitle eyebrow="ICT + SMC STRATEGY ENGINE" title="Signals" detail="Review model decisions with entry context, risk levels, and confirmations." action={<Button variant="primary" onClick={runScan} disabled={scan.isPending}><ScanLine size={15} />{scan.isPending ? 'Scanning markets…' : 'Run market scan'}</Button>} />
    {scanNotice && <div className={scan.isError ? 'form-error' : 'inline-note'}>{scanNotice}</div>}
    <Panel className="signal-context"><div className="context-cell"><span>STRATEGY FILTERS</span><b>Structure · FVG · Order block · Liquidity sweep</b></div><div className="context-cell"><span>SCAN UNIVERSE</span><b>{settings.data?.symbols?.length ? `${settings.data.symbols.length} configured symbols` : 'Not configured'}</b></div><div className="context-cell"><span>MIN CONFIDENCE</span><b>{settings.data ? `${settings.data.minConfidence}%` : '—'}</b></div><div className="context-cell"><span>LAST QUERY</span><b>{signals.dataUpdatedAt ? date(signals.dataUpdatedAt) : 'Awaiting signal data'}</b></div></Panel>
    <Panel><div className="table-heading"><div><span className="eyebrow">DECISION REGISTER</span><h3>Strategy signals <span className="count-badge">{rows.length}</span></h3></div><SelectInput aria-label="Filter signals" value={status} onChange={e => setStatus(e.target.value as GetSignalsStatus)}><option value="all">All decisions</option><option value="accepted">Accepted</option><option value="open">Open</option><option value="rejected">Rejected</option><option value="closed">Closed</option></SelectInput></div>
      <QueryState loading={signals.isLoading} error={signals.error} retry={() => signals.refetch()}>{rows.length ? <div className="table-scroll"><table><thead><tr><th>CONTRACT / TIME</th><th>DECISION</th><th>CONFIDENCE</th><th>ENTRY</th><th>STOP LOSS</th><th>TAKE PROFIT</th><th>STATUS</th></tr></thead><tbody>{rows.map(s => <SignalRow key={s.id} s={s} />)}</tbody></table></div> : <Empty title="No signals in this view" detail="Run a scan to evaluate configured markets, or adjust the status filter." icon={ScanLine} />}</QueryState>
    </Panel>
  </div>;
}
function SignalRow({ s }: { s: Signal }) {
  const [open, setOpen] = useState(false);
  return <><tr onClick={() => setOpen(!open)} className="click-row"><td><b>{s.symbol}</b><small>{s.timeframe} · {date(s.createdAt)}</small></td><td><span className={`direction-tag ${s.direction === 'LONG' ? 'long' : 'short'}`}>{s.direction}</span></td><td><b>{s.confidence}%</b><div className="confidence-track"><i style={{ width: `${Math.min(100, s.confidence)}%` }} /></div></td><td className="mono">{money(s.entry, 4)}</td><td className="mono">{money(s.stopLoss, 4)}</td><td className="mono">{s.takeProfits.length ? s.takeProfits.map(p => money(p, 4)).join(' · ') : '—'}</td><td><StatusPill tone={s.status === 'accepted' || s.status === 'open' ? 'good' : s.status === 'rejected' ? 'bad' : 'muted'}>{s.status}</StatusPill></td></tr>{open && <tr className="detail-row"><td colSpan={7}><div className="signal-details"><div><b>Confirmations</b><span>{s.confirmations.length ? s.confirmations.join(' · ') : 'No confirmations returned'}</span></div><div><b>Decision context</b><span>{s.reasons.length ? s.reasons.join(' · ') : 'No reasons returned'}</span></div></div></td></tr>}</>;
}

function TradesPage() {
  const [filter, setFilter] = useState<GetTradesStatus>('all');
  const params = useMemo(() => ({ status: filter }), [filter]);
  const trades = useGetTrades(params, { query: { queryKey: getGetTradesQueryKey(params) } });
  const positions = useGetPositions({ query: { queryKey: getGetPositionsQueryKey(), refetchInterval: 20000 } });
  const orders = useGetOrders({ query: { queryKey: getGetOrdersQueryKey(), refetchInterval: 30000 } });
  const close = useClosePosition();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const [exportOn, setExportOn] = useState(false);
  const report = useExportReport({ query: { queryKey: getExportReportQueryKey(), enabled: exportOn } });
  useEffect(() => {
    if (report.data && exportOn) {
      const blob = new Blob([report.data], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'futures-trade-report.csv'; a.click(); URL.revokeObjectURL(url); setExportOn(false);
    }
  }, [report.data, exportOn]);
  function closePosition(symbol: string) {
    if (!window.confirm(`Close the ${symbol} position at market? This submits an exchange action.`)) return;
    close.mutate({ symbol }, { onSuccess: () => { setNotice(`${symbol} close request submitted.`); client.invalidateQueries({ queryKey: getGetPositionsQueryKey() }); client.invalidateQueries({ queryKey: getGetTradesQueryKey(params) }); client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); }, onError: e => setNotice(errText(e)) });
  }
  return <div className="page-stack">
    <SectionTitle eyebrow="POSITION & ORDER MANAGEMENT" title="Trades" detail="Monitor live exposure, working orders, and execution history." action={<Button onClick={() => setExportOn(true)} disabled={report.isFetching}><Download size={15} />{report.isFetching ? 'Preparing report…' : 'Export report'}</Button>} />
    {notice && <div className="inline-note">{notice}</div>}
    {report.error && <div className="form-error">{errText(report.error)}</div>}
    <Panel><SectionTitle eyebrow="EXCHANGE EXPOSURE" title="Open positions" detail="Positions are read directly from the connected exchange account." />
      <QueryState loading={positions.isLoading} error={positions.error} retry={() => positions.refetch()}>{positions.data?.length ? <div className="position-table">{positions.data.map(p => <PositionLine key={p.symbol} p={p} onClose={() => closePosition(p.symbol)} />)}</div> : <Empty title="No open positions" detail="There is no current exchange exposure to manage." icon={Activity} />}</QueryState>
    </Panel>
    <Panel><div className="table-heading"><div><span className="eyebrow">ORDER MONITOR</span><h3>Recent orders <span className="count-badge">{orders.data?.length ?? 0}</span></h3></div><Button className="small-button" onClick={() => orders.refetch()}><RefreshCw size={14} /> Refresh</Button></div>
      <QueryState loading={orders.isLoading} error={orders.error} retry={() => orders.refetch()}>{orders.data?.length ? <div className="table-scroll"><table><thead><tr><th>CONTRACT</th><th>ORDER ID</th><th>SIDE / TYPE</th><th>QUANTITY</th><th>PRICE</th><th>STATUS</th><th>UPDATED</th></tr></thead><tbody>{orders.data.map(o => <tr key={o.orderId}><td><b>{o.symbol}</b></td><td className="mono">{o.orderId}</td><td>{o.side} / {o.type}</td><td className="mono">{money(o.quantity, 4)}</td><td className="mono">{money(o.price, 4)}</td><td><StatusPill tone={o.status.toLowerCase().includes('fill') ? 'good' : 'muted'}>{o.status}</StatusPill></td><td>{date(o.updateTime)}</td></tr>)}</tbody></table></div> : <Empty title="No recent orders" detail="Orders will appear here when returned by the exchange." icon={ListFilter} />}</QueryState>
    </Panel>
    <Panel><div className="table-heading"><div><span className="eyebrow">EXECUTION LEDGER</span><h3>Trade history</h3></div><SelectInput aria-label="Filter trades" value={filter} onChange={e => setFilter(e.target.value as GetTradesStatus)}><option value="all">All trades</option><option value="open">Open</option><option value="closed">Closed</option></SelectInput></div>
      <QueryState loading={trades.isLoading} error={trades.error} retry={() => trades.refetch()}>{trades.data?.length ? <div className="table-scroll"><table><thead><tr><th>CONTRACT / TIME</th><th>DIRECTION</th><th>ENTRY / EXIT</th><th>SIZE</th><th>LEVERAGE</th><th>STATUS</th><th>REALIZED P&L</th></tr></thead><tbody>{trades.data.map(t => <tr key={t.id}><td><b>{t.symbol}</b><small>{date(t.createdAt)}</small></td><td><span className={`direction-tag ${t.direction === 'LONG' ? 'long' : 'short'}`}>{t.direction}</span></td><td className="mono">{money(t.entry, 4)}<small>{t.exit == null ? 'No exit price' : money(t.exit, 4)}</small></td><td className="mono">{money(t.quantity, 4)}</td><td>{t.leverage}×</td><td><StatusPill tone={t.status === 'closed' ? 'muted' : t.status === 'open' ? 'good' : 'bad'}>{t.status}</StatusPill></td><td className={`mono ${t.pnl >= 0 ? 'positive' : 'negative'}`}>{t.pnl >= 0 ? '+' : '−'}${money(Math.abs(t.pnl))}</td></tr>)}</tbody></table></div> : <Empty title="No trades in this view" detail="Trade history from the execution engine will appear here." icon={FileText} />}</QueryState>
    </Panel>
  </div>;
}

function AccountPage({ session }: { session: AuthState }) {
  const password = useChangePassword();
  const account = useGetBinanceAccount({ query: { queryKey: getGetBinanceAccountQueryKey(), retry: false } });
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState(false);
  function changePass(e: FormEvent) {
    e.preventDefault(); setMessage(''); setError('');
    password.mutate({ data: { currentPassword, newPassword } }, { onSuccess: () => { setMessage('Password updated. Use your new password next time you sign in.'); setCurrentPassword(''); setNewPassword(''); }, onError: e => setError(errText(e)) });
  }
  const snapshot: AccountSnapshot | undefined = account.data;
  return <div className="page-stack">
    <SectionTitle eyebrow="IDENTITY & EXCHANGE" title="Account" detail="Manage session security and your Binance account connection." />
    <div className="account-page-grid">
      <Panel><SectionTitle eyebrow="SESSION PROFILE" title="Your profile" /><div className="profile-block"><div className="profile-avatar">{session.email.slice(0, 1).toUpperCase()}</div><div><strong>{session.email}</strong><span>{session.role.toUpperCase()} · SESSION ACTIVE</span></div><StatusPill tone="good">AUTHENTICATED</StatusPill></div><div className="profile-details"><div><span>Access role</span><b>{session.role}</b></div><div><span>Session</span><b>Cookie-secured</b></div><div><span>Exchange environment</span><b>{snapshot?.environment?.toUpperCase() || 'Not connected'}</b></div></div></Panel>
      <Panel><SectionTitle eyebrow="SECURITY" title="Change password" detail="New passwords must contain at least 12 characters." /><form className="form-stack" onSubmit={changePass}><Field label="Current password"><TextInput required autoComplete="current-password" type={reveal ? 'text' : 'password'} value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} /></Field><Field label="New password"><TextInput required minLength={12} autoComplete="new-password" type={reveal ? 'text' : 'password'} value={newPassword} onChange={e => setNewPassword(e.target.value)} /></Field><button type="button" className="text-link reveal-link" onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff size={14} /> : <Eye size={14} />}{reveal ? 'Hide passwords' : 'Show passwords'}</button>{message && <div className="success-note"><Check size={15} />{message}</div>}{error && <div className="form-error">{error}</div>}<Button type="submit" variant="primary" disabled={password.isPending}>{password.isPending ? 'Updating…' : 'Update password'}</Button></form></Panel>
    </div>
    <Panel><SectionTitle eyebrow="BINANCE USDT-M FUTURES" title="Exchange connection" detail="Credential management and connection controls are available to administrators." action={<StatusPill tone={snapshot?.connected ? 'good' : 'bad'}>{snapshot?.connected ? 'CONNECTED' : 'DISCONNECTED'}</StatusPill>} />
      <QueryState loading={account.isLoading} error={account.error} retry={() => account.refetch()}>{snapshot?.connected ? <div className="connected-account"><div className="exchange-emblem">B</div><div><b>Binance Futures account connected</b><span>{snapshot.environment.toUpperCase()} environment · last refreshed {date(snapshot.updatedAt)}</span></div><div className="account-connected-stat"><span>WALLET</span><b>{snapshot.walletBalance == null ? '—' : `$${money(snapshot.walletBalance)} USDT`}</b></div><div className="account-connected-stat"><span>AVAILABLE MARGIN</span><b>{snapshot.availableMargin == null ? '—' : `$${money(snapshot.availableMargin)} USDT`}</b></div></div> : <Empty title="Exchange account not connected" detail="Ask an administrator to configure and validate the API connection. No exchange data is being displayed." icon={Link2} />}</QueryState>
      {snapshot?.connected && snapshot.balances.length > 0 && <div className="balance-assets">{snapshot.balances.map(b => <div key={b.asset}><b>{b.asset}</b><span>Wallet {money(b.walletBalance, 6)}</span><span>Available {money(b.availableBalance, 6)}</span></div>)}</div>}
    </Panel>
  </div>;
}

function AdminPage({ session }: { session: AuthState }) {
  if (session.role !== 'admin') return <div className="page-stack"><Panel><Empty title="Administrator access required" detail="This control room is restricted to administrator accounts." icon={ShieldAlert} /></Panel></div>;
  return <AdminControlRoom />;
}
function AdminControlRoom() {
  const client = useQueryClient();
  const settingsQ = useGetSettings({ query: { queryKey: getGetSettingsQueryKey() } });
  const logsQ = useGetLogs({ limit: 100 }, { query: { queryKey: getGetLogsQueryKey({ limit: 100 }) } });
  const usersQ = useGetUsers({ query: { queryKey: getGetUsersQueryKey() } });
  const acctQ = useGetBinanceAccount({ query: { queryKey: getGetBinanceAccountQueryKey(), retry: false } });
  const saveSettings = useUpdateSettings();
  const control = useControlBot();
  const emergency = useEmergencyStop();
  const validate = useValidateBinanceCredentials();
  const connect = useConnectBinance();
  const disconnect = useDisconnectBinance();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const leverage = useSetLeverage();
  const marginMode = useSetMarginMode();
  const [settings, setSettings] = useState<(BotSettings & { liveTradingConfirmed: boolean }) | null>(null);
  const [symbols, setSymbols] = useState('');
  const [status, setStatus] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [environment, setEnvironment] = useState<'testnet' | 'real'>('testnet');
  const [validation, setValidation] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [userRole, setUserRole] = useState<'operator' | 'viewer'>('operator');
  const [levSymbol, setLevSymbol] = useState('BTCUSDT');
  const [levValue, setLevValue] = useState('3');
  const [marginSymbol, setMarginSymbol] = useState('BTCUSDT');
  const [marginValue, setMarginValue] = useState<'ISOLATED' | 'CROSSED'>('ISOLATED');
  const [liveConfirmed, setLiveConfirmed] = useState(false);
  useEffect(() => {
    const s = settingsQ.data;
    if (s) {
      setSettings({ ...s, liveTradingConfirmed: false });
      setSymbols(s.symbols.join(', ')); setEnvironment(s.environment);
    }
  }, [settingsQ.data]);
  function invalidateControl() {
    client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); client.invalidateQueries({ queryKey: getGetSettingsQueryKey() }); client.invalidateQueries({ queryKey: getGetLogsQueryKey({ limit: 100 }) });
  }
  function save(e: FormEvent) {
    e.preventDefault(); if (!settings) return;
    const parsed = symbols.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
    if (!parsed.length || parsed.length > 30) { setStatus('Enter 1–30 comma-separated market symbols.'); return; }
    if (settings.liveTradingEnabled && !liveConfirmed) { setStatus('Confirm the real-money execution acknowledgement before enabling live trading.'); return; }
    setStatus('');
    saveSettings.mutate({ data: { ...settings, symbols: parsed, liveTradingConfirmed: liveConfirmed } }, { onSuccess: () => { setStatus('Risk and strategy settings saved.'); client.invalidateQueries({ queryKey: getGetSettingsQueryKey() }); }, onError: e => setStatus(errText(e)) });
  }
  function botAction(action: 'start' | 'pause' | 'resume' | 'stop' | 'enable_auto' | 'disable_auto') {
    control.mutate({ data: { action } }, { onSuccess: () => { setStatus(`Bot command acknowledged: ${action.replace('_', ' ')}.`); invalidateControl(); }, onError: e => setStatus(errText(e)) });
  }
  function emergencyStop() {
    if (!window.confirm('Emergency stop will halt new entries. Continue?')) return;
    emergency.mutate({ data: { confirmation: 'STOP NEW ENTRIES' } }, { onSuccess: () => { setStatus('Emergency stop sent. New entries halted.'); invalidateControl(); }, onError: e => setStatus(errText(e)) });
  }
  function credentialData() { return { apiKey, apiSecret, environment }; }
  function validateKeys() {
    setValidation('');
    validate.mutate({ data: credentialData() }, { onSuccess: result => setValidation(JSON.stringify(result)), onError: e => setValidation(errText(e)) });
  }
  function connectKeys() {
    connect.mutate({ data: credentialData() }, { onSuccess: () => { setValidation('Connection established.'); client.invalidateQueries({ queryKey: getGetBinanceAccountQueryKey() }); client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); }, onError: e => setValidation(errText(e)) });
  }
  function disconnectKeys() {
    if (!window.confirm('Disconnect the Binance API credentials?')) return;
    disconnect.mutate(undefined, { onSuccess: () => { setValidation('Exchange connection removed.'); client.invalidateQueries({ queryKey: getGetBinanceAccountQueryKey() }); client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); }, onError: e => setValidation(errText(e)) });
  }
  function addUser(e: FormEvent) {
    e.preventDefault();
    createUser.mutate({ data: { email: userEmail, password: userPassword, role: userRole } }, { onSuccess: () => { setStatus('User created.'); setUserEmail(''); setUserPassword(''); client.invalidateQueries({ queryKey: getGetUsersQueryKey() }); }, onError: e => setStatus(errText(e)) });
  }
  function updateAccountUser(user: AppUser, role: AppUser['role'], active: boolean) {
    updateUser.mutate({ id: user.id, data: { role, active } }, { onSuccess: () => client.invalidateQueries({ queryKey: getGetUsersQueryKey() }), onError: e => setStatus(errText(e)) });
  }
  if (settingsQ.isLoading) return <div className="page-stack"><div className="skeleton-wrap"><div className="skeleton-line wide" /><div className="skeleton-block" /></div></div>;
  if (settingsQ.error) return <div className="page-stack"><Panel><QueryState loading={false} error={settingsQ.error} retry={() => settingsQ.refetch()}>{null}</QueryState></Panel></div>;
  if (!settings) return <div className="page-stack"><Panel><Empty title="Settings were not returned" detail="The control room cannot load execution policy. Retry to reconnect." icon={Settings2} /><Button onClick={() => settingsQ.refetch()}><RefreshCw size={14} /> Retry settings</Button></Panel></div>;
  return <div className="page-stack admin-page">
    <SectionTitle eyebrow="RESTRICTED WORKSPACE · ADMINISTRATOR" title="Control room" detail="Operational controls, risk limits, user access, and exchange connectivity." action={<StatusPill tone="gold"><ShieldCheck size={12} /> ADMIN ACCESS</StatusPill>} />
    {status && <div className="inline-note">{status}</div>}
    <Panel className="admin-state-bar"><div className="admin-state-icon"><Zap size={18} /></div><div className="admin-state-content"><span>BOT CONTROL</span><strong>{settings.botStatus.toUpperCase()} <i className={`state-dot ${settings.botStatus}`} /></strong></div><div className="admin-state-content"><span>ENVIRONMENT</span><strong>{settings.environment.toUpperCase()}</strong></div><div className="admin-state-content"><span>AUTO TRADING</span><strong>{settings.autoTrading ? 'ENABLED' : 'DISABLED'}</strong></div><div className="admin-state-content"><span>EXCHANGE</span><strong>{acctQ.data?.connected ? 'CONNECTED' : 'DISCONNECTED'}</strong></div><div className="admin-state-actions"><Button onClick={() => botAction('start')} disabled={control.isPending}><Zap size={14} /> Start</Button><Button onClick={() => botAction('pause')} disabled={control.isPending}>Pause</Button><Button onClick={() => botAction('resume')} disabled={control.isPending}>Resume</Button><Button onClick={() => botAction('stop')} disabled={control.isPending}>Stop</Button><Button variant="danger" onClick={emergencyStop} disabled={emergency.isPending}><ShieldAlert size={14} /> Emergency stop</Button></div></Panel>
    <div className="admin-grid">
      <Panel><SectionTitle eyebrow="RISK + STRATEGY" title="Execution policy" detail="Settings are saved to the backend and applied by the execution service." />
        <form className="form-stack" onSubmit={save}>
          <div className="form-two"><Field label="Environment"><SelectInput value={settings.environment} onChange={e => { const v = e.target.value as 'testnet' | 'real'; setEnvironment(v); setSettings({ ...settings, environment: v }); }}><option value="testnet">Testnet</option><option value="real">Real exchange</option></SelectInput></Field><Field label="Margin mode"><SelectInput value={settings.marginMode} onChange={e => setSettings({ ...settings, marginMode: e.target.value as 'ISOLATED' | 'CROSSED' })}><option value="ISOLATED">Isolated</option><option value="CROSSED">Crossed</option></SelectInput></Field></div>
          <div className="form-three"><Field label="Risk / trade (%)"><TextInput type="number" min="0.1" max="2" step="0.1" value={settings.riskPerTradePct} onChange={e => setSettings({ ...settings, riskPerTradePct: Number(e.target.value) })} /></Field><Field label="Daily loss limit (%)"><TextInput type="number" min="0.5" max="20" step="0.1" value={settings.dailyLossLimitPct} onChange={e => setSettings({ ...settings, dailyLossLimitPct: Number(e.target.value) })} /></Field><Field label="Maximum positions"><TextInput type="number" min="1" max="10" value={settings.maxPositions} onChange={e => setSettings({ ...settings, maxPositions: Number(e.target.value) })} /></Field></div>
          <div className="form-three"><Field label="Leverage"><TextInput type="number" min="1" max="20" value={settings.leverage} onChange={e => setSettings({ ...settings, leverage: Number(e.target.value) })} /></Field><Field label="Min confidence (%)"><TextInput type="number" min="40" max="100" value={settings.minConfidence} onChange={e => setSettings({ ...settings, minConfidence: Number(e.target.value) })} /></Field><Field label="Min risk / reward"><TextInput type="number" min="1" max="10" step="0.1" value={settings.minRiskReward} onChange={e => setSettings({ ...settings, minRiskReward: Number(e.target.value) })} /></Field></div>
          <Field label="Market universe" hint="Comma separated symbols, uppercase. Up to 30 markets."><TextInput value={symbols} onChange={e => setSymbols(e.target.value)} placeholder="BTCUSDT, ETHUSDT" /></Field>
          <div className="toggle-grid"><Toggle checked={settings.structureFilter} label="Market structure" onChange={v => setSettings({ ...settings, structureFilter: v })} /><Toggle checked={settings.fvgFilter} label="Fair value gap" onChange={v => setSettings({ ...settings, fvgFilter: v })} /><Toggle checked={settings.orderBlockFilter} label="Order block" onChange={v => setSettings({ ...settings, orderBlockFilter: v })} /><Toggle checked={settings.liquiditySweepFilter} label="Liquidity sweep" onChange={v => setSettings({ ...settings, liquiditySweepFilter: v })} /><Toggle checked={settings.autoTrading} label="Automatic execution" onChange={v => setSettings({ ...settings, autoTrading: v })} /><Toggle checked={settings.liveTradingEnabled} label="Enable live trading" onChange={v => setSettings({ ...settings, liveTradingEnabled: v })} /></div>
          {settings.liveTradingEnabled && <div className="risk-warning"><ShieldAlert size={16} /><div><span>Live trading is enabled. Verify the real exchange environment, credentials, and risk limits before saving.</span><label className="live-confirm"><input type="checkbox" checked={liveConfirmed} onChange={e => setLiveConfirmed(e.target.checked)} /> I acknowledge this setting can place real-money orders.</label></div></div>}
          <Button type="submit" variant="primary" disabled={saveSettings.isPending}><Check size={15} />{saveSettings.isPending ? 'Saving policy…' : 'Save execution policy'}</Button>
        </form>
      </Panel>
      <div className="admin-stack">
        <Panel><SectionTitle eyebrow="EXCHANGE CONNECTION" title="Binance API" detail={acctQ.data?.connected ? `Connected · ${acctQ.data.environment.toUpperCase()}` : 'No credentials currently connected.'} action={<StatusPill tone={acctQ.data?.connected ? 'good' : 'bad'}>{acctQ.data?.connected ? 'CONNECTED' : 'OFFLINE'}</StatusPill>} />
          <form className="form-stack" onSubmit={e => { e.preventDefault(); connectKeys(); }}><Field label="API key"><TextInput value={apiKey} onChange={e => setApiKey(e.target.value)} required minLength={20} autoComplete="off" placeholder="Paste API key" /></Field><Field label="API secret"><TextInput type="password" value={apiSecret} onChange={e => setApiSecret(e.target.value)} required minLength={20} autoComplete="new-password" placeholder="Paste API secret" /></Field><Field label="Network"><SelectInput value={environment} onChange={e => { const v = e.target.value as 'testnet' | 'real'; setEnvironment(v); if (settings) setSettings({ ...settings, environment: v }); }}><option value="testnet">Binance testnet</option><option value="real">Binance real exchange</option></SelectInput></Field>
            <div className="button-row"><Button onClick={validateKeys} disabled={validate.isPending || apiKey.length < 20 || apiSecret.length < 20}>{validate.isPending ? 'Validating…' : 'Validate credentials'}</Button><Button variant="primary" type="submit" disabled={connect.isPending || apiKey.length < 20 || apiSecret.length < 20}>{connect.isPending ? 'Connecting…' : 'Connect'}</Button></div>
            {acctQ.data?.connected && <Button variant="danger" onClick={disconnectKeys} disabled={disconnect.isPending}>{disconnect.isPending ? 'Disconnecting…' : 'Disconnect exchange'}</Button>}
            {validation && <div className={validate.isError || connect.isError ? 'form-error' : 'inline-note'}>{validation}</div>}
          </form>
        </Panel>
        <Panel><SectionTitle eyebrow="CONTRACT OVERRIDES" title="Leverage & margin" detail="Apply an exchange setting to one symbol." />
          <Field label="Symbol"><TextInput value={levSymbol} onChange={e => { setLevSymbol(e.target.value.toUpperCase()); setMarginSymbol(e.target.value.toUpperCase()); }} /></Field><div className="form-two"><Field label="Leverage"><TextInput type="number" min="1" max="20" value={levValue} onChange={e => setLevValue(e.target.value)} /></Field><Field label="Margin mode"><SelectInput value={marginValue} onChange={e => setMarginValue(e.target.value as 'ISOLATED' | 'CROSSED')}><option value="ISOLATED">Isolated</option><option value="CROSSED">Crossed</option></SelectInput></Field></div>
          <div className="button-row"><Button onClick={() => leverage.mutate({ data: { symbol: levSymbol, leverage: Number(levValue) } }, { onSuccess: () => setStatus(`Leverage updated for ${levSymbol}.`), onError: e => setStatus(errText(e)) })} disabled={leverage.isPending}>Set leverage</Button><Button onClick={() => marginMode.mutate({ data: { symbol: marginSymbol, marginMode: marginValue } }, { onSuccess: () => setStatus(`Margin mode updated for ${marginSymbol}.`), onError: e => setStatus(errText(e)) })} disabled={marginMode.isPending}>Set margin</Button></div>
        </Panel>
        <Panel><SectionTitle eyebrow="BOT COMMANDS" title="Automation state" /><div className="automation-actions"><Button onClick={() => botAction(settings.autoTrading ? 'disable_auto' : 'enable_auto')}>{settings.autoTrading ? 'Disable auto trading' : 'Enable auto trading'}</Button><Button variant="danger" onClick={emergencyStop}><ShieldAlert size={14} /> Halt new entries</Button></div></Panel>
      </div>
    </div>
    <Panel><SectionTitle eyebrow="ACCESS CONTROL" title="Users" detail="Create operator or viewer accounts and manage access state." />
      <form onSubmit={addUser} className="user-create-form"><Field label="Email"><TextInput type="email" required value={userEmail} onChange={e => setUserEmail(e.target.value)} placeholder="operator@company.com" /></Field><Field label="Temporary password"><TextInput type="password" required minLength={12} value={userPassword} onChange={e => setUserPassword(e.target.value)} /></Field><Field label="Role"><SelectInput value={userRole} onChange={e => setUserRole(e.target.value as 'operator' | 'viewer')}><option value="operator">Operator</option><option value="viewer">Viewer</option></SelectInput></Field><Button type="submit" variant="primary" disabled={createUser.isPending}><Users size={14} />{createUser.isPending ? 'Creating…' : 'Create user'}</Button></form>
      <QueryState loading={usersQ.isLoading} error={usersQ.error} retry={() => usersQ.refetch()}>{usersQ.data?.length ? <div className="table-scroll"><table><thead><tr><th>USER</th><th>ROLE</th><th>STATUS</th><th>CREATED</th><th>ACCESS CONTROL</th></tr></thead><tbody>{usersQ.data.map(user => <UserRow key={user.id} user={user} onChange={updateAccountUser} pending={updateUser.isPending} />)}</tbody></table></div> : <Empty title="No user accounts returned" detail="Create an operator or viewer account to grant workspace access." icon={Users} />}</QueryState>
    </Panel>
    <Panel><SectionTitle eyebrow="AUDIT TRAIL" title="System logs" detail="Recent operational, trade, warning, and error events." action={<Button onClick={() => logsQ.refetch()}><RefreshCw size={14} /> Refresh</Button>} />
      <QueryState loading={logsQ.isLoading} error={logsQ.error} retry={() => logsQ.refetch()}>{logsQ.data?.length ? <div className="log-list">{logsQ.data.map((log: AppLog) => <div key={log.id} className="log-row"><span className={`log-level ${log.level}`}>{log.level}</span><span className="log-message">{log.message}</span><time>{date(log.createdAt)}</time></div>)}</div> : <Empty title="No logs returned" detail="Audit events will appear here as operations occur." icon={BookOpen} />}</QueryState>
    </Panel>
  </div>;
}
function UserRow({ user, onChange, pending }: { user: AppUser; onChange: (user: AppUser, role: AppUser['role'], active: boolean) => void; pending: boolean }) {
  return <tr><td><b>{user.email}</b></td><td><SelectInput aria-label={`Role for ${user.email}`} value={user.role} onChange={e => onChange(user, e.target.value as AppUser['role'], user.active)}><option value="admin">Admin</option><option value="operator">Operator</option><option value="viewer">Viewer</option></SelectInput></td><td><StatusPill tone={user.active ? 'good' : 'bad'}>{user.active ? 'ACTIVE' : 'DISABLED'}</StatusPill></td><td>{date(user.createdAt)}</td><td><Button className="small-button" disabled={pending} onClick={() => onChange(user, user.role, !user.active)}>{user.active ? 'Disable access' : 'Restore access'}</Button></td></tr>;
}

function Authenticated({ children }: { children: (session: AuthState) => ReactNode }) {
  const session = useGetSession({ query: { queryKey: getGetSessionQueryKey(), retry: false } });
  const [, setLocation] = useLocation();
  useEffect(() => { if (session.isError || (session.data && !session.data.authenticated)) setLocation('/'); }, [session.isError, session.data, setLocation]);
  if (session.isLoading) return <div className="auth-loading"><div className="brand-mark"><span /></div><div className="skeleton-line wide" /><div className="skeleton-block" /></div>;
  if (session.isError || !session.data?.authenticated) return null;
  return <AppShell session={session.data}>{children(session.data)}</AppShell>;
}
function Router() {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}><Switch>
    <Route path="/" component={LoginPage} />
    <Route path="/dashboard">{() => <Authenticated>{() => <DashboardPage />}</Authenticated>}</Route>
    <Route path="/markets">{() => <Authenticated>{() => <MarketsPage />}</Authenticated>}</Route>
    <Route path="/signals">{() => <Authenticated>{() => <SignalsPage />}</Authenticated>}</Route>
    <Route path="/trades">{() => <Authenticated>{() => <TradesPage />}</Authenticated>}</Route>
    <Route path="/account">{() => <Authenticated>{session => <AccountPage session={session} />}</Authenticated>}</Route>
    <Route path="/admin">{() => <Authenticated>{session => <AdminPage session={session} />}</Authenticated>}</Route>
    <Route component={NotFound} />
  </Switch></ErrorBoundary>;
}
function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><Router /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
