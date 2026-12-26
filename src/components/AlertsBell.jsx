import { useState } from 'react';
import { Bell, Trash2 } from 'lucide-react';
import { USER_ID, db } from '@/data';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Dialog, IconButton } from '@/ui';
import { date, usd } from '@/utils/format';

export default function AlertsBell() {
  const [open, setOpen] = useState(false);
  const version = useDbVersion();
  const { data } = useAsync(() => db.entities.Price_Alert.filter({ user_id: USER_ID }, 'status'), [version]);
  const alerts = [...(data ?? [])].sort((a, b) => (a.status === 'triggered' ? 0 : 1) - (b.status === 'triggered' ? 0 : 1));
  const reached = alerts.filter((a) => a.status === 'triggered' && !a.seen).length;

  const show = () => setOpen(true);
  const close = () => {
    setOpen(false);
    if (reached) db.entities.Price_Alert.updateMany({ user_id: USER_ID, status: 'triggered' }, { $set: { seen: true } });
  };
  return (
    <>
      <IconButton label={reached ? `התראות מחיר, ${reached} חדשות` : 'התראות מחיר'} onClick={show} className="relative">
        <Bell size={20} />
        {reached > 0 && <span className="absolute end-1.5 top-1.5 min-w-5 rounded-full bg-brass px-1 text-xs font-semibold text-felt">{reached}</span>}
      </IconButton>
      {open && (
        <Dialog title="התראות מחיר" onClose={close}>
          {alerts.length === 0 && <p className="text-ink2">אין התראות. אפשר להוסיף מתוך הניתוח של כל מניה.</p>}
          <ul className="divide-y divide-line">
            {alerts.map((a) => (
              <li key={a.id} className="flex items-center gap-3 py-2">
                <div className="flex-1">
                  <b className="font-semibold">{a.ticker_symbol}</b> {a.direction === 'above' ? 'תעלה ל-' : 'תרד ל-'}{usd(a.target_price)}
                  <div className={a.status === 'triggered' ? 'text-sm text-brass' : 'text-sm text-ink2'}>
                    {a.status === 'triggered' ? `הגיעה ב-${date(a.triggered_on)}, במחיר ${usd(a.triggered_price)}` : 'מחכה'}
                  </div>
                </div>
                <IconButton label={`מחיקת ההתראה על ${a.ticker_symbol}`} onClick={() => db.entities.Price_Alert.delete(a.id)}><Trash2 size={17} /></IconButton>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-ink2">ההתראות נבדקות רק כשהאפליקציה פתוחה.</p>
        </Dialog>
      )}
    </>
  );
}
