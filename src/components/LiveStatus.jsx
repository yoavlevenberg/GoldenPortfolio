import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { clients } from '@/market/live';

const read = () => Object.values(clients).map((c) => ({ name: c.name, ...c.status() }));
const wait = (s) => (s <= 60 ? 'עד דקה' : `כ-${Math.ceil(s / 60)} דקות`);
const count = (n) => (n === 1 ? 'בקשה אחת' : `${n} בקשות`);

/** Says what the data providers are doing: a queue that takes time, or a problem the person can fix. */
export default function LiveStatus() {
  const [rows, setRows] = useState(read);
  useEffect(() => {
    const update = () => setRows(read());
    const offs = Object.values(clients).map((c) => c.onChange(update));
    const tick = setInterval(update, 5000);
    return () => { offs.forEach((off) => off()); clearInterval(tick); };
  }, []);
  const slow = rows.filter((r) => r.waiting > 0 && r.seconds > 2);
  const broken = rows.filter((r) => r.problem);
  return (
    <div role="status" className="no-print">
      {slow.map((r) => (
        <p key={r.name} className="bg-panel px-4 py-2 text-center text-sm text-ink2">
          <span dir="ltr">{r.name}</span>: עוד {count(r.waiting)} בתור, {wait(r.seconds)}. התוכנית החינמית מגבילה את הקצב, ומה שיורד נשמר בדפדפן.
        </p>
      ))}
      {broken.map((r) => (
        <p key={r.name} className="bg-panel px-4 py-2 text-center text-sm text-brass">
          {r.message}. {r.problem === 'badKey' ? <Link className="underline underline-offset-4" to="/settings">לבדיקת המפתח בהגדרות</Link> : 'מוצג מה שכבר נשמר, ואפשר לנסות שוב מאוחר יותר.'}
        </p>
      ))}
    </div>
  );
}
