import { useState } from 'react';
import { FloatingPortal, autoUpdate, flip, offset, shift, useClick, useDismiss, useFloating, useInteractions, useRole } from '@floating-ui/react';
import { GLOSSARY } from '@/data/glossary';

/** A term the reader can tap to see what it means. Works the same on touch and keyboard. */
export default function Term({ id, children }) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open, onOpenChange: setOpen, whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip(), shift({ padding: 12 })],
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([useClick(context), useDismiss(context), useRole(context)]);
  const [title, text] = GLOSSARY[id];
  return (
    <>
      <button type="button" ref={refs.setReference} {...getReferenceProps()}
        className="cursor-help text-start underline decoration-ink2/50 decoration-dotted underline-offset-4 hover:decoration-brass">
        {children ?? title}
      </button>
      {open && (
        <FloatingPortal>
          <div ref={refs.setFloating} style={floatingStyles} {...getFloatingProps()}
            className="z-50 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-line bg-raised p-3 text-sm font-normal text-ink shadow-xl">
            <strong className="block font-semibold">{title}</strong>
            <span className="mt-1 block text-ink">{text}</span>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
