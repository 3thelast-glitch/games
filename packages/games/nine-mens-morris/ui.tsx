import { useEffect, useRef, useState } from 'react';
import { isGameOver, opponent, type Player } from '../../core/src/game.ts';
import type { BoardProps } from '../shared/ui.tsx';
import type { Cell } from '../shared/lines.ts';
import { inMill, morrisCount, morrisLegalMoves } from './rules.ts';
import {
  MORRIS_EDGES,
  MORRIS_MILLS,
  MORRIS_POINTS,
  type MorrisState,
  type MorrisMove,
} from './state.ts';

const FILES = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
const adjacent = (a: number, b: number) =>
  MORRIS_EDGES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

/** Would placing/moving `owner`'s piece onto `to` complete a mill there? */
function completesMill(board: Cell[], from: number | null, to: number, owner: Player): boolean {
  const copy = [...board];
  if (from !== null) copy[from] = null;
  copy[to] = owner;
  return MORRIS_MILLS.some(
    (line) => line.includes(to) && line.every((i) => copy[i] === owner),
  );
}

function MorrisPiece({ owner, mill }: { owner: 0 | 1; mill: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mr-piece mr-${owner === 0 ? 'navy' : 'ivory'}${mill ? ' mr-mill' : ''}`}
    >
      {mill && <span className={`mr-pin mr-pin-${owner === 0 ? 'gold' : 'bronze'}`} />}
    </span>
  );
}

interface Marks {
  from: number | null;
  to: number | null;
  capturedAt: number | null;
}

export function MorrisBoard({ state, disabled, onMove, t }: BoardProps<MorrisState, MorrisMove>) {
  const [selected, setSelected] = useState<number | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [flashMill, setFlashMill] = useState<number[] | null>(null);
  const [pulsing, setPulsing] = useState(false);
  const [marks, setMarks] = useState<Marks>({ from: null, to: null, capturedAt: null });
  const prevBoard = useRef<Cell[] | null>(null);
  const refusalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Last-move marks from board diffing: origin ghost, destination halo, and
  // the captured point — kept until the next action replaces them.
  useEffect(() => {
    const prev = prevBoard.current;
    prevBoard.current = state.board;
    setSelected(null);
    if (!prev) return;
    const mover = state.capturing ? state.turn : opponent(state.turn);
    const diff: Marks = { from: null, to: null, capturedAt: null };
    for (let i = 0; i < 24; i++) {
      if (prev[i] === mover && state.board[i] === null) diff.from = i;
      if (prev[i] === null && state.board[i] === mover) diff.to = i;
      if (prev[i] === opponent(mover) && state.board[i] === null) diff.capturedAt = i;
    }
    setMarks((old) =>
      diff.capturedAt !== null && diff.to === null
        ? { from: old.from, to: old.to, capturedAt: diff.capturedAt }
        : diff,
    );
  }, [state]);

  const locked = disabled || isGameOver(state),
    moves = morrisLegalMoves(state);
  const phase: 'place' | 'move' | 'fly' | 'capture' = state.capturing
    ? 'capture'
    : state.remaining[state.turn] > 0
      ? 'place'
      : morrisCount(state, state.turn) === 3
        ? 'fly'
        : 'move';
  const targets =
    selected === null
      ? []
      : moves.flatMap((m) => (m.kind === 'move' && m.from === selected ? [m.to] : []));
  const movableFrom = new Set(moves.flatMap((m) => (m.kind === 'move' ? [m.from] : [])));
  const captureSet = new Set(
    state.capturing ? moves.flatMap((m) => (m.kind === 'capture' ? [m.at] : [])) : [],
  );
  const enemyPieces = state.board.flatMap((c, i) => (c === opponent(state.turn) ? [i] : []));
  const protectedEnemies = new Set(
    state.capturing ? enemyPieces.filter((i) => !captureSet.has(i) && inMill(state, i)) : [],
  );
  const allInMills =
    state.capturing && enemyPieces.length > 0 && captureSet.size === enemyPieces.length;

  const showRefusal = (key: string) => {
    setRefusal(key);
    if (refusalTimer.current) clearTimeout(refusalTimer.current);
    refusalTimer.current = setTimeout(() => setRefusal(null), 2500);
  };
  const pulseTargets = () => {
    setPulsing(true);
    if (pulseTimer.current) clearTimeout(pulseTimer.current);
    pulseTimer.current = setTimeout(() => setPulsing(false), 650);
  };
  const flashProtected = (at: number) => {
    const line = MORRIS_MILLS.find(
      (l) => l.includes(at) && l.every((i) => state.board[i] === opponent(state.turn)),
    );
    if (!line) return;
    setFlashMill(line);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashMill(null), 900);
  };

  const handlePoint = (i: number) => {
    if (locked) return;
    const owner = state.board[i];
    if (state.capturing) {
      // Capture-pending locks the board: only legal targets respond with an
      // action; every other tap answers with a reason (Claude P0).
      if (captureSet.has(i)) {
        onMove({ kind: 'capture', at: i });
        return;
      }
      if (owner === state.turn) {
        pulseTargets();
        showRefusal('mrCaptureSub');
      } else if (owner !== null) {
        flashProtected(i);
        showRefusal('mrProtected');
      } else pulseTargets();
      return;
    }
    if (phase === 'place') {
      if (owner === null) {
        onMove({ kind: 'place', to: i });
        return;
      }
      showRefusal(owner === state.turn ? 'mrTooEarly' : 'mrOccupied');
      return;
    }
    if (selected === null) {
      if (owner === state.turn) {
        if (movableFrom.has(i)) setSelected(i);
        else showRefusal('mrBlocked');
      } else if (owner !== null) showRefusal('mrEnemyPiece');
      return;
    }
    if (i === selected) {
      setSelected(null);
      return;
    }
    if (targets.includes(i)) {
      onMove({ kind: 'move', from: selected, to: i });
      return;
    }
    if (owner === state.turn) {
      if (movableFrom.has(i)) setSelected(i);
      else showRefusal('mrBlocked');
      return;
    }
    if (owner !== null) return; // opponent's piece: keep the selection, no penalty
    showRefusal('mrNoLine');
  };

  const primaryKey =
    phase === 'capture' ? 'mrCapture' : phase === 'place' ? 'mrPlace' : phase === 'fly' ? 'mrFly' : 'mrMove';
  const secondaryKey =
    refusal ??
    (phase === 'capture'
      ? allInMills
        ? 'mrAllInMills'
        : 'morrisCaptureHint'
      : phase === 'place'
        ? 'mrPlaceSub'
        : phase === 'fly'
          ? 'mrFlySub'
          : 'mrMoveSub');

  const living = (o: Player) => morrisCount(state, o) + state.remaining[o];
  const strip = (owner: 0 | 1, label: string) => {
    const foe = opponent(owner);
    const capturedBy = 9 - living(foe);
    return (
      <div className="mr-strip">
        <span className="mr-who">
          <span className={`mr-dot mr-${owner === 0 ? 'navy' : 'ivory'}`} />
          {label}
        </span>
        {state.remaining[owner] > 0 && (
          <span className="mr-reserve" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) =>
              i < state.remaining[owner] ? (
                <span key={i} className={`mr-mini mr-${owner === 0 ? 'navy' : 'ivory'}`} />
              ) : (
                <span key={i} className="mr-slot" />
              ),
            )}
          </span>
        )}
        <span className="mr-tray" aria-hidden="true">
          {Array.from({ length: capturedBy }, (_, i) => (
            <span key={i} className={`mr-mini mr-cap mr-${foe === 0 ? 'navy' : 'ivory'}`} />
          ))}
        </span>
        {state.remaining.every((n) => n === 0) && morrisCount(state, owner) === 3 && (
          <span className="mr-fly-badge">{t('mrFlyBadge')}</span>
        )}
        {living(owner) > living(foe) && (
          <span className="mr-badge" dir="ltr">
            +{living(owner) - living(foe)}
          </span>
        )}
      </div>
    );
  };

  const rail = (line: number[], cls: string, key: string) => (
    <line
      key={key}
      x1={MORRIS_POINTS[line[0]][0]}
      y1={MORRIS_POINTS[line[0]][1]}
      x2={MORRIS_POINTS[line[2]][0]}
      y2={MORRIS_POINTS[line[2]][1]}
      className={cls}
    />
  );

  return (
    <div className="classic-game morris-game">
      <div className={`mr-bar mr-bar-${phase}`} role="status">
        <span className="mr-bar-main">
          {phase === 'capture' && (
            <span className="mr-steps" aria-hidden="true">
              <i className="done" />
              <i className="now" />
            </span>
          )}
          {t(primaryKey)}
        </span>
        <span className="mr-bar-sub">{t(secondaryKey)}</span>
      </div>
      {strip(1, t('player2'))}
      <div className="mr-frame">
        <div className="mr-gridwrap">
          <div
            className={`mr-board morris-board${pulsing ? ' mr-pulsing' : ''}`}
            dir="ltr"
            aria-label={t('nineMensMorris')}
          >
            <svg className="mr-under" viewBox="-0.5 -0.5 7 7" aria-hidden="true">
              <g transform="translate(0 0.018)">
                {MORRIS_EDGES.map(([a, b], i) => (
                  <line
                    key={i}
                    x1={MORRIS_POINTS[a][0]}
                    y1={MORRIS_POINTS[a][1]}
                    x2={MORRIS_POINTS[b][0]}
                    y2={MORRIS_POINTS[b][1]}
                    className="mr-groove"
                  />
                ))}
              </g>
              {MORRIS_EDGES.map(([a, b], i) => (
                <line
                  key={i}
                  x1={MORRIS_POINTS[a][0]}
                  y1={MORRIS_POINTS[a][1]}
                  x2={MORRIS_POINTS[b][0]}
                  y2={MORRIS_POINTS[b][1]}
                  className="mr-inlay"
                />
              ))}
              {MORRIS_POINTS.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={0.115} className="mr-well" />
              ))}
            </svg>
            <svg className="mr-rails" viewBox="-0.5 -0.5 7 7" aria-hidden="true">
              {MORRIS_MILLS.filter((line) =>
                line.every((i) => state.board[i] !== null && state.board[i] === state.board[line[0]]),
              ).map((line, i) => (
                <g key={i}>
                  {rail(line, 'mr-rail-glow', `g${i}`)}
                  {rail(line, 'mr-rail-core', `c${i}`)}
                </g>
              ))}
              {flashMill && rail(flashMill, 'mr-rail-flash', 'flash')}
              {marks.from !== null && (
                <circle
                  cx={MORRIS_POINTS[marks.from][0]}
                  cy={MORRIS_POINTS[marks.from][1]}
                  r={0.14}
                  className="mr-ghost-ring"
                />
              )}
              {marks.capturedAt !== null && (
                <circle
                  cx={MORRIS_POINTS[marks.capturedAt][0]}
                  cy={MORRIS_POINTS[marks.capturedAt][1]}
                  r={0.16}
                  className="mr-cap-ring"
                />
              )}
            </svg>
            {MORRIS_POINTS.map(([x, y], i) => {
              const owner = state.board[i];
              const isTarget = targets.includes(i),
                isCaptureTarget = captureSet.has(i);
              const millForming =
                owner === null &&
                !state.capturing &&
                ((selected !== null && isTarget && completesMill(state.board, selected, i, state.turn)) ||
                  (phase === 'place' && completesMill(state.board, null, i, state.turn)));
              const flyOnly = isTarget && phase === 'fly' && selected !== null && !adjacent(selected, i);
              return (
                <button
                  key={i}
                  className={`mr-point morris-point ${selected === i ? 'mr-selected' : ''} ${protectedEnemies.has(i) ? 'mr-dim-protected' : ''} ${state.capturing && owner === state.turn ? 'mr-dim-own' : ''} ${marks.to === i && owner !== null ? 'mr-last-to' : ''} ${marks.to === i && owner !== null ? 'mr-halo' : ''}`}
                  style={{ left: `${((x + 0.5) / 7) * 100}%`, top: `${((y + 0.5) / 7) * 100}%` }}
                  aria-label={`${t(owner === null ? 'emptyCell' : owner === 0 ? 'player1' : 'player2')} ${i + 1}`}
                  aria-pressed={selected === i}
                  disabled={locked}
                  onClick={() => handlePoint(i)}
                >
                  {owner !== null && <MorrisPiece owner={owner} mill={inMill(state, i)} />}
                  {isCaptureTarget && (
                    <span className="mr-reticle">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                  {!isCaptureTarget && millForming && <span className="mr-mill-ring" />}
                  {!isCaptureTarget && isTarget && !millForming &&
                    (flyOnly ? <span className="mr-fly-ring" /> : <span className="mr-dot-target" />)}
                </button>
              );
            })}
          </div>
          <span className="mr-coords mr-coords-ranks" aria-hidden="true">
            {[7, 6, 5, 4, 3, 2, 1].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </span>
          <span className="mr-coords mr-coords-files" aria-hidden="true">
            {FILES.map((n) => (
              <span key={n}>{n}</span>
            ))}
          </span>
        </div>
      </div>
      {strip(0, t('player1'))}
    </div>
  );
}
