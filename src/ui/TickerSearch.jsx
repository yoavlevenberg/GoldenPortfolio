import { useEffect, useId, useState } from 'react';
import clsx from 'clsx';
import { Search } from 'lucide-react';
import { market } from '@/market';

/** Finds a stock by ticker or name. Arrow keys move, Enter picks, Escape closes. */
export default function TickerSearch({ onPick, placeholder = 'חיפוש לפי שם או סימול', inputProps = {} }) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const listId = useId();

  useEffect(() => {
    let live = true;
    const run = () => market.search(text).then((r) => { if (live) { setRows(r.slice(0, 8)); setAt(0); } }, () => live && setRows([]));
    // A real search costs a request, so it waits for a pause in the typing.
    const timer = setTimeout(run, market.isDemo || !text ? 0 : 350);
    return () => { live = false; clearTimeout(timer); };
  }, [text]);

  const pick = (row) => { setText(''); setOpen(false); onPick(row); };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (rows.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter' && open && rows[at]) {
      e.preventDefault();
      pick(rows[at]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <Search size={18} className="pointer-events-none absolute start-3 top-3.5 text-ink2" aria-hidden />
      <input {...inputProps} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && rows[at] ? `${listId}-${at}` : undefined} aria-label={inputProps.id ? undefined : placeholder}
        autoComplete="off" spellCheck={false} className="field ps-10" placeholder={placeholder} value={text}
        onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      {open && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-lg border border-line bg-raised py-1 shadow-xl">
          {rows.map((r, i) => (
            <li key={r.symbol} id={`${listId}-${i}`} role="option" aria-selected={i === at}
              onMouseDown={(e) => { e.preventDefault(); pick(r); }} onMouseEnter={() => setAt(i)}
              className={clsx('flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2.5', i === at && 'bg-panel')}>
              <span><b className="font-semibold">{r.symbol}</b> <span className="text-ink2">{r.description}</span></span>
              <span className="shrink-0 text-sm text-ink2">{r.industry}</span>
            </li>
          ))}
          {rows.length === 0 && <li className="px-3 py-2.5 text-ink2">{market.isDemo ? 'לא נמצאה. בהדגמה יש רק חברות מומצאות.' : 'לא נמצאה מניה כזאת.'}</li>}
        </ul>
      )}
    </div>
  );
}
