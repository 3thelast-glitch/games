import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  DIRECTIONS,
  HEXES,
  addHex,
  fromKey,
  hexKey,
  onBoard,
  type Hex,
  type AbaloneState,
  type AbaloneMove,
} from './state.ts';
import { applyAbalone, validateAbalone } from './rules.ts';
import {
  analyzePosMove,
  ejectableTargets,
  moveInfos,
  toPos,
  type MoveInfo,
} from './tactics.ts';

const opponentOf = (p: 0 | 1): 0 | 1 => (p === 0 ? 1 : 0);
const CHEVRON_ROTATION = [0, 60, 120, 180, 240, 300];

export interface AbaloneBoardProps {
  state: AbaloneState;
  disabled: boolean;
  onMove: (move: AbaloneMove) => void;
  t: (key: string) => string;
}
export const hexPosition = ([q, r]: Hex) => ({
  x: 240 + (q + r / 2) * 46,
  y: 222 + r * 39.837,
});
const directionLabels = ['→', '↘', '↙', '←', '↖', '↗'];
const sameCell = (a: Hex, b: Hex) => a[0] === b[0] && a[1] === b[1];
const position = (p: Hex): CSSProperties => {
  const { x, y } = hexPosition(p);
  return { left: `${(x / 480) * 100}%`, top: `${(y / 444) * 100}%` };
};

/** Static board artwork paths (Direction A), computed once at module load. */
const HAIRLINES = (() => {
  const segments: string[] = [];
  for (const p of HEXES)
    for (const dir of [0, 1, 2]) {
      const n = addHex(p, DIRECTIONS[dir]);
      if (!onBoard(n)) continue;
      const a = hexPosition(p),
        b = hexPosition(n);
      segments.push(`M${a.x} ${a.y}L${b.x} ${b.y}`);
    }
  return segments.join('');
})();

interface DirectionOption {
  direction: number;
  info: MoveInfo;
  anchor: Hex;
}

interface Denial {
  direction: number;
  anchor: Hex;
  text: string;
}

/** Landing cells of a move (own + pushed destinations, incl. off-board). */
function landingCells(state: AbaloneState, move: AbaloneMove): Hex[] {
  return applyAbalone(state, move).lastMove.map((s) => s.to);
}

function computeOptions(state: AbaloneState, selected: Hex[]): DirectionOption[] {
  if (!selected.length) return [];
  const pos = toPos(state);
  const raw: { direction: number; info: MoveInfo; cells: Hex[] }[] = [];
  for (let direction = 0; direction < 6; direction++) {
    const move = { marbles: selected, direction };
    if (!validateAbalone(state, move).ok) continue;
    raw.push({ direction, info: analyzePosMove(pos, move), cells: landingCells(state, move) });
  }
  return raw.map((entry) => {
    // Claude's anchor rule: every direction has exactly one landing cell
    // no other legal direction uses; the badge sits on that cell.
    const others = new Set(
      raw.filter((r) => r.direction !== entry.direction).flatMap((r) => r.cells.map(hexKey)),
    );
    const unique = entry.cells.find((c) => !others.has(hexKey(c)));
    const front = entry.cells[entry.cells.length - 1];
    return { direction: entry.direction, info: entry.info, anchor: unique ?? front };
  });
}

/**
 * Faded denial badges for push-related refusals (Claude's precedence:
 * 3-enemy-line > single-marble > not-stronger (with the add-one fix when
 * it applies) > own-marble-behind; own-marble-off-board separately).
 */
