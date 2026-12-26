import { Component, Suspense, lazy, useEffect, useState } from 'react';
import { HashRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { Toaster, toast } from 'sonner';
import { BookOpen, Compass, Eye, LineChart, Settings, Wallet } from 'lucide-react';
import { USER_ID, db } from '@/data';
import { market } from '@/market';
import { checkAlerts } from '@/services/alerts';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Button, Dialog, Empty, Loading, Problem } from '@/ui';
import AlertsBell from '@/components/AlertsBell';
import LiveStatus from '@/components/LiveStatus';

const Portfolio = lazy(() => import('@/pages/Portfolio'));
const Analysis = lazy(() => import('@/pages/Analysis'));
const Opportunities = lazy(() => import('@/pages/Opportunities'));
const Watchlist = lazy(() => import('@/pages/Watchlist'));
const Journal = lazy(() => import('@/pages/Journal'));
const Report = lazy(() => import('@/pages/Report'));
const SettingsPage = lazy(() => import('@/pages/Settings'));

const NAV = [
  ['/', 'התיק', Wallet],
  ['/analysis', 'ניתוח מניה', LineChart],
  ['/opportunities', 'סריקה', Compass],
  ['/watchlist', 'מעקב', Eye],
  ['/journal', 'יומן', BookOpen],
];

class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    return this.state.error ? <Problem error={this.state.error} onRetry={() => this.setState({ error: null })} /> : this.props.children;
  }
}

function Shell({ children }) {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <>
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main').focus(); }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-raised focus:p-3">דילוג לתוכן</a>
      <header className="no-print sticky top-0 z-20 border-b border-line bg-felt">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4">
          <Link to="/" className="flex items-center gap-2 font-display text-xl font-semibold">
            <img src="./favicon.svg" alt="" width="26" height="26" /><span dir="ltr">GoldenPortfolio</span>
          </Link>
          <nav aria-label="ראשי" className="hidden h-full md:flex">
            {NAV.map(([to, text]) => (
              <NavLink key={to} to={to} end={to === '/'}
                className={({ isActive }) => clsx('flex items-center border-b-2 px-3', isActive ? 'border-brass text-ink' : 'border-transparent text-ink2 hover:text-ink')}>{text}</NavLink>
            ))}
          </nav>
          <div className="ms-auto flex items-center">
            <AlertsBell />
            <NavLink to="/settings" aria-label="הגדרות" title="הגדרות" className="inline-flex h-11 w-11 items-center justify-center rounded-md text-ink2 hover:bg-raised hover:text-ink"><Settings size={20} /></NavLink>
          </div>
        </div>
      </header>
      {market.isDemo ? (
        <p className="no-print bg-panel px-4 py-2 text-center text-sm text-ink2">
          <b className="font-semibold text-brass">נתוני דוגמה.</b> החברות והמחירים כאן מומצאים. אפשר לקנות, למכור ולשנות הכול. <Link className="underline underline-offset-4" to="/settings">לנתונים אמיתיים</Link>
        </p>
      ) : <LiveStatus />}
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-28 pt-6 outline-none md:pb-16">{children}</main>
      <nav aria-label="ראשי" className="no-print fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map(([to, text, Icon]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => clsx('flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs', isActive ? 'text-brass' : 'text-ink2')}>
            <Icon size={20} aria-hidden />{text}
          </NavLink>
        ))}
      </nav>
    </>
  );
}

function FirstVisit() {
  const version = useDbVersion();
  const { data: user } = useAsync(() => db.auth.me(), [version]);
  const [closed, setClosed] = useState(false);
  if (!user || user.tos_accepted || closed) return null;
  const accept = async () => { setClosed(true); await db.auth.updateMe({ tos_accepted: true, tos_date: new Date().toISOString() }); };
  return (
    <Dialog title="לפני שמתחילים" onClose={() => setClosed(true)}>
      <p>האפליקציה עוזרת לעקוב אחרי תיק וללמוד לקרוא נתונים של מניות.</p>
      <ul className="my-4 list-disc space-y-1.5 ps-5 text-ink2">
        <li>הציונים והתחזיות מחושבים לפי כללים קבועים, והם טועים הרבה פעמים. ביומן רואים כמה.</li>
        <li>שום דבר כאן אינו ייעוץ השקעות או המלצה לקנות או למכור.</li>
        <li>{market.isDemo ? 'החברות והמחירים מומצאים. ' : ''}מה שתשנו נשמר רק בדפדפן הזה.</li>
      </ul>
      <Button kind="primary" className="w-full" onClick={accept}>הבנתי, אפשר להתחיל</Button>
    </Dialog>
  );
}

export default function App() {
  useEffect(() => {
    const check = () => checkAlerts(USER_ID).then((hit) => hit.forEach((a) => toast(`${a.ticker_symbol} הגיעה למחיר שביקשתם`))).catch(() => {});
    check();
    const timer = market.isDemo ? null : setInterval(check, market.freshFor);
    const off = db.onStatus(() => toast.warning('הדפדפן לא מאפשר לשמור. השינויים יימחקו כשהלשונית תיסגר.'));
    return () => { clearInterval(timer); off(); };
  }, []);
  return (
    <HashRouter>
      <Shell>
        <Boundary>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/" element={<Portfolio />} />
              <Route path="/analysis" element={<Analysis />} />
              <Route path="/analysis/:ticker" element={<Analysis />} />
              <Route path="/opportunities" element={<Opportunities />} />
              <Route path="/watchlist" element={<Watchlist />} />
              <Route path="/journal" element={<Journal />} />
              <Route path="/report/:month" element={<Report />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Empty title="אין כאן עמוד" action={<Link className="text-brass underline" to="/">חזרה לתיק</Link>}>ייתכן שהקישור ישן או חסר.</Empty>} />
            </Routes>
          </Suspense>
        </Boundary>
      </Shell>
      <FirstVisit />
      <Toaster position="top-center" dir="rtl" theme="dark" toastOptions={{ style: { background: '#213A33', border: '1px solid #335046', color: '#F0EFE6', fontFamily: 'inherit' } }} />
    </HashRouter>
  );
}
