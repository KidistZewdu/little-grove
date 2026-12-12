import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, CalendarCheck2, CalendarDays, CircleAlert, CircleCheck, GraduationCap, House, LayoutGrid, LoaderCircle, LockKeyhole, LogOut, Megaphone, Menu, Sprout, Users, UsersRound, X } from 'lucide-react';
import { Art, Dashboard } from './dashboard';
import { AnnouncementsPage, AttendancePage, ChildrenPage, ClassesPage, FamiliesPage, StudentsPage, type Mutate } from './management';
import { ApiError, browserDemo, formatDate, initials, request, roleLabels, type Role, type User, type Workspace } from './model';
import './styles.css';

const routes = [
  { id: 'dashboard', label: 'Overview', icon: House },
  { id: 'students', label: 'Students', icon: Users },
  { id: 'classes', label: 'Classes', icon: LayoutGrid },
  { id: 'families', label: 'Families', icon: UsersRound },
  { id: 'children', label: 'My children', icon: GraduationCap },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck2 },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
] as const;

const roles: Role[] = ['admin', 'teacher', 'parent'];

function Brand() {
  return <div className="brand"><span className="brand-mark"><Sprout size={24} aria-hidden="true" /></span><div><div className="brand-name">Little Grove</div><div className="brand-tagline">Kindergarten</div></div></div>;
}

function Loading({ label }: { label: string }) {
  return <div className="state" role="status"><LoaderCircle size={26} className="spinner" aria-hidden="true" /><p>{label}</p></div>;
}

function ErrorMessage({ text, retry }: { text: string; retry?: () => void }) {
  return <div className="error" role="alert"><CircleAlert size={19} aria-hidden="true" /><span>{text}</span>{retry && <button className="button quiet" type="button" onClick={retry}>Retry</button>}</div>;
}

function Login({ signedIn, message }: { signedIn: (user: User) => void; message: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(message);
  const [busy, setBusy] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await request<{ user: User }>('login', 'POST', { email: email.trim(), password });
      signedIn(result.user);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="login-shell">
    <main className="login-card">
      <Brand />
      <div className="login-content">
        <div className="login-intro"><h1>Welcome to Little Grove</h1><p>Sign in to your kindergarten workspace.</p></div>
        {error && <ErrorMessage text={error} />}
        <form className="login-form" onSubmit={signIn}>
          <label className="field"><span>Email address</span><input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" disabled={busy} /></label>
          <label className="field"><span>Password</span><input ref={passwordInput} type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} /></label>
          <button className="button primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={18} aria-hidden="true" /></button>
        </form>
        <div className="demo-accounts">
          <h2>Demo accounts</h2>
          <p>Choose a role to fill in its email. Run <code>npm.cmd run demo</code> to find its local password.</p>
          <div className="role-options">{roles.map(role => <button key={role} type="button" className="button secondary" disabled={busy} onClick={() => {
            setEmail(role + '@littlegrove.test');
            setPassword('');
            passwordInput.current?.focus();
          }}>{roleLabels[role]}</button>)}</div>
        </div>
      </div>
      <span className="login-footer"><LockKeyhole size={15} aria-hidden="true" /> Local demo workspace</span>
    </main>
    <div className="login-visual" aria-hidden="true"><Art /></div>
  </div>;
}

function DemoLogin({ signedIn }: { signedIn: (user: User) => void }) {
  const [opening, setOpening] = useState<Role | null>(null);
  const [error, setError] = useState('');

  async function open(role: Role) {
    setOpening(role);
    setError('');
    try {
      signedIn((await request<{ user: User }>('demo-role', 'POST', { role })).user);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setOpening(null);
    }
  }

  return <div className="login-shell">
    <main className="login-card">
      <Brand />
      <div className="login-content">
        <div className="login-intro">
          <h1>Try Little Grove</h1>
          <p>Choose a role to explore a kindergarten with fictional students, classes, and families.</p>
        </div>
        {error && <ErrorMessage text={error} />}
        <div className="demo-accounts">
          <h2>Choose a demo role</h2>
          <div className="role-options demo-role-options">{roles.map(role => <button key={role} type="button" className="button primary" disabled={opening !== null} onClick={() => void open(role)}>
            {opening === role ? 'Opening…' : roleLabels[role]}
          </button>)}</div>
          <p>Practice changes stay in this browser tab. Use fictional information.</p>
        </div>
      </div>
    </main>
    <div className="login-visual" aria-hidden="true"><Art /></div>
  </div>;
}

