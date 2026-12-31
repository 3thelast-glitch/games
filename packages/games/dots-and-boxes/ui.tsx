import { useEffect, useRef, useState } from 'react';
import { isGameOver, type Player } from '../../core/src/game.ts';
import type { BoardProps } from '../shared/ui.tsx';
import {
  horizontalEdgeIndex,
  verticalEdgeIndex,
  type DotsAndBoxesMove,
  type DotsAndBoxesState,
} from './state.ts';

function isRecentBox(state: DotsAndBoxesState, index: number) {
  if (!state.lastMove || state.boxes[index] === null) return false;
  const row = Math.floor(index / state.boxCols);
  const col = index % state.boxCols;
  const move = state.lastMove;
  if (move.orientation === 'h')
    return move.col === col && (move.row === row || move.row === row + 1);
  return move.row === row && (move.col === col || move.col === col + 1);
}

function boxSideCount(state: DotsAndBoxesState, row: number, col: number) {
  return (
    Number(state.horizontalEdges[horizontalEdgeIndex(state, row, col)] !== null) +
    Number(state.horizontalEdges[horizontalEdgeIndex(state, row + 1, col)] !== null) +
    Number(state.verticalEdges[verticalEdgeIndex(state, row, col)] !== null) +
    Number(state.verticalEdges[verticalEdgeIndex(state, row, col + 1)] !== null)
  );
}

const edgeKey = (move: DotsAndBoxesMove) => `${move.orientation}-${move.row}-${move.col}`;

interface TurnMarks {
  edges: Set<string>;
  boxes: Set<number>;
}

interface Snapshot {
  boxes: Array<Player | null>;
  horizontalEdges: Array<Player | null>;
  verticalEdges: Array<Player | null>;
}

const snapshot = (state: DotsAndBoxesState): Snapshot => ({
  boxes: [...state.boxes],
  horizontalEdges: [...state.horizontalEdges],
  verticalEdges: [...state.verticalEdges],
});

/** Edges drawn and boxes claimed between two snapshots (one completed turn). */
function diffMarks(before: Snapshot, after: DotsAndBoxesState): TurnMarks {
  const edges = new Set<string>();
  before.horizontalEdges.forEach((owner, index) => {
    if (owner === null && after.horizontalEdges[index] !== null)
      edges.add(`h-${Math.floor(index / after.boxCols)}-${index % after.boxCols}`);
  });
  before.verticalEdges.forEach((owner, index) => {
    if (owner === null && after.verticalEdges[index] !== null)
      edges.add(`v-${Math.floor(index / (after.boxCols + 1))}-${index % (after.boxCols + 1)}`);
  });
  const boxes = new Set<number>();
  before.boxes.forEach((owner, index) => {
    if (owner === null && after.boxes[index] !== null) boxes.add(index);
  });
  return { edges, boxes };
}

