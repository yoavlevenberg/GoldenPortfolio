import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { askGemini, getGeminiKey } from '@/ai/gemini';
import { buildAnalysisPrompt } from '@/ai/prompt';
import { Button, Panel, Section } from '@/ui';

/** Two ways to use an AI: the reader's own chat (nothing leaves the app), or Gemini with their own key. */
export default function AiPanel({ result }) {
  const [state, setState] = useState({});
  const abort = useRef(null);
  const key = getGeminiKey();
  const prompt = buildAnalysisPrompt(result);
  useEffect(() => { setState({}); return () => abort.current?.abort(); }, [result.ticker]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success('הועתק. עכשיו מדביקים בשיחה עם ה-AI שלכם');
    } catch {
      setState((s) => ({ ...s, showText: true }));
    }
  };
  const ask = async () => {
    abort.current = new AbortController();
    setState({ busy: true });
    try { setState({ answer: await askGemini(prompt, key, { signal: abort.current.signal }) }); }
    catch (e) { if (e.name !== 'AbortError') setState({ error: e.message }); }
  };

  return (
    <Section title="לשאול AI על הניתוח" note="השאלה כוללת את נתוני המניה בלבד. התיק שלכם, הכמויות והסכומים לא נכנסים אליה.">
      <Panel>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={copy}><Copy size={16} aria-hidden />העתקת השאלה ל-AI שלי</Button>
          {key
            ? <Button kind="primary" busy={state.busy} onClick={ask}>{state.busy ? 'Gemini חושב…' : 'שאלת Gemini'}</Button>
            : <span className="text-ink2">או <Link className="text-brass underline underline-offset-4" to="/settings">חיבור מפתח Gemini חינמי</Link>, והתשובה תופיע כאן.</span>}
        </div>
        <p className="mt-2 text-sm text-ink2">מתאים ל-ChatGPT, ל-Claude, ל-Gemini או לכל צ'אט אחר.</p>
        {state.showText && <textarea readOnly rows={8} aria-label="השאלה להעתקה" className="field mt-3 py-2" value={prompt} onFocus={(e) => e.target.select()} />}
        {state.error && <p role="alert" className="mt-3 text-down">{state.error}</p>}
        {state.answer && (
          <div className="mt-4 border-t border-line pt-4">
            <div className="max-w-prose whitespace-pre-wrap">{state.answer.text.replace(/\*\*/g, '')}</div>
            <p className="mt-3 text-sm text-ink2">נכתב על ידי {state.answer.model}. AI יכול לטעות, גם כשהוא נשמע בטוח.</p>
          </div>
        )}
      </Panel>
    </Section>
  );
}