function Shell({ user, today, signOut, leaving, signOutDisabled, children }: { user: User; today?: string; signOut: () => void; leaving: boolean; signOutDisabled: boolean; children: (page: typeof routes[number]['id']) => ReactNode }) {
  const [hash, setHash] = useState(window.location.hash.slice(1));
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const parent = user.role === 'parent';
  const allowed = routes.filter(route => {
    if (route.id === 'families') return user.role === 'admin';
    return parent ? route.id !== 'students' && route.id !== 'classes' : route.id !== 'children';
  });
  const current = allowed.find(route => route.id === hash.split('/')[0]) ?? allowed[0];
  useEffect(() => {
    const navigate = () => {
      setHash(window.location.hash.slice(1));
      setMenuOpen(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => {
    if (menuOpen) firstLink.current?.focus();
  }, [menuOpen]);
  useEffect(() => {
    if (hash === 'attendance/history' && today) document.getElementById('history')?.scrollIntoView();
  }, [hash, today]);

  const signOutLabel = leaving ? 'Signing out…' : browserDemo ? 'Switch role' : 'Sign out';

  function closeMenu() {
    setMenuOpen(false);
    menu.current?.focus();
  }

  return <div className="app-shell" onKeyDown={event => { if (menuOpen && event.key === 'Escape') closeMenu(); }}>
    <header className="school-header">
      <div className="school-header-inner">
        <a href="#dashboard" aria-label="Little Grove overview"><Brand /></a>
        <div className="header-tools">
          {today && <div className="date-chip"><CalendarDays size={16} aria-hidden="true" /><time dateTime={today}>{formatDate(today, { weekday: 'short', day: 'numeric', month: 'short' })}</time></div>}
          <div className="profile"><span className="avatar" aria-hidden="true">{initials(user.name)}</span><div><strong>{user.name}</strong><span>{roleLabels[user.role]}</span></div></div>
          <button className="button signout" type="button" onClick={signOut} disabled={signOutDisabled} aria-label={signOutLabel}><LogOut size={17} aria-hidden="true" /><span>{signOutLabel}</span></button>
          <button ref={menu} className="button menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-controls="navigation" aria-expanded={menuOpen} onClick={() => menuOpen ? closeMenu() : setMenuOpen(true)}>{menuOpen ? <X size={21} aria-hidden="true" /> : <Menu size={21} aria-hidden="true" />}</button>
        </div>
      </div>
      <div className={'school-nav-bar' + (menuOpen ? ' open' : '')}>
        <nav id="navigation" className="school-nav" aria-label="Main navigation">
          {allowed.map(({ id, label, icon: Icon }, index) => <a ref={index === 0 ? firstLink : undefined} key={id} href={'#' + id} className="nav-item" aria-current={id === current.id ? 'page' : undefined} onClick={() => { if (menuOpen) closeMenu(); }}><Icon size={18} aria-hidden="true" /><span>{label}</span></a>)}
        </nav>
      </div>
    </header>
    <main className="page" id="main-content">
      {browserDemo && <p className="demo-notice">Fictional demo · Practice changes stay in this tab.</p>}
      {children(current.id)}
    </main>
  </div>;
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [loginMessage, setLoginMessage] = useState('');
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);

  function clearSession(message = '') {
    setLoginMessage(message);
    setUser(null);
    setData(null);
    setError('');
    setNotice('');
    setRefreshFailed(false);
  }

  async function loadSession() {
    setSessionLoading(true);
    setSessionError('');
    try {
      setUser((await request<{ user: User | null }>('session')).user);
    } catch (failure) {
      setSessionError((failure as Error).message);
    } finally {
      setSessionLoading(false);
    }
  }

  async function loadData(afterSave = false) {
    setRefreshing(true);
    setError('');
    setRefreshFailed(false);
    try {
      setData(await request<Workspace>('workspace'));
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        clearSession('Your session ended. Please sign in again.');
      } else {
        setError(afterSave ? 'Your change was saved, but the workspace could not refresh.' : (failure as Error).message);
        setRefreshFailed(true);
      }
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => { void loadSession(); }, []);
  useEffect(() => { if (user) void loadData(); }, [user]);
  useEffect(() => {
    const clearNotice = () => setNotice('');
    window.addEventListener('hashchange', clearNotice);
    return () => window.removeEventListener('hashchange', clearNotice);
  }, []);

  const mutate: Mutate = async (path, method, body, message) => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await request(path, method, body);
      setNotice(message);
      await loadData(true);
      return true;
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) clearSession('Your session ended. Please sign in again.');
      else setError((failure as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  async function signOut() {
    if (busy || refreshing || leaving) return;
    setLeaving(true);
    try {
      await request('logout', 'POST');
      clearSession();
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) clearSession();
      else setError((failure as Error).message);
    } finally {
      setLeaving(false);
    }
  }

  if (sessionLoading) return <main className="login-shell"><Loading label="Opening Little Grove…" /></main>;
  if (sessionError) return <main className="login-shell"><ErrorMessage text={sessionError} retry={loadSession} /></main>;
  if (!user) return browserDemo ? <DemoLogin signedIn={setUser} /> : <Login signedIn={setUser} message={loginMessage} />;

  return <Shell user={user} today={data?.today} leaving={leaving} signOutDisabled={leaving || busy || refreshing} signOut={signOut}>{page => {
    const view = data && (
      page === 'students' ? <StudentsPage data={data} user={user} mutate={mutate} busy={busy || refreshing || refreshFailed} /> :
      page === 'classes' ? <ClassesPage data={data} user={user} mutate={mutate} busy={busy || refreshing || refreshFailed} /> :
      page === 'families' ? <FamiliesPage data={data} mutate={mutate} busy={busy || refreshing || refreshFailed} /> :
      page === 'children' ? <ChildrenPage data={data} /> :
      page === 'attendance' ? <AttendancePage data={data} user={user} mutate={mutate} busy={busy || refreshing || refreshFailed} /> :
      page === 'announcements' ? <AnnouncementsPage data={data} user={user} mutate={mutate} busy={busy || refreshing || refreshFailed} /> :
      <Dashboard data={data} user={user} />
    );
    return <>
      {error && <ErrorMessage text={error} retry={refreshFailed ? () => void loadData() : undefined} />}
      {notice && <div className="success" role="status"><CircleCheck size={19} aria-hidden="true" />{notice}</div>}
      {!data && !error && <Loading label="Loading your workspace…" />}
      {view}
    </>;
  }}</Shell>;
}

createRoot(document.getElementById('root')!).render(<App />);