export function DotsAndBoxesBoard({
  state,
  disabled,
  onMove,
  t,
}: BoardProps<DotsAndBoxesState, DotsAndBoxesMove>) {
  const locked = disabled || isGameOver(state);
  const over = isGameOver(state);
  const xStep = 100 / state.boxCols;
  const yStep = 100 / state.boxRows;

  // --- Turn tracking (Claude flow spec): claims in the current turn, the
  // last move's claims, and marks for the opponent's last completed turn.
  // Derived by diffing consecutive state props, Morris-style.
  const prevRef = useRef<DotsAndBoxesState | null>(null);
  const turnStartRef = useRef<Snapshot | null>(null);
  const [turnClaims, setTurnClaims] = useState<{ player: Player; count: number }>({
    player: state.turn,
    count: 0,
  });
  const [lastMoveClaims, setLastMoveClaims] = useState(0);
  const [lastTurn, setLastTurn] = useState<TurnMarks>({ edges: new Set(), boxes: new Set() });
  const [refusalBox, setRefusalBox] = useState<number | null>(null);
  const refusalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = state;
    if (!prev) {
      turnStartRef.current = snapshot(state);
      return;
    }
    if (state.ply <= prev.ply) {
      // New game, undo or reset: restart tracking from this position.
      if (state.ply < prev.ply) {
        turnStartRef.current = snapshot(state);
        setTurnClaims({ player: state.turn, count: 0 });
        setLastMoveClaims(0);
        setLastTurn({ edges: new Set(), boxes: new Set() });
      }
      return;
    }
    const mover = prev.turn;
    let claims = 0;
    state.boxes.forEach((owner, index) => {
      if (prev.boxes[index] === null && owner !== null) claims++;
    });
    setLastMoveClaims(claims);
    if (state.turn === mover) {
      // The same turn continues: the mover claimed and goes again. Their
      // first edge of the turn also clears the previous turn's marks.
      setTurnClaims((current) => ({
        player: mover,
        count: current.player === mover ? current.count + claims : claims,
      }));
      setLastTurn((current) =>
        current.edges.size || current.boxes.size
          ? { edges: new Set(), boxes: new Set() }
          : current,
      );
    } else {
      // Handoff: the mover's turn is complete — its edges and boxes become
      // the "last turn" marks shown to the next player.
      if (turnStartRef.current) setLastTurn(diffMarks(turnStartRef.current, state));
      turnStartRef.current = snapshot(state);
      setTurnClaims({ player: state.turn, count: 0 });
    }
  }, [state]);

  useEffect(
    () => () => {
      if (refusalTimer.current) clearTimeout(refusalTimer.current);
    },
    [],
  );

  // --- Derived position facts.
  const totalBoxes = state.boxRows * state.boxCols;
  const remaining = totalBoxes - state.scores[0] - state.scores[1];
  const majority = Math.floor(totalBoxes / 2) + 1;
  const clinchedBy: Player | null = over
    ? null
    : state.scores[0] > state.scores[1] + remaining
      ? 0
      : state.scores[1] > state.scores[0] + remaining
        ? 1
        : null;
  const lastMover: Player | null = state.lastMove
    ? state.lastMove.orientation === 'h'
      ? state.horizontalEdges[horizontalEdgeIndex(state, state.lastMove.row, state.lastMove.col)]
      : state.verticalEdges[verticalEdgeIndex(state, state.lastMove.row, state.lastMove.col)]
    : null;

  const hotBoxes = new Set<number>();
  state.boxes.forEach((owner, index) => {
    if (owner !== null) return;
    const row = Math.floor(index / state.boxCols);
    const col = index % state.boxCols;
    if (boxSideCount(state, row, col) === 3) hotBoxes.add(index);
  });
  const isHotEdge = (move: DotsAndBoxesMove) => {
    const row = move.row;
    const col = move.col;
    if (move.orientation === 'h')
      return (
        (row > 0 && hotBoxes.has((row - 1) * state.boxCols + col)) ||
        (row < state.boxRows && hotBoxes.has(row * state.boxCols + col))
      );
    return (
      (col > 0 && hotBoxes.has(row * state.boxCols + (col - 1))) ||
      (col < state.boxCols && hotBoxes.has(row * state.boxCols + col))
    );
  };
  const isRefusalEdge = (move: DotsAndBoxesMove) => {
    if (refusalBox === null) return false;
    const row = Math.floor(refusalBox / state.boxCols);
    const col = refusalBox % state.boxCols;
    if (move.orientation === 'h')
      return move.col === col && (move.row === row || move.row === row + 1);
    return move.row === row && (move.col === col || move.col === col + 1);
  };

  // Recent boxes in claim order for the 45ms double-box stagger.
  const recentBoxes: number[] = [];
  state.boxes.forEach((owner, index) => {
    if (owner !== null && isRecentBox(state, index)) recentBoxes.push(index);
  });

  // --- Status lines (Claude's microcopy table).
  const viewerTurn = !disabled && !over;
  const claims = turnClaims.player === state.turn ? turnClaims.count : 0;
  let primary = '';
  let secondary = '';
  if (!over) {
    if (clinchedBy !== null) {
      primary = t(clinchedBy === lastMover ? 'dotsClinchYou' : 'dotsClinchOpponent')
        .replace('{score}', String(state.scores[clinchedBy]))
        .replace('{total}', String(totalBoxes));
    } else if (viewerTurn) {
      if (claims === 0) {
        primary = t('dotsYourTurn');
        secondary = t('dotsClaimFourth');
      } else if (claims === 1) {
        primary = t('dotsExtraTurnPrimary');
        secondary = t(lastMoveClaims === 2 ? 'dotsTwoBoxesOneLine' : 'dotsClaimedGoAgain');
      } else {
        primary =
          claims === 2 ? t('dotsSweepTwo') : t('dotsSweepSoFar').replace('{n}', String(claims));
        secondary = t('dotsClaimedGoAgain');
      }
    } else {
      // Board is locked because the opponent (or AI) is playing.
      if (claims === 0) {
        primary = t('dotsOpponentTurn');
      } else if (claims === 1) {
        primary = t('dotsOpponentExtra');
        secondary = t('dotsOpponentClaimed');
      } else {
        primary = t('dotsOpponentExtra');
        secondary =
          claims === 2
            ? t('dotsOpponentSweepTwo')
            : t('dotsOpponentSweep').replace('{n}', String(claims));
      }
    }
  }
  if (refusalBox !== null) secondary = t('dotsTapSide');

  const pillText =
    clinchedBy !== null
      ? t('dotsClinched')
      : t('dotsLeftWins')
          .replace('{left}', String(remaining))
          .replace('{target}', String(majority));

  const chainPill = (player: Player) =>
    !over && state.turn === player && claims >= 1 ? (
      <span className="dots-chain-pill">
        {claims === 1 ? t('dotsExtraTurnPill') : `${t('dotsChainPill')} ×${claims}`}
      </span>
    ) : null;

  const handleBoardClick = (event: React.MouseEvent) => {
    if (locked) return;
    if ((event.target as HTMLElement).closest('.dots-edge')) return;
    const board = boardRef.current;
    if (!board) return;
    const rect = board.getBoundingClientRect();
    const fx = ((event.clientX - rect.left) / rect.width) * state.boxCols;
    const fy = ((event.clientY - rect.top) / rect.height) * state.boxRows;
    const col = Math.floor(fx);
    const row = Math.floor(fy);
    if (row < 0 || col < 0 || row >= state.boxRows || col >= state.boxCols) return;
    const fracX = fx - col;
    const fracY = fy - row;
    if (fracX < 0.3 || fracX > 0.7 || fracY < 0.3 || fracY > 0.7) return;
    const index = row * state.boxCols + col;
    if (state.boxes[index] !== null) return;
    setRefusalBox(index);
    if (refusalTimer.current) clearTimeout(refusalTimer.current);
    refusalTimer.current = setTimeout(() => setRefusalBox(null), 2500);
  };

  const renderChip = (player: Player) => (
    <span
      className={`player-${player} dots-chip ${state.turn === player && !over ? 'active' : ''} ${clinchedBy === player ? 'clinched' : ''}`}
    >
      <i className={`dots-player-mark player-${player}`} aria-hidden="true" />
      {t(player === 0 ? 'player1' : 'player2')}:{' '}
      <strong key={state.scores[player]}>{state.scores[player]}</strong>
      {clinchedBy === player && <span className="dots-win-badge">{t('dotsWinBadge')}</span>}
      {chainPill(player)}
    </span>
  );

  return (
    <div className={`classic-game dots-boxes-game turn-${state.turn}`}>
      <div className="dots-status" id="dots-board-hint" role="status">
        <p className="dots-status-primary">{primary}</p>
        <p className="dots-status-secondary">{secondary}</p>
      </div>
      <div className="dots-scoreline" aria-label={t('dotsAndBoxesScore')}>
        {renderChip(0)}
        <span className={`dots-pill ${clinchedBy !== null ? 'clinched' : ''}`}>{pillText}</span>
        {renderChip(1)}
      </div>
      <div className="dots-board-shell">
        <div
          className="dots-board"
          dir="ltr"
          role="grid"
          aria-label={t('dotsAndBoxes')}
          aria-describedby="dots-board-hint"
          ref={boardRef}
          onClick={handleBoardClick}
        >
          {state.boxes.map((owner, index) => {
            const row = Math.floor(index / state.boxCols);
            const col = index % state.boxCols;
            const recent = owner !== null && isRecentBox(state, index);
            const stagger = recent ? recentBoxes.indexOf(index) : 0;
            return (
              <span
                key={`box-${index}`}
                className={`dots-box ${owner === null ? '' : `box-owner-${owner}`} ${recent ? 'recent-box' : ''} ${hotBoxes.has(index) ? 'hot-box' : ''} ${lastTurn.boxes.has(index) ? 'last-turn-box' : ''} ${refusalBox === index ? 'refusal-box' : ''}`}
                style={{
                  left: `${col * xStep}%`,
                  top: `${row * yStep}%`,
                  width: `${xStep}%`,
                  height: `${yStep}%`,
                }}
                {...(owner !== null
                  ? { role: 'img', 'aria-label': t(owner === 0 ? 'player1' : 'player2') }
                  : { 'aria-hidden': true })}
              >
                {owner !== null && (
                  <span
                    className={`dots-owner-mark mark-${owner === 0 ? 'diamond' : 'ring'}`}
                    aria-hidden="true"
                    style={recent && stagger > 0 ? { animationDelay: '45ms' } : undefined}
                  />
                )}
              </span>
            );
          })}

          {Array.from({ length: (state.boxRows + 1) * state.boxCols }, (_, index) => {
            const row = Math.floor(index / state.boxCols);
            const col = index % state.boxCols;
            const owner = state.horizontalEdges[horizontalEdgeIndex(state, row, col)];
            const move: DotsAndBoxesMove = { orientation: 'h', row, col };
            const last =
              state.lastMove?.orientation === 'h' &&
              state.lastMove.row === row &&
              state.lastMove.col === col;
            return (
              <button
                key={`h-${row}-${col}`}
                type="button"
                className={`dots-edge horizontal ${owner === null ? 'available' : `edge-owner-${owner}`} ${last ? 'last-edge' : ''} ${owner === null && isHotEdge(move) ? 'hot-edge' : ''} ${lastTurn.edges.has(edgeKey(move)) ? 'last-turn-edge' : ''} ${owner === null && isRefusalEdge(move) ? 'refusal-pulse' : ''}`}
                style={{
                  left: `calc(${col * xStep}% + 16px)`,
                  top: `${row * yStep}%`,
                  width: `calc(${xStep}% - 32px)`,
                }}
                disabled={locked || owner !== null}
                tabIndex={locked || owner !== null ? -1 : 0}
                aria-current={last ? 'true' : undefined}
                aria-label={
                  owner === null
                    ? `${t('drawHorizontalEdge')} ${row + 1},${col + 1}`
                    : `${t(owner === 0 ? 'player1' : 'player2')} · ${row + 1},${col + 1}`
                }
                onClick={() => onMove({ orientation: 'h', row, col })}
              />
            );
          })}

          {Array.from({ length: state.boxRows * (state.boxCols + 1) }, (_, index) => {
            const row = Math.floor(index / (state.boxCols + 1));
            const col = index % (state.boxCols + 1);
            const owner = state.verticalEdges[verticalEdgeIndex(state, row, col)];
            const move: DotsAndBoxesMove = { orientation: 'v', row, col };
            const last =
              state.lastMove?.orientation === 'v' &&
              state.lastMove.row === row &&
              state.lastMove.col === col;
            return (
              <button
                key={`v-${row}-${col}`}
                type="button"
                className={`dots-edge vertical ${owner === null ? 'available' : `edge-owner-${owner}`} ${last ? 'last-edge' : ''} ${owner === null && isHotEdge(move) ? 'hot-edge' : ''} ${lastTurn.edges.has(edgeKey(move)) ? 'last-turn-edge' : ''} ${owner === null && isRefusalEdge(move) ? 'refusal-pulse' : ''}`}
                style={{
                  left: `${col * xStep}%`,
                  top: `calc(${row * yStep}% + 16px)`,
                  height: `calc(${yStep}% - 32px)`,
                }}
                disabled={locked || owner !== null}
                tabIndex={locked || owner !== null ? -1 : 0}
                aria-current={last ? 'true' : undefined}
                aria-label={
                  owner === null
                    ? `${t('drawVerticalEdge')} ${row + 1},${col + 1}`
                    : `${t(owner === 0 ? 'player1' : 'player2')} · ${row + 1},${col + 1}`
                }
                onClick={() => onMove({ orientation: 'v', row, col })}
              />
            );
          })}

          {Array.from({ length: (state.boxRows + 1) * (state.boxCols + 1) }, (_, index) => {
            const row = Math.floor(index / (state.boxCols + 1));
            const col = index % (state.boxCols + 1);
            return (
              <span
                key={`dot-${row}-${col}`}
                className="dots-dot"
                style={{ left: `${col * xStep}%`, top: `${row * yStep}%` }}
                aria-hidden="true"
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
