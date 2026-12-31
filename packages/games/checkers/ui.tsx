import { useEffect, useState } from 'react';
import { isGameOver } from '../../core/src/game.ts';
import type { BoardProps } from '../shared/ui.tsx';
import { checkersLegalMoves } from './rules.ts';
import type { CheckersState, CheckersMove } from './state.ts';

const CrownMedal = ({ tone }: { tone: string }) => (
  <svg className="ck-medal" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 18 L2 7 L8 11 L12 4 L16 11 L22 7 L21 18 Z" fill={tone} />
    <rect x="3" y="18.6" width="18" height="2" rx="1" fill={tone} />
  </svg>
);

function CheckersPiece({ owner, king }: { owner: 0 | 1; king: boolean }) {
  return (
    <span aria-hidden="true" className={`ck-piece ck-${owner === 0 ? 'navy' : 'ivory'}${king ? ' ck-king' : ''}`}>
      {king && <CrownMedal tone={owner === 0 ? '#E6B84C' : '#8C5E1A'} />}
    </span>
  );
}

export function CheckersBoard({ state, disabled, onMove, t }: BoardProps<CheckersState, CheckersMove>) {
  const [selection, setSelection] = useState<number | null>(null);
  useEffect(() => setSelection(null), [state]);
  const selected = state.forcedFrom ?? selection,
    moves = checkersLegalMoves(state),
    locked = disabled || isGameOver(state);
  const targets = moves.filter((m) => m.from === selected).map((m) => m.to);
  const captureTargets = new Set(
    moves
      .filter((m) => selected !== null && m.from === selected && Math.abs(Math.floor(m.from / 8) - Math.floor(m.to / 8)) === 2)
      .map((m) => m.to),
  );
  const victims = new Set([...captureTargets].map((to) => (selected! + to) / 2));
  const captureRequired = moves.some(
    (m) => Math.abs(Math.floor(m.from / 8) - Math.floor(m.to / 8)) === 2,
  );
  const barState = state.forcedFrom !== null ? 'chain' : captureRequired ? 'capture' : 'turn';
  const counts = [0, 1].map((o) => state.board.filter((p) => p?.owner === o));
  const material = [0, 1].map((o) =>
    counts[o].reduce((sum, p) => sum + (p?.king ? 2 : 1), 0),
  );
  const capturedBy = [12 - counts[1].length, 12 - counts[0].length];
  const strip = (owner: 0 | 1, label: string) => (
    <div className="ck-strip">
      <span className="ck-who">
        <span className={`ck-dot ck-${owner === 0 ? 'navy' : 'ivory'}`} />
        {label}
      </span>
      <span className="ck-tray" aria-hidden="true">
        {Array.from({ length: Math.min(capturedBy[owner], 8) }, (_, i) => (
          <span key={i} className={`ck-mini ck-${owner === 0 ? 'ivory' : 'navy'}`} />
        ))}
        {capturedBy[owner] > 8 && <span className="ck-more">×{capturedBy[owner]}</span>}
      </span>
      {material[owner] > material[owner === 0 ? 1 : 0] && (
        <span className="ck-badge" dir="ltr">
          +{material[owner] - material[owner === 0 ? 1 : 0]}
        </span>
      )}
    </div>
  );
  return (
    <div className="classic-game checkers-game">
      <p className={`ck-bar ck-bar-${barState}`} role="status">
        {t(barState === 'chain' ? 'continueCapture' : barState === 'capture' ? 'captureRequired' : 'yourTurn')}
      </p>
      {strip(1, t('player2'))}
      <div className="ck-frame">
        <div className="ck-gridwrap">
          <div className="classic-board ck-grid checkers-board" dir="ltr" aria-label={t('checkers')}>
            {state.board.map((piece, i) => {
              const dark = (Math.floor(i / 8) + (i % 8)) % 2 === 1;
              const target = targets.includes(i),
                isCaptureTarget = captureTargets.has(i),
                selectable = moves.some((m) => m.from === i);
              const label = `${t(piece ? (piece.owner === 0 ? 'player1' : 'player2') : 'emptyCell')}${piece?.king ? ` ${t('king')}` : ''} ${Math.floor(i / 8) + 1},${(i % 8) + 1}`;
              return (
                <button
                  key={i}
                  className={`board-cell ck-cell ${dark ? 'ck-dark' : 'ck-light'} ${selected === i ? 'ck-selected' : ''} ${state.lastMove?.to === i ? 'ck-last ck-last-to' : state.lastMove?.from === i ? 'ck-last' : ''}`}
                  aria-label={label}
                  aria-pressed={selected === i}
                  disabled={locked || (!selectable && !target)}
                  onClick={() =>
                    target && selected !== null
                      ? onMove({ from: selected, to: i })
                      : setSelection(selected === i ? null : i)
                  }
                >
                  {victims.has(i) && <span className="ck-victim" />}
                  {piece && <CheckersPiece owner={piece.owner} king={piece.king} />}
                  {target && (isCaptureTarget ? <span className="ck-ring" /> : <span className="ck-dot-target" />)}
                  {(state.lastMove?.to === i || state.lastMove?.from === i) && (
                    <span className="ck-ticks">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <span className="ck-coords ck-coords-ranks" aria-hidden="true">
            {[8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </span>
          <span className="ck-coords ck-coords-files" aria-hidden="true">
            {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </span>
        </div>
      </div>
      {strip(0, t('player1'))}
    </div>
  );
}