function computeDenials(
  state: AbaloneState,
  selected: Hex[],
  t: (key: string) => string,
): Denial[] {
  if (!selected.length) return [];
  const out: Denial[] = [];
  const selectedKeys = new Set(selected.map(hexKey));
  for (let direction = 0; direction < 6; direction++) {
    const move = { marbles: selected, direction };
    const verdict = validateAbalone(state, move);
    if (verdict.ok) continue;
    const dir = DIRECTIONS[direction];
    const dests = selected.map((m) => addHex(m, dir));
    const inline =
      selected.length === 1 ||
      dests.filter((d) => selectedKeys.has(hexKey(d))).length === selected.length - 1;
    let text: string | null = null;
    if (verdict.code === 'own-piece-off-board') text = t('abRefOwnOff');
    else if (verdict.code === 'sidestep-blocked') {
      text = dests.some((d) => state.board[hexKey(d)] && state.board[hexKey(d)]!.owner !== state.turn)
        ? t('abRefSideEnemy')
        : t('abRefSideBlocked');
      // Never anchor a denial badge on an own marble: that cell must
      // stay tappable for extending the selection.
      if (dests.every((d) => state.board[hexKey(d)]?.owner === state.turn)) continue;
    } else if (verdict.code === 'push-blocked') {
      // An own marble directly ahead is selection-extension territory,
      // not a push denial; the denial is only for an enemy chain backed
      // by an own marble.
      const front = dests.find((d) => !selectedKeys.has(hexKey(d)))!;
      if (state.board[hexKey(front)]?.owner === state.turn) continue;
      text = t('abRefBackedOwn');
    }
    else if (verdict.code === 'insufficient-strength' && inline) {
      const front = dests.find((d) => !selectedKeys.has(hexKey(d)))!;
      let enemies = 0,
        point = front;
      while (onBoard(point) && state.board[hexKey(point)]?.owner === opponentOf(state.turn)) {
        enemies++;
        point = addHex(point, dir);
      }
      const own = selected.length;
      const fill = (text: string) =>
        text.replace('{own}', String(own)).replace('{foe}', String(enemies));
      if (enemies >= 3) text = t('abRefEnemyLine');
      else if (own === 1) text = t('abRefSinglePush');
      else {
        // Would one more own marble directly behind the line fix it?
        const rear = selected
          .map((m) => addHex(m, DIRECTIONS[(direction + 3) % 6]))
          .find((c) => !selectedKeys.has(hexKey(c)));
        const fixable =
          rear !== undefined &&
          onBoard(rear) &&
          state.board[hexKey(rear)]?.owner === state.turn &&
          own + 1 > enemies;
        text = fill(t(fixable ? 'abRefNotStrongerFix' : 'abRefNotStronger'));
      }
    }
    if (text) {
      const anchor = inline
        ? (dests.find((d) => !selectedKeys.has(hexKey(d))) ?? dests[0])
        : (dests.find((d) => state.board[hexKey(d)]?.owner !== state.turn) ?? dests[0]);
      out.push({ direction, anchor, text });
    }
  }
  return out;
}

/** Cells that would extend the current selection along its line. */
function extendableCells(state: AbaloneState, selected: Hex[]): Set<string> {
  const out = new Set<string>();
  if (!selected.length || selected.length >= 3) return out;
  const candidates: Hex[] = [];
  if (selected.length === 1) {
    for (const d of DIRECTIONS) candidates.push(addHex(selected[0], d));
  } else {
    const [a, b] = selected;
    candidates.push(addHex(a, [a[0] - b[0], a[1] - b[1]] as unknown as Hex));
    candidates.push(addHex(b, [b[0] - a[0], b[1] - a[1]] as unknown as Hex));
  }
  for (const c of candidates)
    if (onBoard(c) && state.board[hexKey(c)]?.owner === state.turn && !selected.some((s) => sameCell(s, c)))
      out.add(hexKey(c));
  return out;
}

