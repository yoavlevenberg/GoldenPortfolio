import { useState } from 'react';
import { toast } from 'sonner';
import { db } from '@/data';
import { market } from '@/market';
import { findModel, getGeminiKey, setGeminiKey } from '@/ai/gemini';
import DataKeys from '@/components/DataKeys';
import { Button, Dialog, Field, Section } from '@/ui';
import { date, pct } from '@/utils/format';

export default function Settings() {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    setBusy(true);
    try { await db.reset(); toast.success(market.isDemo ? 'תיק הדוגמה הוחזר להתחלה' : 'התיק נמחק'); setConfirm(false); }
    catch { toast.error('הפעולה נכשלה. נסו שוב.'); }
    setBusy(false);
  };
  return (
    <div className="max-w-2xl">
      <h1>הגדרות</h1>
      <DataKeys />
      <Gemini />
      <Section title="מאיפה הנתונים">
        <p>{market.isDemo ? 'החברות, המחירים והחדשות מומצאים. הם נבנו כך שהמספרים מסתדרים זה עם זה, ולכן אפשר לבדוק את כל החישובים.' : 'המחירים, הדוחות והחדשות מגיעים מ-Finnhub ומ-Massive, ישירות לדפדפן שלכם. מחירי העבר מותאמים לפיצולי מניות ולא כוללים דיבידנדים. יעדי מחיר ותחזיות של אנליסטים לא כלולים בתוכניות החינמיות.'}</p>
        <p className="mt-2 text-ink2">{market.isDemo ? 'הנתון האמיתי היחיד הוא הריבית' : 'הריבית מוקלדת ידנית ומתעדכנת עם האפליקציה'}: {pct(market.riskFree.annual, { digits: 2 })} ל-3 חודשים ו-{pct(market.longRate.annual, { digits: 2 })} ל-10 שנים, משרד האוצר האמריקאי, {date(market.riskFree.date)}.</p>
      </Section>
      <Section title="מה נשמר ואיפה">
        <p className="text-ink2">{db.isPersistent() ? 'התיק, היומן, המעקב וההתראות נשמרים בדפדפן הזה בלבד. מחיקת נתוני האתר מוחקת גם אותם.' : 'הדפדפן חוסם שמירה, ולכן השינויים יימחקו כשהלשונית תיסגר.'}</p>
        <Button kind="danger" className="mt-4" onClick={() => setConfirm(true)}>{market.isDemo ? 'איפוס תיק הדוגמה' : 'מחיקת התיק שלי'}</Button>
      </Section>
      {confirm && (
        <Dialog title={market.isDemo ? 'לאפס את תיק הדוגמה?' : 'למחוק את התיק שלי?'} onClose={() => setConfirm(false)}>
          <p className="mb-5 text-ink2">{market.isDemo ? 'כל הקניות, המכירות, המעקב וההתראות שהוספתם יימחקו, ותיק הדוגמה המקורי יחזור.' : 'כל הקניות, המכירות, המעקב, ההתראות והניתוחים השמורים יימחקו. המפתחות ותיק הדוגמה נשארים.'} אי אפשר לבטל.</p>
          <div className="flex gap-3"><Button kind="danger" busy={busy} onClick={reset}>{market.isDemo ? 'איפוס' : 'מחיקה'}</Button><Button onClick={() => setConfirm(false)}>ביטול</Button></div>
        </Dialog>
      )}
    </div>
  );
}

function Gemini() {
  const [saved, setSaved] = useState(() => Boolean(getGeminiKey()));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const connect = async (e) => {
    e.preventDefault();
    if (!text.trim()) { setError('הדביקו מפתח'); return; }
    setBusy(true);
    setError(null);
    try {
      const model = await findModel(text.trim());
      setGeminiKey(text);
      setSaved(true);
      setText('');
      toast.success(`מחובר ל-${model.replace('models/', '')}`);
    } catch (err) { setError(err.message ?? 'השמירה נכשלה'); }
    setBusy(false);
  };
  return (
    <Section title="Gemini, לא חובה" note="עם מפתח חינמי משלכם, Gemini יסביר את הניתוח בתוך האפליקציה. בלי מפתח אפשר להעתיק את השאלה לכל AI אחר.">
      <ul className="mb-4 list-disc space-y-1 ps-5 text-ink2">
        <li>המפתח נשמר בדפדפן הזה ונשלח רק ל-Google. במחשב משותף עדיף לא לשמור אותו.</li>
        <li>נשלחים נתוני המניה בלבד. בחינם, Google רשאית להשתמש בהם לשיפור המוצרים שלה.</li>
        <li>לפי תנאי Google, המפתח מיועד לבני 18 ומעלה, ובאיחוד האירופי, בבריטניה ובשווייץ נדרשת תוכנית בתשלום.</li>
      </ul>
      {saved
        ? <div className="flex items-center gap-4"><span className="text-up">יש מפתח שמור</span><Button kind="danger" onClick={() => { setGeminiKey(null); setSaved(false); toast('המפתח נמחק מהדפדפן'); }}>מחיקת המפתח</Button></div>
        : (
          <form onSubmit={connect} noValidate>
            <Field label="מפתח API" error={error} hint={<>יוצרים מפתח ב-<a className="underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a>.</>}>
              {(props) => <input {...props} type="password" dir="ltr" autoComplete="off" className="field" value={text} onChange={(e) => setText(e.target.value)} />}
            </Field>
            <Button type="submit" kind="primary" busy={busy}>בדיקה ושמירה</Button>
          </form>
        )}
    </Section>
  );
}
