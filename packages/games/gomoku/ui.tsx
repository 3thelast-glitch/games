import { useEffect, useState } from 'react';
import { isGameOver, opponent } from '../../core/src/game.ts';
import { Disc, type BoardProps } from '../shared/ui.tsx';
import type { GomokuState, GomokuMove } from './state.ts';
import { forkMoves, winningMoves } from './tactics.ts';

const LETTERS = 'ABCDEFGHIJKLMNO'.split('');
const HOSHI = new Set([2 * 15 + 2, 2 * 15 + 12, 7 * 15 + 7, 12 * 15 + 2, 12 * 15 + 12]);

type Threat = { kind: 'win' | 'block' | 'info'; key: string } | null;

/** Position facts for the side to move, from the same tactics the expert AI uses. */
function threatFor(state: GomokuState): Threat {
  if (isGameOver(state)) return null;
  const side = state.turn;
  const other = opponent(side);
  if (winningMoves(state.board, side).length) return { kind: 'win', key: 'gomokuWinNow' };
  if (winningMoves(state.board, other).length) return { kind: 'block', key: 'gomokuBlockNow' };
  if (forkMoves(state.board, side).length) return { kind: 'info', key: 'gomokuForkChance' };
  if (forkMoves(state.board, other).length) return { kind: 'block', key: 'gomokuForkDanger' };
  return null;
}

export function GomokuBoard({ state, disabled, onMove, t }: BoardProps<GomokuState, GomokuMove>) {
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [state]);
  const locked = disabled || isGameOver(state);
  const threat = threatFor(state);
  return (
    <div className="classic-game gomoku-game">
      <p className="board-hint">{t('gomokuHint')}</p>
      {threat ? (
        <p className={`gomoku-threat threat-${threat.kind}`} role="status">
          {t(threat.key)}
        </p>
      ) : null}
      <div className="board-scroll" tabIndex={0} role="region" aria-label={t('gomoku')}>
        <div className="gomoku-wrap">
          <span className="gomoku-corner" aria-hidden="true" />
          <div className="gomoku-coords-top" dir="ltr" aria-hidden="true">
            {LETTERS.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </div>
          <div className="gomoku-coords-left" aria-hidden="true">
            {Array.from({ length: 15 }, (_, i) => (
              <span key={i}>{i + 1}</span>
            ))}
          </div>
          <div className="classic-board gomoku-board" dir="ltr">
            {state.board.map((owner, i) => (
              <button
                key={i}
                aria-label={`${t(owner === null ? 'placeStone' : owner === 0 ? 'player1' : 'player2')} ${Math.floor(i / 15) + 1},${(i % 15) + 1}`}
                disabled={locked || owner !== null}
                aria-pressed={selected === i}
                onClick={() => setSelected(i)}
                className={`board-cell intersection ${state.winningLine.includes(i) ? 'winning-cell' : ''} ${state.lastMove === i ? 'last-cell' : ''} ${selected === i ? 'selected-cell' : ''}`}
              >
                {owner !== null ? (
                  <Disc owner={owner} />
                ) : selected === i ? (
                  <span className="stone-preview">
                    <Disc owner={state.turn} />
                  </span>
                ) : HOSHI.has(i) ? (
                  <span className="hoshi-dot" aria-hidden="true" />
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="stone-controls">
        <span role="status">
          {selected === null
            ? t('selectIntersection')
            : `${t('selectedPoint')} ${Math.floor(selected / 15) + 1},${(selected % 15) + 1}`}
        </span>
        <button
          className="button primary"
          disabled={locked || selected === null || state.board[selected] !== null}
          onClick={() => {
            if (selected !== null) onMove({ row: Math.floor(selected / 15), col: selected % 15 });
          }}
        >
          {t('confirmStone')}
        </button>
      </div>
    </div>
  );
}
