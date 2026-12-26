import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { USER_ID, db } from '@/data';
import { getQuotes, market } from '@/market';
import { useAsync, useDbVersion } from '@/hooks/useAsync';
import { Button, Change, Empty, IconButton, Loading, Problem } from '@/ui';
import TickerSearch from '@/ui/TickerSearch';
import { Sparkline } from '@/charts';
import { AlertDialog, BuyDialog } from '@/components/dialogs';
import { changeSince } from '@/utils/analysis/portfolioPerformance';
import { date, usd } from '@/utils/format';

async function load() {
  const items = await db.entities.Watchlist_Item.filter({ user_id: USER_ID }, '-added_date');
  const quotes = await getQuotes(items.map((i) => i.ticker_symbol));
  return Promise.all(items.map(async (i) => {
    const candles = await market.getPriceHistory(i.ticker_symbol).catch(() => null);
    const price = quotes[i.ticker_symbol]?.currentPrice ?? null;
    return {
      ...i, price, candles, day: Number.isFinite(quotes[i.ticker_symbol]?.dailyChangePct) ? quotes[i.ticker_symbol].dailyChangePct / 100 : null,
      week: changeSince(candles, price, 7), since: price && i.price_when_added ? price / i.price_when_added - 1 : null,
    };
  }));
}

export default function Watchlist() {
  const version = useDbVersion();
  const { data, error, reload } = useAsync(load, [version]);
  const [dialog, setDialog] = useState(null);
  const add = async (a) => {
    if (data?.some((i) => i.ticker_symbol === a.symbol)) { toast(`${a.symbol} כבר במעקב`); return; }
    const q = await market.getQuote(a.symbol).catch(() => null);
    await db.entities.Watchlist_Item.create({ user_id: USER_ID, ticker_symbol: a.symbol, company_name: a.description, added_date: q?.asOf ?? null, price_when_added: q?.currentPrice ?? null });
    toast.success(`${a.symbol} נוספה למעקב`);
  };
  const remove = async (i) => {
    await db.entities.Watchlist_Item.delete(i.id);
    const row = Object.fromEntries(['user_id', 'ticker_symbol', 'company_name', 'added_date', 'price_when_added'].map((k) => [k, i[k]]));
    toast(`${i.ticker_symbol} הוסרה מהמעקב`, { action: { label: 'החזרה', onClick: () => db.entities.Watchlist_Item.create(row) } });
  };
  const stock = dialog && { ticker: dialog.row.ticker_symbol, name: dialog.row.company_name, price: dialog.row.price };

  return (
    <>
      <h1>מעקב</h1>
      <p className="mt-1 max-w-prose text-ink2">מניות שמעניינות אתכם ועוד לא קניתם.</p>
      <div className="mt-5 max-w-xl"><TickerSearch onPick={add} placeholder="הוספת מניה למעקב" /></div>
      {error && <div className="mt-6"><Problem error={error} onRetry={reload} /></div>}
      {!data && !error && <Loading />}
      {data?.length === 0 && <div className="mt-6"><Empty title="אין מניות במעקב">חפשו מניה למעלה כדי להוסיף אותה.</Empty></div>}
      <ul className="mt-6 divide-y divide-line">
        {data?.map((i) => (
          <li key={i.id} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 py-4 md:grid-cols-[1.3fr_7rem_7rem_11rem_10rem]">
            <Link to={`/analysis/${i.ticker_symbol}`} className="group">
              <b className="font-semibold group-hover:text-brass">{i.ticker_symbol}</b> <span className="text-ink2">{i.company_name}</span>
              <span className="block text-sm text-ink2">במעקב מאז {date(i.added_date)}</span>
            </Link>
            <span className="hidden md:block">{i.candles && <Sparkline candles={i.candles} />}</span>
            <div className="text-end md:text-start"><b className="nums font-semibold">{usd(i.price)}</b><span className="block text-sm"><Change value={i.day} /> <span className="text-ink2">ביום</span></span></div>
            <dl className="nums flex gap-6 text-sm">
              <div><dt className="text-ink2">שבוע</dt><dd><Change value={i.week} /></dd></div>
              <div><dt className="text-ink2">מאז שהוספתם</dt><dd><Change value={i.since} /></dd></div>
            </dl>
            <div className="flex items-center justify-end">
              <Button kind="quiet" aria-label={`קנייה של ${i.ticker_symbol}`} onClick={() => setDialog({ type: 'buy', row: i })}>קנייה</Button>
              <IconButton label={`התראה על ${i.ticker_symbol}`} disabled={!i.price} onClick={() => setDialog({ type: 'alert', row: i })}><Bell size={18} /></IconButton>
              <IconButton label={`הסרת ${i.ticker_symbol} מהמעקב`} onClick={() => remove(i)}><Trash2 size={18} /></IconButton>
            </div>
          </li>
        ))}
      </ul>
      {dialog?.type === 'buy' && <BuyDialog stock={stock} onClose={() => setDialog(null)} />}
      {dialog?.type === 'alert' && <AlertDialog stock={stock} onClose={() => setDialog(null)} />}
    </>
  );
}
