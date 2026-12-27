import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { currentToast, dismissToast, undo, useVersion } from '../store/store';
import { setUi, useUi } from '../lib/ui';
import { Icon } from './Icons';

const overlays: (() => void)[] = [];

/** Escape closes only the top layer. */
export function useEscape(onClose: () => void, active = true) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!active) return;
    const close = () => latest.current();
    overlays.push(close);
    return () => { overlays.splice(overlays.lastIndexOf(close), 1); };
  }, [active]);
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && overlays.length && !e.isComposing) {
    e.preventDefault();
    e.stopPropagation();
    overlays[overlays.length - 1]();
  }
}, true);

/** Open dialogs and menus, the newest last. Tab stays inside the newest. */
const layers: HTMLElement[] = [];
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]';

window.addEventListener('keydown', (e) => {
  const top = layers[layers.length - 1];
  if (e.key !== 'Tab' || !top || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  e.stopPropagation();
  const items = [...top.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .filter((x) => x.tabIndex >= 0 && !x.matches(':disabled') && x.getClientRects().length);
  if (!items.length) return top.focus();
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
  items[next].focus();
}, true);

/** Makes `ref` the top focus layer and, when it closes, returns focus to where it was. */
function useFocusLayer(ref: React.RefObject<HTMLDivElement | null>) {
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const layer = ref.current!;
    const now = document.activeElement as HTMLElement | null;
    const back = [now, opener].find((x) => x && x !== document.body && x.isConnected && !layer.contains(x));
    layers.push(layer);
    if (!layer.contains(now)) layer.focus({ preventScroll: true });
    return () => {
      layers.splice(layers.lastIndexOf(layer), 1);
      // Leave focus alone if it has already moved somewhere else on purpose.
      const at = document.activeElement;
      if (back?.isConnected && (!at || at === document.body || layer.contains(at))) back.focus({ preventScroll: true });
    };
  }, []);
}

export function Modal({ label, onClose, large, children }: { label: string; onClose: () => void; large?: boolean; children: ReactNode }) {
  useEscape(onClose);
  const ref = useRef<HTMLDivElement>(null);
  useFocusLayer(ref);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} className={`dialog ${large ? 'large' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; checked?: boolean; hint?: string }

export function Popover({ anchor, onClose, children }: { anchor: DOMRect; onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 4 });
  useFocusLayer(ref);
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(anchor.left, innerWidth - width - 8)),
      top: anchor.bottom + 4 + height > innerHeight ? Math.max(8, anchor.top - height - 4) : anchor.bottom + 4,
    });
  }, [anchor]);
  return createPortal(
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 55 }} onClick={(e) => { e.stopPropagation(); onClose(); }} />
      <div ref={ref} tabIndex={-1} className="menu" style={pos} onClick={(e) => e.stopPropagation()}>{children}</div>
    </>,
    document.body,
  );
}

export function Menu({ label, trigger, items, className = 'icon-btn' }: { label: string; trigger: ReactNode; items: () => (MenuItem | null)[]; className?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return (
    <>
      <button type="button" className={className} aria-label={label} aria-haspopup="menu" title={label}
        onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget.getBoundingClientRect()); }}>
        {trigger}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)}>
          <div role="menu" aria-label={label}>
            {items().map((item, i) => item ? (
              <button type="button" role="menuitem" key={item.label} className={`menu-item ${item.danger ? 'danger' : ''}`}
                onClick={() => { setAnchor(null); item.onSelect(); }}>
                {item.icon}
                <span className="flex-1">{item.label}</span>
                {item.checked && <Icon name="check" size={15} />}
                {item.hint && <span className="text-soft text-xs">{item.hint}</span>}
              </button>
            ) : <Fragment key={i}><div className="my-1 border-t border-line" /></Fragment>)}
          </div>
        </Popover>
      )}
    </>
  );
}

export function Toaster() {
  useVersion();
  const toast = currentToast();
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(dismissToast, toast.undo ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast?.id]);
  return (
    <div aria-live="polite">
      {toast && (
        <div className="toast">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" onClick={() => { dismissToast(); undo(); }}>Undo</button>}
        </div>
      )}
    </div>
  );
}

export function AskDialog() {
  const { ask } = useUi();
  const [value, setValue] = useState('');
  useEffect(() => setValue(ask?.input?.value ?? ''), [ask]);
  if (!ask) return null;
  const close = () => setUi({ ask: null });
  return (
    <Modal label={ask.title} onClose={close}>
      <form className="p-5 flex flex-col gap-3" onSubmit={(e) => {
        e.preventDefault();
        if (ask.input && !value.trim()) return;
        close();
        ask.onDone(value.trim());
      }}>
        <h2>{ask.title}</h2>
        {ask.body && <p className="text-soft">{ask.body}</p>}
        {ask.input && <input className="field" autoFocus maxLength={120} value={value} placeholder={ask.input.placeholder} onChange={(e) => setValue(e.target.value)} aria-label={ask.title} />}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className={`btn ${ask.danger ? 'danger' : 'primary'}`} autoFocus={!ask.input}>{ask.confirm}</button>
        </div>
      </form>
    </Modal>
  );
}

/** One square per cycle: filled when done, amber for cycles beyond the estimate. */
export function Cycles({ estimate, done }: { estimate: number; done: number }) {
  if (!estimate && !done) return null;
  const total = Math.min(16, Math.max(estimate, done));
  return (
    <span className="cycles" role="img" aria-label={`${done} of ${estimate} focus cycles done`} title={`${done} of ${estimate || '?'} cycles`}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < done ? (estimate && i >= estimate ? 'extra' : 'done') : ''} />)}
    </span>
  );
}

/** One square per minute, as in Deep Cycle. */
export function Minutes({ total, done, cols }: { total: number; done: number; cols?: number }) {
  const n = Math.min(180, Math.max(0, total));
  return (
    <div className="minutes" style={{ ['--cols' as string]: cols ?? (n > 60 ? 15 : 10) }} role="img" aria-label={`${done} of ${total} minutes`}>
      {Array.from({ length: n }, (_, i) => <i key={i} className={i < done ? 'done' : ''} />)}
    </div>
  );
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="py-10 text-center">
    <h3>{title}</h3>
    {children && <div className="text-soft mt-1">{children}</div>}
  </div>
);
