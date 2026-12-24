// The guide window: Claude Code running in its own container, in a movable terminal window.
// The player signs in inside it. This file only draws the terminal and passes keys along.
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal as XTerm } from '@xterm/xterm';
import { useEffect, useRef, useState } from 'react';
import type { ClientMsg, GuideStatus } from '../../../shared/protocol.ts';
import { GUIDE_TAB, type TermBus } from '../useNetwork.ts';
import { xtermTheme } from './Terminal.tsx';

interface Props {
  status: GuideStatus;
  bus: TermBus;
  theme: 'dark' | 'light';
  send: (msg: ClientMsg) => void;
  onClose: () => void;
}

const openLink = (_e: MouseEvent, url: string) => {
  if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener');
};

function GuideTerm({ bus, theme, send }: Pick<Props, 'bus' | 'theme' | 'send'>) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  useEffect(() => {
    const term = new XTerm({
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 13,
      scrollback: 5000,
      theme: xtermTheme(),
      linkHandler: { activate: openLink },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon(openLink));
    term.open(host.current!);
    termRef.current = term;
    // Claude Code copies (e.g. the sign-in address, with "c") through this terminal sequence.
    term.parser.registerOscHandler(52, (data) => {
      const b64 = data.split(';')[1];
      if (!b64 || b64 === '?') return true;
      const text = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      void navigator.clipboard?.writeText(text).catch(() => {});
      return true;
    });
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown' || !e.ctrlKey) return true;
      if (e.code === 'KeyV') return false; // let the browser paste (needed for the sign-in code)
      if (e.code === 'KeyC' && term.hasSelection()) {
        void navigator.clipboard?.writeText(term.getSelection());
        term.clearSelection();
        e.preventDefault();
        return false;
      }
      return true;
    });
    term.write(bus.read(GUIDE_TAB));
    const off = bus.subscribe((t, text, reset) => {
      if (t !== GUIDE_TAB) return;
      if (reset) term.reset();
      term.write(text);
    });
    const input = term.onData((data) => send({ type: 'guide-input', data }));
    const size = term.onResize(({ cols, rows }) => send({ type: 'guide-resize', cols, rows }));
    const observer = new ResizeObserver(() => host.current?.offsetWidth && fit.fit());
    observer.observe(host.current!);
    fit.fit();
    send({ type: 'guide-resize', cols: term.cols, rows: term.rows });
    term.focus();
    return () => {
      observer.disconnect();
      off();
      input.dispose();
      size.dispose();
      term.dispose();
      termRef.current = null;
    };
  }, [bus, send]);
  useEffect(() => {
    const id = requestAnimationFrame(() => termRef.current && (termRef.current.options.theme = xtermTheme()));
    return () => cancelAnimationFrame(id);
  }, [theme]);
  return <div className="term-body" ref={host} />;
}

export function Guide({ status, bus, theme, send, onClose }: Props) {
  const [at, setAt] = useState({ x: 24, y: 70 });
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const running = status.state === 'running';
  return (
    <div className="guide panel" style={{ left: at.x, top: at.y }}>
      <div
        className="panel-title guide-title"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          drag.current = { dx: e.clientX - at.x, dy: e.clientY - at.y };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          setAt({
            x: Math.min(window.innerWidth - 120, Math.max(0, e.clientX - drag.current.dx)),
            y: Math.min(window.innerHeight - 40, Math.max(0, e.clientY - drag.current.dy)),
          });
        }}
        onPointerUp={() => (drag.current = null)}
      >
        GUIDE <span className="muted guide-sub">runs Claude Code</span>
        <button className="x" onClick={onClose} aria-label="Hide the guide">×</button>
      </div>
      {running ? (
        <GuideTerm bus={bus} theme={theme} send={send} />
      ) : (
        <div className="guide-intro">
          {status.state === 'preparing' ? (
            <p>{status.text}</p>
          ) : (
            <>
              <p>Ask questions while you play. The guide knows every level and sees your tasks, the map and your latest commands.</p>
              <p>It is Claude Code, running in its own container. You sign in there with your own Claude account, and your questions count toward your plan. The game never sees your sign-in.</p>
              <p>With each question, Claude also gets the state of the game, including the output of your last commands in the game's terminal.</p>
              {status.state === 'error' && <p className="guide-error">{status.text}</p>}
              <button className="btn" onClick={() => send({ type: 'guide-open' })}>{status.state === 'error' ? 'Try again' : 'Start the guide'}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