export function AbaloneBoard({ state, disabled, onMove, t }: AbaloneBoardProps) {
  const [selected, setSelected] = useState<Hex[]>([]);
  const [notice, setNotice] = useState<{ text: string; kind: 'refusal' | 'note' } | null>(null);
  const [previewDir, setPreviewDir] = useState<number | null>(null);
  const [pulseDirs, setPulseDirs] = useState<number[]>([]);
  const [ejectFlash, setEjectFlash] = useState(false);

  useEffect(() => {
    setSelected([]);
    setPreviewDir(null);
    setNotice(null);
    if (state.lastMove.some((m) => m.ejected)) {
      setEjectFlash(true);
      const id = setTimeout(() => setEjectFlash(false), 1200);
      return () => clearTimeout(id);
    }
    setEjectFlash(false);
  }, [state.ply]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    if (!pulseDirs.length) return;
    const id = setTimeout(() => setPulseDirs([]), 650);
    return () => clearTimeout(id);
  }, [pulseDirs]);

  const refuse = (text: string) => setNotice({ text, kind: 'refusal' });
  const gameOver = state.winner !== null || state.drawReason !== null;

  const options = useMemo(
    () => (disabled || gameOver ? [] : computeOptions(state, selected)),
    [state, selected, disabled, gameOver],
  );
  const denials = useMemo(
    () => (disabled || gameOver ? [] : computeDenials(state, selected, t)),
    [state, selected, disabled, gameOver, t],
  );
  const extendable = useMemo(() => extendableCells(state, selected), [state, selected]);
  const threats = useMemo(() => {
    if (gameOver) return new Set<string>();
    return ejectableTargets(toPos(state), opponentOf(state.turn));
  }, [state, gameOver]);

  const tapMarble = (point: Hex) => {
    if (disabled || gameOver) return;
    if (state.board[hexKey(point)]?.owner !== state.turn) return;
    const at = selected.findIndex((s) => sameCell(s, point));
    if (at >= 0) {
      // Tapping an end removes it; the middle is refused (Claude).
      const sorted = sortAlongLine(selected);
      const isEnd =
        sameCell(sorted[0], point) || sameCell(sorted[sorted.length - 1], point);
      if (selected.length > 1 && !isEnd) return refuse(t('abRefMiddle'));
      setSelected(selected.filter((s) => !sameCell(s, point)));
      return;
    }
    if (selected.length >= 3) return refuse(t('abRefTooMany'));
    if (!selected.length) return setSelected([point]);
    // Try to grow the line (tapping a marble 2 away fills the middle).
    const grown = growSelection(selected, point, state);
    if (grown.ok) return setSelected(grown.cells);
    refuse(t(grown.reason));
  };

  const tapCell = (point: Hex) => {
    if (disabled || gameOver) return;
    if (!selected.length) return refuse(t('abRefEmpty'));
    const hits = options.filter((o) =>
      landingCells(state, { marbles: selected, direction: o.direction }).some((c) =>
        sameCell(c, point),
      ),
    );
    if (hits.length >= 2) {
      // A broadside cell shared by two directions commits nothing.
      setPulseDirs(hits.map((h) => h.direction));
      return refuse(t('abRefWhichWay'));
    }
    if (hits.length === 1) return commit(hits[0].direction);
    refuse(t('abRefUseArrow'));
  };

  const commit = (direction: number) => {
    setPreviewDir(null);
    onMove({ marbles: selected, direction });
  };

  const preview = previewDir !== null ? options.find((o) => o.direction === previewDir) : undefined;
  const previewSteps = preview
    ? applyAbalone(state, { marbles: selected, direction: preview.direction }).lastMove
    : [];

  // ---- status model (Claude's priority order) ----
  const mover = opponentOf(state.turn);
  const lastEjected = state.lastMove.some((m) => m.ejected);
  const lastPushed = state.lastMove.filter((m) => m.marble.owner === state.turn).length;
  let statusText: string;
  let statusKind: 'neutral' | 'sumito' | 'eject' | 'refusal' | 'preview' = 'neutral';
  if (notice) {
    statusText = notice.text;
    statusKind = notice.kind === 'refusal' ? 'refusal' : 'neutral';
  } else if (gameOver) {
    statusText = t('abRefOver');
  } else if (preview) {
    const info = preview.info;
    statusText = info.next.winner === state.turn
      ? t('abPreviewWin')
      : info.ejected
        ? t('abPreviewEject')
            .replace('{own}', String(info.groupSize))
            .replace('{foe}', String(info.pushed))
        : info.pushed === 1
          ? t('abPreviewPush1')
              .replace('{own}', String(info.groupSize))
              .replace('{foe}', '1')
          : info.pushed === 2
            ? t('abPreviewPush2')
                .replace('{own}', String(info.groupSize))
                .replace('{foe}', '2')
            : info.kind === 'broadside'
              ? t('abPreviewBroadside')
              : t('abPreviewMove');
    statusKind = 'preview';
  } else if (ejectFlash && lastEjected) {
    statusText = t('abEjectedOpponent').replace('{n}', String(state.captured[mover]));
    statusKind = 'eject';
  } else if (state.captured[state.turn] === 5 && state.captured[mover] === 5) {
    statusText = t('abOneAwayBoth');
    statusKind = 'sumito';
  } else if (state.captured[state.turn] === 5) {
    statusText = t('abOneAwayYou');
    statusKind = 'sumito';
  } else if (state.captured[mover] === 5) {
    statusText = t('abOneAwayOpponent');
    statusKind = 'sumito';
  } else if (threats.size > 0) {
    statusText = t('abThreat').replace('{n}', String(threats.size));
  } else if (lastEjected) {
    statusText = t('abEjectedOpponent').replace('{n}', String(state.captured[mover]));
  } else if (lastPushed === 1) {
    statusText = t('abOpponentPushed1');
  } else if (lastPushed >= 2) {
    statusText = t('abOpponentPushed2');
  } else if (!selected.length && !disabled) {
    const pushing = moveInfosAvailable(state);
    if (pushing) {
      statusText = t('abPushAvailable')
        .replace('{own}', String(pushing.groupSize))
        .replace('{foe}', String(pushing.pushed));
      statusKind = 'sumito';
    } else statusText = t('abYourTurn');
  } else if (selected.length && extendable.size > 0 && selected.length < 3) {
    statusText = t('abExtend');
  } else if (selected.length) {
    statusText = t('abTapArrow');
  } else {
    statusText = t('abOpponentTurn');
  }
  const scoreLine = `${t('player1')}: ${t('abEjectedLabel').replace('{n}', String(state.captured[0]))} · ${t('player2')}: ${t('abEjectedLabel').replace('{n}', String(state.captured[1]))}`;

  const strip = (owner: 0 | 1) => (
    <div className={`ab-strip o${owner} ${state.turn === owner ? 'active' : ''}`} dir="auto">
      <span className="ab-strip-name">{t(owner === 0 ? 'player1' : 'player2')}</span>
      <span className="ab-tray" aria-label={t('abEjectedLabel').replace('{n}', String(state.captured[owner]))}>
        {Array.from({ length: 6 }, (_, i) => (
          <span
            key={i}
            className={`ab-slot ${i < state.captured[owner] ? 'filled' : ''} ${
              state.captured[owner] === 5 && i === 5 ? 'clinch' : ''
            } ${preview?.info.ejected && state.turn === owner && i === state.captured[owner] ? 'preview-pulse' : ''}`}
          />
        ))}
      </span>
      {state.captured[owner] === 5 && <span className="ab-clinch-badge">1</span>}
    </div>
  );

  const sortedSelected = sortAlongLine(selected);

  return (
    <div className="abalone-game">
      {strip(1)}
      <div className={`ab-status ${statusKind}`} role="status">
        <p className="ab-status-primary">{statusText}</p>
        <p className="ab-status-secondary">{scoreLine}</p>
      </div>
      <div className="hex-board" dir="ltr" aria-label={t('abalone')}>
        <svg className="board-base" viewBox="0 0 480 444" aria-hidden="true">
          <defs>
            <linearGradient id="abPlatform" x1="0" y1="0" x2="0.7" y2="1">
              <stop stopColor="#262B33" />
              <stop offset="1" stopColor="#1D2128" />
            </linearGradient>
          </defs>
          {/* titanium rim */}
          <polygon
            points="131,16 349,16 466,222 349,428 131,428 14,222"
            fill="#2B303A"
            stroke="#5A6373"
            strokeWidth="1.5"
          />
          <polygon
            points="131,16 349,16 466,222 349,428 131,428 14,222"
            fill="none"
            stroke="#14171C"
            strokeWidth="1"
            transform="translate(1.5 2)"
            opacity="0.7"
          />
          {/* recessed ejection moat */}
          <polygon
            points="138,27 342,27 453,222 342,417 138,417 27,222"
            fill="#101318"
            stroke="#343B47"
            strokeWidth="1"
          />
          {lastEjected && (
            <polygon
              key={state.ply}
              className="ab-moat-flash"
              points="138,27 342,27 453,222 342,417 138,417 27,222"
              fill="none"
              stroke="#E85D4A"
              strokeWidth="2.5"
            />
          )}
          {/* raised slate platform */}
          <polygon
            points="146,38 334,38 441,222 334,406 146,406 39,222"
            fill="url(#abPlatform)"
            stroke="#3F4754"
            strokeWidth="1.5"
          />
          {/* milled hex-axis hairlines */}
          <path d={HAIRLINES} stroke="#171A20" strokeWidth="3" fill="none" opacity="0.85" />
          <path
            d={HAIRLINES}
            stroke="#353C48"
            strokeWidth="1"
            fill="none"
            transform="translate(0.8 0.8)"
            opacity="0.8"
          />
          {/* conical pits: chamfer ring + deep floor */}
          {HEXES.map((p) => {
            const { x, y } = hexPosition(p);
            return (
              <g key={hexKey(p)}>
                <circle cx={x} cy={y} r="17.9" fill="#1A1E24" stroke="#3A424F" strokeWidth="1" />
                <circle cx={x} cy={y} r="14.7" fill="#111419" />
              </g>
            );
          })}
          {/* selection spine (machined amber rail) */}
          {sortedSelected.length >= 2 && (
            <polyline
              points={sortedSelected
                .map((p) => {
                  const { x, y } = hexPosition(p);
                  return `${x},${y}`;
                })
                .join(' ')}
              fill="none"
              stroke="rgba(245,184,65,.42)"
              strokeWidth="9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {sortedSelected.length === 1 &&
            (() => {
              const { x, y } = hexPosition(sortedSelected[0]);
              return <circle cx={x} cy={y} r="13" fill="rgba(245,184,65,.42)" />;
            })()}
        </svg>

        {/* last-move marks */}
        {state.lastMove.map((m, i) => {
          const marks = [];
          if (state.board[hexKey(m.from)]?.id !== m.marble.id)
            marks.push(
              <span key={`f${i}`} className="ab-mark from" style={position(m.from)} aria-hidden="true" />,
            );
          if (onBoard(m.to))
            marks.push(
              <span key={`t${i}`} className="ab-mark to" style={position(m.to)} aria-hidden="true" />,
            );
          return marks;
        })}

        {/* empty-cell tap layer */}
        {HEXES.filter((p) => !state.board[hexKey(p)]).map((p) => (
          <button
            key={hexKey(p)}
            className="ab-pit"
            style={position(p)}
            disabled={disabled || gameOver}
            onClick={() => tapCell(p)}
            aria-label={hexKey(p)}
            tabIndex={-1}
          />
        ))}

        {/* marbles */}
        {Object.entries(state.board).map(([key, marble]) => {
          const p = fromKey(key),
            index = selected.findIndex((s) => hexKey(s) === key);
          return (
            <button
              key={marble.id}
              className={`marble ${marble.owner === 0 ? 'black' : 'white'} ${index >= 0 ? 'selected' : ''} ${
                extendable.has(key) ? 'extendable' : ''
              } ${threats.has(marble.id) && marble.owner === state.turn ? 'threatened' : ''}`}
              style={position(p)}
              disabled={disabled || marble.owner !== state.turn}
              onClick={() => tapMarble(p)}
              aria-label={`${t(marble.owner === 0 ? 'player1' : 'player2')} ${key}`}
              aria-pressed={index >= 0}
            />
          );
        })}

        {/* preview ghosts */}
        {previewSteps.map((m, i) => (
          <span
            key={`g${i}`}
            className={`ab-ghost ${m.marble.owner === 0 ? 'black' : 'white'} ${m.ejected ? 'ejected' : ''}`}
            style={position(m.to)}
            aria-hidden="true"
          />
        ))}

        {/* direction badges on each legal direction's unique anchor cell */}
        {options.map((option) => (
          <button
            key={option.direction}
            className={`ab-badge ${option.info.ejected || option.info.pushed ? 'push' : 'free'} ${
              pulseDirs.includes(option.direction) ? 'pulse' : ''
            }`}
            style={position(option.anchor)}
            onClick={() => commit(option.direction)}
            onPointerDown={() => setPreviewDir(option.direction)}
            onPointerLeave={() => setPreviewDir(null)}
            aria-label={`${t('turn')} ${directionLabels[option.direction]}`}
          >
            <span
              className="ab-badge-chevron"
              style={{ transform: `rotate(${CHEVRON_ROTATION[option.direction]}deg)` }}
            >
              ➤
            </span>
            {option.info.pushed > 0 && (
              <span className="ab-badge-strength">
                {option.info.groupSize}:{option.info.pushed}
                {option.info.ejected ? ' +1' : ''}
              </span>
            )}
          </button>
        ))}

        {/* faded denial badges (tap = the refusal reason) */}
        {denials.map((denial) => (
          <button
            key={`d${denial.direction}`}
            className="ab-badge denial"
            style={position(denial.anchor)}
            onClick={() => refuse(denial.text)}
            aria-label={`${t('turn')} ${directionLabels[denial.direction]}`}
          >
            <span
              className="ab-badge-chevron"
              style={{ transform: `rotate(${CHEVRON_ROTATION[denial.direction]}deg)` }}
            >
              ➤
            </span>
          </button>
        ))}

        {/* ejection exit glyph in the moat behind the target marble */}
        {options
          .filter((o) => o.info.ejected)
          .map((option) => {
            const steps = applyAbalone(state, {
              marbles: selected,
              direction: option.direction,
            }).lastMove;
            const ejectedStep = steps.find((s) => s.ejected)!;
            const beyond: Hex = [
              ejectedStep.from[0] + (ejectedStep.to[0] - ejectedStep.from[0]) * 0.55,
              ejectedStep.from[1] + (ejectedStep.to[1] - ejectedStep.from[1]) * 0.55,
            ] as unknown as Hex;
            return (
              <span
                key={`x${option.direction}`}
                className="ab-exit"
                style={position(beyond)}
                aria-hidden="true"
              >
                »
              </span>
            );
          })}

        {/* ejected marble fall (Direction A timing) */}
        {state.lastMove
          .filter((m) => m.ejected)
          .map((m) => {
            const from = hexPosition(m.from),
              to = hexPosition(m.to);
            const fall = {
              ...position(m.from),
              '--fall-x': `${((to.x - from.x) / (480 * 0.067)) * 155}%`,
              '--fall-y': `${((to.y - from.y) / (480 * 0.067)) * 155}%`,
            } as CSSProperties;
            return (
              <div
                key={`${state.ply}-${m.marble.id}`}
                className={`marble ${m.marble.owner === 0 ? 'black' : 'white'} ejected`}
                style={fall}
                aria-hidden="true"
              />
            );
          })}
      </div>
      {strip(0)}
      <div className="abalone-controls">
        <button
          className="text-button"
          onClick={() => {
            setSelected([]);
            setNotice({ text: t('abRefCleared'), kind: 'note' });
          }}
          disabled={!selected.length}
        >
          {t('clear')}
        </button>
      </div>
    </div>
  );
}

