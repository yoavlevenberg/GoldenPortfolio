/** Every form that changes the portfolio. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { USER_ID, db } from '@/data';
import { buyPosition, closePosition } from '@/data/portfolioActions';
import { market } from '@/market';
import { checkAlerts, createAlert } from '@/services/alerts';
import { Button, Change, Dialog, Field } from '@/ui';
import TickerSearch from '@/ui/TickerSearch';
import { EXIT_LABELS, SOURCE_LABELS } from '@/utils/analysis/entrySourceStats';
import { pct, todayISO, usd } from '@/utils/format';

const toNumber = (s) => (String(s).trim() === '' ? NaN : Number(String(s).replace(/,/g, '')));
const numeric = { inputMode: 'decimal', dir: 'ltr', className: 'field nums text-right', autoComplete: 'off' };

/** Runs a save once at a time; an error stays in the dialog instead of losing the form. */
function useSave(onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (work) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { onDone(await work()); } catch (e) { setError(e.message); setBusy(false); }
  };
  return { busy, error, save };
}
const Failed = ({ error }) => (error ? <p role="alert" className="mb-3 text-down">{error}</p> : null);

export function BuyDialog({ stock: initial, onClose }) {
  const [stock, setStock] = useState(initial ?? null);
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [day, setDay] = useState(todayISO());
  const [source, setSource] = useState('my_setup');
  const [tried, setTried] = useState(false);
  const { busy, error, save } = useSave(({ merged }) => {
    toast.success(merged ? `הכמות של ${stock.ticker} עודכנה` : `${stock.ticker} נוספה לתיק`);
    onClose();
  });

  // Suggest the price of the chosen day, until the person types a price.
  const [typed, setTyped] = useState(false);
  useEffect(() => {
    if (!stock || typed) return undefined;
    let live = true;
    const suggest = async () => {
      if (day === todayISO()) return (await market.getQuote(stock.ticker))?.currentPrice;
      return (await market.getPriceHistory(stock.ticker))?.findLast((x) => x.date <= day)?.close;
    };
    setPrice('');
    suggest().then((v) => live && setPrice(v ? v.toFixed(2) : ''), () => {});
    return () => { live = false; };
  }, [stock, day, typed]);

  const q = toNumber(quantity);
  const p = toNumber(price);
  const errors = { stock: !stock && 'בחרו מניה', quantity: !(q > 0) && 'כמות גדולה מאפס', price: !(p > 0) && 'מחיר גדול מאפס', day: (!day || day > todayISO()) && 'תאריך שכבר עבר' };
  const submit = (e) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    save(() => buyPosition(db, { userId: USER_ID, ticker: stock.ticker, companyName: stock.name, quantity: q, price: p, date: day, entrySource: source }));
  };
  return (
    <Dialog title={initial ? `קנייה של ${initial.ticker}` : 'הוספת קנייה לתיק'} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        {!initial && (
          <Field label="מניה" error={tried && errors.stock}>
            {(props) => stock
              ? <div className="flex items-center justify-between rounded-md bg-felt px-3 py-2"><span><b>{stock.ticker}</b> {stock.name}</span><Button kind="quiet" id={props.id} onClick={() => { setStock(null); setTyped(false); }}>החלפה</Button></div>
              : <TickerSearch inputProps={props} onPick={(a) => setStock({ ticker: a.symbol, name: a.description })} />}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="כמות" error={tried && errors.quantity}>{(props) => <input {...props} {...numeric} value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
          <Field label="מחיר למניה ($)" error={tried && errors.price}>{(props) => <input {...props} {...numeric} value={price} onChange={(e) => { setTyped(true); setPrice(e.target.value); }} />}</Field>
        </div>
        <Field label="תאריך" error={tried && errors.day}>{(props) => <input {...props} type="date" className="field" max={todayISO()} value={day} onChange={(e) => setDay(e.target.value)} />}</Field>
        <Field label="מאיפה הרעיון?" hint="ביומן אפשר לראות אילו רעיונות עבדו.">
          {(props) => <select {...props} className="field" value={source} onChange={(e) => setSource(e.target.value)}>{Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
        </Field>
        {q > 0 && p > 0 && <p className="mb-4 text-ink2">סך הכול: <b className="text-ink">{usd(q * p)}</b></p>}
        <Failed error={error} />
        <Button type="submit" kind="primary" className="w-full" busy={busy}>הוספה לתיק</Button>
      </form>
    </Dialog>
  );
}

export function SellDialog({ row, onClose }) {
  const [quantity, setQuantity] = useState(String(row.quantity));
  const [price, setPrice] = useState(row.price ? row.price.toFixed(2) : '');
  const [reason, setReason] = useState('unspecified');
  const [notes, setNotes] = useState('');
  const { busy, error, save } = useSave(({ trade }) => { toast.success(`המכירה נרשמה ביומן: ${usd(trade.pnl_usd, { signed: true })}`); onClose(); });
  const q = toNumber(quantity);
  const p = toNumber(price);
  const problem = !(q > 0) ? 'כמות גדולה מאפס' : q > row.quantity ? `יש בתיק רק ${row.quantity}` : null;
  const submit = (e) => {
    e.preventDefault();
    if (problem || !(p > 0)) return;
    save(() => closePosition(db, { holdingId: row.id, quantity: q, exitPrice: p, exitReason: reason, notes, date: todayISO() }));
  };
  return (
    <Dialog title={`מכירה של ${row.ticker}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field label="כמות" error={problem} hint={`מתוך ${row.quantity}`}>{(props) => <input {...props} {...numeric} value={quantity} onChange={(e) => setQuantity(e.target.value)} />}</Field>
          <Field label="מחיר מכירה ($)" error={!(p > 0) && 'מחיר גדול מאפס'}>{(props) => <input {...props} {...numeric} value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        </div>
        <Field label="למה מכרתם?">{(props) => <select {...props} className="field" value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(EXIT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="הערה לעצמכם">{(props) => <textarea {...props} rows={2} className="field py-2" value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        {!problem && p > 0 && <p className="mb-4 text-ink2">רווח או הפסד: <Change money value={(p - row.average_cost) * q} /> (<Change value={p / row.average_cost - 1} />)</p>}
        <Failed error={error} />
        <Button type="submit" kind="primary" className="w-full" busy={busy}>רישום המכירה</Button>
      </form>
    </Dialog>
  );
}

export function RemoveDialog({ row, onClose }) {
  const { busy, error, save } = useSave(() => { toast.success(`${row.ticker} הוסרה מהתיק`); onClose(); });
  return (
    <Dialog title={`להסיר את ${row.ticker}?`} onClose={onClose}>
      <p className="mb-5 text-ink2">ההסרה מוחקת את האחזקה בלי לרשום מכירה ביומן. היא מתאימה לתיקון טעות. אם מכרתם את המניה, בחרו במכירה.</p>
      <Failed error={error} />
      <div className="flex gap-3">
        <Button kind="danger" busy={busy} onClick={() => save(() => db.entities.Portfolio_Holding.delete(row.id))}>הסרה מהתיק</Button>
        <Button onClick={onClose}>ביטול</Button>
      </div>
    </Dialog>
  );
}

export function AlertDialog({ stock, onClose }) {
  const [price, setPrice] = useState('');
  const { busy, error, save } = useSave(() => { toast.success(`נוספה התראה על ${stock.ticker}`); onClose(); });
  const p = toNumber(price);
  const submit = (e) => {
    e.preventDefault();
    save(async () => {
      await createAlert(USER_ID, { ticker: stock.ticker, companyName: stock.name, targetPrice: p, currentPrice: stock.price });
      await checkAlerts(USER_ID);
    });
  };
  return (
    <Dialog title={`התראה על ${stock.ticker}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <Field label="להתריע כשהמחיר יגיע ל- ($)" hint={p > 0 ? `${p > stock.price ? 'עלייה' : 'ירידה'} של ${pct(Math.abs(p / stock.price - 1))} מהמחיר עכשיו, ${usd(stock.price)}` : `המחיר עכשיו: ${usd(stock.price)}`}>
          {(props) => <input {...props} {...numeric} value={price} onChange={(e) => setPrice(e.target.value)} />}
        </Field>
        <Failed error={error} />
        <Button type="submit" kind="primary" className="w-full" busy={busy}>הוספת התראה</Button>
        <p className="mt-3 text-sm text-ink2">ההתראה נבדקת רק כשהאפליקציה פתוחה.</p>
      </form>
    </Dialog>
  );
}
