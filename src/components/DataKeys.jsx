import { useState } from 'react';
import { toast } from 'sonner';
import { cache, testKey } from '@/market/live';
import { market } from '@/market';
import { getKey, hasAnyKey, setKey, setMode } from '@/settings';
import { Button, Dialog, Field, Panel, Section } from '@/ui';

const SOURCES = [
  { id: 'finnhub', name: 'Finnhub', gives: 'מחיר עדכני, דוחות, יחסים, המלצות אנליסטים וחדשות.', limit: '60 בקשות בדקה', url: 'https://finnhub.io/register' },
  { id: 'massive', name: 'Massive', gives: 'מחירי סגירה של שנתיים, גרף, סיכון והשוואה למדד.', limit: '5 בקשות בדקה, לכן הטעינה הראשונה איטית', url: 'https://massive.com/dashboard/signup' },
];

/** The page starts over in the other mode, so nothing from the first one stays in memory. */
function switchTo(mode) {
  setMode(mode);
  window.location.hash = '#/';
  window.location.reload();
}

export default function DataKeys() {
  const [, refresh] = useState(0);
  const live = !market.isDemo;
  const ready = hasAnyKey();
  const changed = () => refresh((n) => n + 1);
  return (
    <Section title="נתונים אמיתיים" note="עם מפתח חינמי משלכם רואים מחירים אמיתיים של מניות אמריקאיות. מפתח אחד מספיק כדי להתחיל, ושניהם נותנים ניתוח מלא.">
      <Panel className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <p>
          <b className="font-semibold">{live ? 'עכשיו: נתונים אמיתיים' : 'עכשיו: נתוני דוגמה'}</b>
          <span className="block text-sm text-ink2">{live ? 'תיק הדוגמה שמור בנפרד ולא השתנה.' : ready ? 'התיק האמיתי נפרד מתיק הדוגמה.' : 'כדי לעבור לנתונים אמיתיים צריך לשמור מפתח.'}</span>
        </p>
        {live
          ? <Button onClick={() => switchTo('demo')}>מעבר לנתוני דוגמה</Button>
          : <Button kind="primary" disabled={!ready} onClick={() => switchTo('live')}>מעבר לנתונים אמיתיים</Button>}
      </Panel>
      <div className="grid gap-4 sm:grid-cols-2">{SOURCES.map((s) => <Source key={s.id} source={s} live={live} onChange={changed} />)}</div>
      <ul className="mt-4 list-disc space-y-1 ps-5 text-sm text-ink2">
        <li>המפתח נשמר בדפדפן הזה ונשלח רק לספק שלו. במחשב משותף עדיף לא לשמור אותו.</li>
        <li>האחסון בדפדפן משותף לכל האתרים שבאותה כתובת, למשל כל עמודי github.io של אותו משתמש. גם הם יכולים לקרוא את המפתח.</li>
        <li>התוכניות החינמיות מיועדות לשימוש אישי. אל תפרסמו את הנתונים ואל תשתפו את המפתח.</li>
      </ul>
    </Section>
  );
}

function Source({ source: s, live, onChange }) {
  const [saved, setSaved] = useState(() => Boolean(getKey(s.id)));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(false);

  /** A key whose quota ran out is still a good key, so it counts as working. */
  const check = async (key) => {
    setBusy(true);
    setError(null);
    try {
      await testKey(s.id, key);
      return 'המפתח תקין';
    } catch (e) {
      if (e.kind === 'quota') return 'המפתח תקין, אבל המכסה שלו נגמרה כרגע';
      setError(e.kind === 'badKey' ? 'המפתח לא התקבל. בדקו שהועתק במלואו.' : `${e.message}. נסו שוב.`);
      return null;
    } finally { setBusy(false); }
  };
  const save = async (e) => {
    e.preventDefault();
    if (!text.trim()) { setError('הדביקו מפתח'); return; }
    const ok = await check(text.trim());
    if (!ok) return;
    try { setKey(s.id, text); } catch { setError('הדפדפן חוסם שמירה, ולכן אי אפשר לשמור מפתח.'); return; }
    setText('');
    if (live) { window.location.reload(); return; } // open screens still lack this provider's data
    setSaved(true);
    toast.success(ok);
    onChange();
  };
  const remove = async () => {
    setKey(s.id, null);
    await cache.clear();
    if (live) switchTo(hasAnyKey() ? 'live' : 'demo');
    else { setSaved(false); setConfirm(false); toast('המפתח נמחק מהדפדפן'); onChange(); }
  };

  return (
    <Panel>
      <h3 dir="ltr" className="text-end">{s.name}</h3>
      <p>{s.gives}</p>
      <p className="mb-4 text-sm text-ink2">{s.limit}.</p>
      {saved ? (
        <>
          <p className="text-up">יש מפתח שמור</p>
          {error && <p role="alert" className="mt-1 text-sm text-down">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-3">
            <Button busy={busy} aria-label={`בדיקת המפתח של ${s.name}`} onClick={async () => { const ok = await check(getKey(s.id)); if (ok) toast.success(ok); }}>בדיקה</Button>
            <Button kind="danger" aria-label={`מחיקת המפתח של ${s.name}`} onClick={() => setConfirm(true)}>מחיקה</Button>
          </div>
        </>
      ) : (
        <form onSubmit={save} noValidate>
          <Field label={`מפתח ${s.name}`} error={error} hint={<a className="underline underline-offset-4" href={s.url} target="_blank" rel="noreferrer">הרשמה וקבלת מפתח חינם</a>}>
            {(props) => <input {...props} type="password" dir="ltr" autoComplete="off" className="field" value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <Button type="submit" kind="primary" busy={busy}>בדיקה ושמירה</Button>
        </form>
      )}
      {confirm && (
        <Dialog title={`למחוק את המפתח של ${s.name}?`} onClose={() => setConfirm(false)}>
          <p className="mb-5 text-ink2">גם הנתונים שהורדו לדפדפן יימחקו. התיק, היומן והמעקב נשארים.{live && ' בלי אף מפתח האפליקציה חוזרת לנתוני הדוגמה, והתיק האמיתי יחכה לכם.'}</p>
          <div className="flex gap-3"><Button kind="danger" onClick={remove}>מחיקה</Button><Button onClick={() => setConfirm(false)}>ביטול</Button></div>
        </Dialog>
      )}
    </Panel>
  );
}