function moveInfosAvailable(state: AbaloneState): MoveInfo | null {
  const infos = moveInfos(state);
  return (
    infos.find((i) => i.ejected) ??
    infos.filter((i) => i.pushed > 0).sort((a, b) => b.pushed - a.pushed || b.groupSize - a.groupSize)[0] ??
    null
  );
}

/** Sort a line of marbles along its axis (either direction is fine). */
function sortAlongLine(cells: Hex[]): Hex[] {
  if (cells.length < 2) return cells;
  const [a, b] = cells;
  const axis = [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
  const proj = (c: Hex) => c[0] * axis[0] + c[1] * axis[1];
  return [...cells].sort((x, y) => proj(x) - proj(y));
}

function growSelection(
  selected: Hex[],
  point: Hex,
  state: AbaloneState,
): { ok: true; cells: Hex[] } | { ok: false; reason: string } {
  if (selected.length === 1) {
    const a = selected[0];
    for (let axis = 0; axis < 3; axis++) {
      const d = DIRECTIONS[axis];
      for (const sign of [1, -1]) {
        const step: Hex = [d[0] * sign, d[1] * sign] as unknown as Hex;
        const one = addHex(a, step);
        if (sameCell(one, point)) return { ok: true, cells: [a, point] };
        const two = addHex(one, step);
        if (sameCell(two, point)) {
          // Two away: fill the middle when it holds an own marble.
          if (state.board[hexKey(one)]?.owner === state.turn)
            return { ok: true, cells: [a, one, point] };
          return { ok: false, reason: 'abRefGap' };
        }
      }
    }
    return { ok: false, reason: 'abRefBent' };
  }
  // Two selected: the point must extend the existing line at an end.
  const sorted = sortAlongLine(selected);
  const first = sorted[0],
    last = sorted[sorted.length - 1];
  const axisVec: Hex = [
    Math.sign(last[0] - first[0]),
    Math.sign(last[1] - first[1]),
  ] as unknown as Hex;
  const beyondLast = addHex(last, axisVec);
  const beforeFirst: Hex = [
    first[0] - axisVec[0],
    first[1] - axisVec[1],
  ] as unknown as Hex;
  if (sameCell(beyondLast, point) || sameCell(beforeFirst, point))
    return { ok: true, cells: [...selected, point] };
  // On the same line but not adjacent to an end → a gap would remain.
  const dq = point[0] - first[0],
    dr = point[1] - first[1];
  if (dq * axisVec[1] === dr * axisVec[0]) return { ok: false, reason: 'abRefGap' };
  return { ok: false, reason: 'abRefBent' };
}
