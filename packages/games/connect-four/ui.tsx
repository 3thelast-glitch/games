import { useEffect, useId, useRef, useState } from 'react';
import { isGameOver, opponent, type Player } from '../../core/src/game.ts';
import type { BoardProps } from '../shared/ui.tsx';
import { connectFourCellPly, immediateThreatColumns } from './review.ts';
import type { ConnectFourState, ConnectFourMove } from './state.ts';

export interface ConnectFourBoardProps extends BoardProps<ConnectFourState, ConnectFourMove> {
  /** Review mode: show move numbers on discs. */
  moveNumbers?: boolean;
  /** Review mode: tapping a disc jumps the review to that ply. */
  onJumpToPly?: (ply: number) => void;
  /**
   * Opponent-threat reticle policy (owner ruling): 'on' for Easy/Medium vs
   * the AI on the human's turn, 'off' for Hard/rated/online, 'toggle' lets
   * local players switch it in casual play.
   */
  threatsMode?: 'on' | 'off' | 'toggle';
}

// Obsidian Mill geometry (approved mock): a 384-wide rack, 7 columns.
const W = 384,
  PADX = 12,
  PITCH = (W - 2 * PADX) / 7,
  PEEK = 16,
  LIP = 10,
  FASCIA_TOP = PEEK,
  ROWS_H = 6 * PITCH,
  FASCIA_BOT = FASCIA_TOP + LIP + ROWS_H + 8,
  PLINTH_H = 24,
  H = FASCIA_BOT + PLINTH_H,
  AP_R = PITCH * 0.38,
  DISC_R = PITCH * 0.356;
const cx = (c: number) => PADX + PITCH * (c + 0.5);
const cy = (r: number) => FASCIA_TOP + LIP + PITCH * (r + 0.5);
const polar = (x: number, y: number, r: number, deg: number): [number, number] => {
  const rad = (deg * Math.PI) / 180;
  return [x + r * Math.cos(rad), y + r * Math.sin(rad)];
};
const arcPath = (x: number, y: number, r: number, a0: number, a1: number): string => {
  const [x0, y0] = polar(x, y, r, a0);
  const [x1, y1] = polar(x, y, r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

function MillDisc({
  owner,
  x,
  y,
  pip = false,
  number,
  dimmed = false,
  halo = false,
  ghost = false,
  onClick,
  fallingRef,
  cell,
}: {
  owner: Player;
  x: number;
  y: number;
  pip?: boolean;
  number?: number;
  dimmed?: boolean;
  halo?: boolean;
  ghost?: boolean;
  onClick?: () => void;
  fallingRef?: (el: SVGGElement | null) => void;
  /** Board cell index for placed discs (e2e contract: .board-disc[data-cell]). */
  cell?: number;
}) {
  const vermilion = owner === 0;
  return (
    <g
      ref={fallingRef}
      opacity={ghost ? undefined : dimmed ? 0.42 : 1}
      onClick={onClick}
      style={onClick ? { cursor: 'pointer' } : undefined}
      className={ghost ? 'cf-ghost-disc' : cell !== undefined ? 'board-disc' : undefined}
      data-cell={cell}
    >
      {halo && (
        <circle cx={x} cy={y} r={AP_R - 1} fill="none" stroke="#F5C96B" strokeWidth={2.5} />
      )}
      <circle
        cx={x}
        cy={y}
        r={DISC_R}
        fill={ghost ? (vermilion ? '#C93E2B' : '#F2E7CF') : `url(#${vermilion ? 'cfVerm' : 'cfIvory'})`}
        fillOpacity={ghost ? 0.17 : 1}
        stroke={ghost ? (vermilion ? '#C93E2B' : '#F2E7CF') : undefined}
        strokeWidth={ghost ? 1.5 : undefined}
        strokeDasharray={ghost ? '4 3' : undefined}
      />
      {!ghost && vermilion && (
        <>
          <path
            d={arcPath(x, y, DISC_R - 2.2, 195, 345)}
            fill="none"
            stroke="#F2806B"
            strokeWidth={1.5}
            opacity={0.9}
          />
          {[0.72, 0.56].map((f) => (
            <g key={f}>
              <circle
                cx={x}
                cy={y}
                r={DISC_R * f}
                fill="none"
                stroke="#8C2315"
                strokeWidth={1.6}
              />
              <path
                d={arcPath(x, y, DISC_R * f, 35, 145)}
                fill="none"
                stroke="#E86A56"
                strokeWidth={0.75}
                opacity={0.8}
              />
            </g>
          ))}
        </>
      )}
      {!ghost && !vermilion && (
        <>
          <circle
            cx={x}
            cy={y}
            r={DISC_R - 0.75}
            fill="none"
            stroke="#FFFDF7"
            strokeWidth={1.5}
          />
          <circle cx={x} cy={y} r={DISC_R * 0.74} fill="url(#cfDish)" />
          <path
            d={arcPath(x, y, DISC_R * 0.74, 200, 340)}
            fill="none"
            stroke="#C7B796"
            strokeWidth={1.5}
            opacity={0.7}
          />
        </>
      )}
      {pip &&
        (vermilion ? (
          <circle cx={x} cy={y} r={3} fill="#FFF8EC" stroke="#5C170E" strokeWidth={1.5} />
        ) : (
          <circle cx={x} cy={y} r={3} fill="#1C2536" stroke="rgba(255,255,255,0.6)" strokeWidth={1} />
        ))}
      {number !== undefined && (
        <text
          x={x}
          y={y}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={11}
          fontWeight={700}
          fill={vermilion ? '#FFF8EC' : '#1C2536'}
        >
          {number}
        </text>
      )}
    </g>
  );
}

export function ConnectFourBoard({
  state,
  disabled,
  onMove,
  t,
  moveNumbers = false,
  onJumpToPly,
  threatsMode = 'off',
}: ConnectFourBoardProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [hoverColumn, setHoverColumn] = useState<number | null>(null);
  const [touchPreview, setTouchPreview] = useState<number | null>(null);
  const [threatsOn, setThreatsOn] = useState(false);
  const [fallingCell, setFallingCell] = useState<number | null>(null);
  const lastPointerType = useRef<string>('mouse');
  const previewAtPointerDown = useRef<number | null>(null);
  const prevPly = useRef(state.ply);
  const fallingEl = useRef<SVGGElement | null>(null);
  const over = isGameOver(state);
  const won = state.winner !== null;
  const threatsEnabled = threatsMode === 'on' || (threatsMode === 'toggle' && threatsOn);
  const threats =
    threatsEnabled && !over ? immediateThreatColumns(state, opponent(state.turn)) : [];
  const activeColumn = touchPreview ?? hoverColumn;
  const landingRow = (column: number): number => {
    for (let row = 5; row >= 0; row--) if (state.board[row * 7 + column] === null) return row;
    return -1;
  };
  const interactive = !disabled && !over && fallingCell === null && !moveNumbers;
  const ghostColumn =
    interactive && activeColumn !== null && state.board[activeColumn] === null
      ? activeColumn
      : null;

  // Drop animation: when a new disc lands, animate it from the top of its
  // column (Web Animations on the SVG group) and lock input until it lands.
  useEffect(() => {
    const previous = prevPly.current;
    prevPly.current = state.ply;
    if (moveNumbers || state.ply <= previous || state.lastMove === null) return;
    const cell = state.lastMove;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const rowsFallen = Math.floor(cell / 7) + 1;
    const duration = 95 + (rowsFallen - 1) * 38 + 85;
    setFallingCell(cell);
    const timer = setTimeout(() => setFallingCell(null), duration);
    const animate = () => {
      fallingEl.current?.animate(
        [
          { transform: `translateY(${-(rowsFallen * PITCH).toFixed(1)}px)` },
          { transform: 'translateY(0px)', offset: 0.85 },
          { transform: 'translateY(-2.5px)', offset: 0.93 },
          { transform: 'translateY(0px)' },
        ],
        { duration, easing: 'cubic-bezier(0.32, 0, 0.92, 0.52)' },
      );
    };
    if (typeof window !== 'undefined' && window.requestAnimationFrame)
      window.requestAnimationFrame(animate);
    else animate();
    return () => clearTimeout(timer);
  }, [state.ply, state.lastMove, moveNumbers]);

  // A touch preview belongs to the position it was made on.
  useEffect(() => {
    setTouchPreview(null);
  }, [state.ply]);

  const cellPly = moveNumbers ? connectFourCellPly(state) : null;
  const winningCells = new Set((state.winningLines ?? []).flat());
  const hint = threats.length
    ? {
        text: t('connectFourThreatWarn').replace('{column}', String(threats[0] + 1)),
        amber: true,
      }
    : touchPreview !== null && interactive
      ? { text: t('connectFourTapAgain'), amber: false }
      : { text: t('connectFourHint'), amber: false };

  const handleClick = (column: number) => {
    if (!interactive) return;
    if (lastPointerType.current === 'touch') {
      // Owner ruling: touch is two-tap — the first tap on a column previews,
      // a second tap on the SAME column drops. The preview visible when this
      // tap started decides; pointer-down may already have moved it.
      if (previewAtPointerDown.current !== column) return;
      setTouchPreview(null);
    }
    onMove({ column });
  };

  return (
    <div className="classic-game connect-four-game">
      <p className={`board-hint ${hint.amber ? 'cf-hint-amber' : ''}`} role="status">
        {hint.text}
      </p>
      <div className="connect-columns cf-rack" dir="ltr">
        <svg
          className="cf-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={t('connectFour')}
        >
          <defs>
            <linearGradient id={`${uid}-fascia`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#212B3F" />
              <stop offset="1" stopColor="#182030" />
            </linearGradient>
            <radialGradient id="cfVerm" cx="0.35" cy="0.28" r="0.95">
              <stop offset="0" stopColor="#DB513D" />
              <stop offset="0.55" stopColor="#C93E2B" />
              <stop offset="1" stopColor="#B0301F" />
            </radialGradient>
            <radialGradient id="cfIvory" cx="0.35" cy="0.28" r="0.95">
              <stop offset="0" stopColor="#FAF3E3" />
              <stop offset="0.55" stopColor="#F2E7CF" />
              <stop offset="1" stopColor="#DFD1B4" />
            </radialGradient>
            <radialGradient id="cfDish" cx="0.5" cy="0.42" r="0.65">
              <stop offset="0" stopColor="#EFE3CB" />
              <stop offset="1" stopColor="#C7B796" />
            </radialGradient>
            <mask id={`${uid}-holes`}>
              <rect x={0} y={FASCIA_TOP} width={W} height={FASCIA_BOT - FASCIA_TOP} fill="#fff" />
              {Array.from({ length: 42 }, (_, i) => (
                <circle
                  key={i}
                  cx={cx(i % 7)}
                  cy={cy(Math.floor(i / 7))}
                  r={AP_R}
                  fill="#000"
                />
              ))}
            </mask>
            <clipPath id={`${uid}-boardClip`}>
              <rect x={1} y={FASCIA_TOP} width={W - 2} height={FASCIA_BOT - FASCIA_TOP} rx={14} />
            </clipPath>
            <clipPath id={`${uid}-crestClip`}>
              <rect x={0} y={0} width={W} height={FASCIA_TOP} />
            </clipPath>
          </defs>

          {/* z-1 backplate + slot rails */}
          <rect
            x={2}
            y={FASCIA_TOP + 2}
            width={W - 4}
            height={FASCIA_BOT - FASCIA_TOP - 4}
            rx={12}
            fill="#080B12"
          />
          {Array.from({ length: 7 }, (_, c) => (
            <rect
              key={c}
              x={cx(c) - PITCH * 0.2}
              y={FASCIA_TOP + 6}
              width={PITCH * 0.4}
              height={FASCIA_BOT - FASCIA_TOP - 12}
              rx={4}
              fill="#121926"
            />
          ))}

          {/* z-2 discs (clipped to the rack interior) */}
          <g clipPath={`url(#${uid}-boardClip)`}>
            {/* Slot markers: one per aperture, restoring the .connect-slot
                geometry contract (42 square boxes) the HTML board exposed. */}
            {Array.from({ length: 42 }, (_, i) => (
              <circle
                key={`slot-${i}`}
                className="connect-slot"
                cx={cx(i % 7)}
                cy={cy(Math.floor(i / 7))}
                r={AP_R}
                fill="transparent"
                pointerEvents="none"
                aria-hidden="true"
              />
            ))}
            <g style={state.drawReason ? { filter: 'saturate(0.75)' } : undefined}>
              {Array.from({ length: 42 }, (_, cell) => {
                const owner = state.board[cell];
                if (owner === null) return null;
                const isWinning = winningCells.has(cell);
                return (
                  <MillDisc
                    key={cell}
                    cell={cell}
                    owner={owner}
                    x={cx(cell % 7)}
                    y={cy(Math.floor(cell / 7))}
                    pip={!won && state.lastMove === cell && !moveNumbers}
                    number={cellPly?.get(cell)}
                    dimmed={won && !isWinning}
                    halo={won && isWinning}
                    fallingRef={
                      fallingCell === cell ? (el) => (fallingEl.current = el) : undefined
                    }
                    onClick={
                      onJumpToPly && cellPly?.has(cell)
                        ? () => onJumpToPly(cellPly.get(cell)!)
                        : undefined
                    }
                  />
                );
              })}
            </g>
            {/* ghost: crest above the lip, drop trace, landing-cell preview */}
            {ghostColumn !== null && (
              <g aria-hidden="true">
                <line
                  x1={cx(ghostColumn)}
                  y1={FASCIA_TOP + 2}
                  x2={cx(ghostColumn)}
                  y2={cy(landingRow(ghostColumn))}
                  stroke={state.turn === 0 ? '#C93E2B' : '#F2E7CF'}
                  strokeWidth={1}
                  strokeDasharray="3 4"
                  opacity={0.12}
                />
                <g clipPath={`url(#${uid}-crestClip)`}>
                  <MillDisc owner={state.turn} x={cx(ghostColumn)} y={-DISC_R * 0.3} ghost />
                </g>
                <MillDisc
                  owner={state.turn}
                  x={cx(ghostColumn)}
                  y={cy(landingRow(ghostColumn))}
                  ghost
                />
              </g>
            )}
          </g>

          {/* z-3 perforated fascia */}
          <rect
            x={0}
            y={FASCIA_TOP}
            width={W}
            height={FASCIA_BOT - FASCIA_TOP}
            fill={`url(#${uid}-fascia)`}
            mask={`url(#${uid}-holes)`}
          />
          <rect x={0} y={FASCIA_TOP} width={W} height={1} fill="#34435E" />
          {Array.from({ length: 42 }, (_, i) => (
            <g key={i} aria-hidden="true">
              <path
                d={arcPath(cx(i % 7), cy(Math.floor(i / 7)), AP_R - 1, 200, 340)}
                fill="none"
                stroke="#05080E"
                strokeWidth={2}
                opacity={0.85}
              />
              <path
                d={arcPath(cx(i % 7), cy(Math.floor(i / 7)), AP_R - 1, 20, 160)}
                fill="none"
                stroke="#3D4E6E"
                strokeWidth={1}
                opacity={0.45}
              />
            </g>
          ))}

          {/* z-4 overlays: win spines, threat reticles, last-move notch */}
          {won &&
            (state.winningLines ?? []).map((line, i) => {
              const first = line[0],
                last = line[line.length - 1];
              return (
                <g key={i} className="cf-spine">
                  <line
                    x1={cx(first % 7)}
                    y1={cy(Math.floor(first / 7))}
                    x2={cx(last % 7)}
                    y2={cy(Math.floor(last / 7))}
                    stroke="#F5C96B"
                    strokeWidth={3}
                    strokeLinecap="round"
                    pathLength={1}
                  />
                  <line
                    x1={cx(first % 7)}
                    y1={cy(Math.floor(first / 7))}
                    x2={cx(last % 7)}
                    y2={cy(Math.floor(last / 7))}
                    stroke="#FFF4D4"
                    strokeWidth={1}
                    strokeLinecap="round"
                    pathLength={1}
                  />
                </g>
              );
            })}
          {!won &&
            threats.map((column) => {
              const row = landingRow(column);
              if (row < 0) return null;
              return (
                <g key={column} className="cf-threat" aria-hidden="true">
                  {[45, 120, 225, 300].map((start) => (
                    <path
                      key={start}
                      d={arcPath(cx(column), cy(row), AP_R + 1.5, start, start + 25)}
                      fill="none"
                      stroke="#F59E0B"
                      strokeWidth={2}
                      strokeLinecap="round"
                    />
                  ))}
                  <circle cx={cx(column)} cy={FASCIA_TOP - 5} r={2.5} fill="#F59E0B" />
                </g>
              );
            })}
          {!won && state.lastMove !== null && (
            <rect
              x={cx(state.lastMove % 7) - 6}
              y={FASCIA_TOP + 3}
              width={12}
              height={2}
              fill="#C4A35A"
              aria-hidden="true"
            />
          )}

          {/* plinth + brass release bar + column numbers */}
          <rect x={0} y={FASCIA_BOT} width={W} height={PLINTH_H} fill="#141B29" />
          <rect
            x={8}
            y={FASCIA_BOT + 3}
            width={W - 16}
            height={2}
            fill="#B09152"
            className={state.drawReason ? 'cf-plinth-pulse' : undefined}
          />
          {Array.from({ length: 7 }, (_, c) => (
            <text
              key={c}
              x={cx(c)}
              y={FASCIA_BOT + 17}
              textAnchor="middle"
              fontSize={11}
              fill="#8795B0"
              style={{ fontVariantNumeric: 'tabular-nums' }}
              aria-hidden="true"
            >
              {c + 1}
            </text>
          ))}
        </svg>

        <div className={`cf-input-layer ${moveNumbers ? 'cf-input-review' : ''}`}>
          {Array.from({ length: 7 }, (_, column) => (
            <button
              key={column}
              className="connect-column"
              aria-label={`${t('dropColumn')} ${column + 1}${
                threats.includes(column) ? ` — ${t('connectFourThreatAria')}` : ''
              }`}
              disabled={disabled || over || state.board[column] !== null || fallingCell !== null}
              onPointerDown={(event) => {
                lastPointerType.current = event.pointerType;
                if (event.pointerType === 'touch') {
                  previewAtPointerDown.current = touchPreview;
                  if (interactive && state.board[column] === null) setTouchPreview(column);
                }
              }}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') setHoverColumn(column);
              }}
              onPointerLeave={() => setHoverColumn(null)}
              onFocus={() => setHoverColumn(column)}
              onBlur={() => setHoverColumn(null)}
              onClick={() => handleClick(column)}
            >
              <span className="column-arrow" aria-hidden="true">
                ↓
              </span>
              {Array.from({ length: 6 }, (_, row) => {
                const at = row * 7 + column,
                  owner = state.board[at];
                return (
                  <span key={row} className="sr-only">
                    {`${row + 1},${column + 1}: ${t(owner === null ? 'emptyCell' : owner === 0 ? 'player1' : 'player2')}`}
                  </span>
                );
              })}
            </button>
          ))}
        </div>
      </div>
      {threatsMode === 'toggle' && !over && (
        <button
          className="cf-threat-toggle"
          aria-pressed={threatsOn}
          onClick={() => setThreatsOn((value) => !value)}
        >
          {t('connectFourThreatToggle')}
        </button>
      )}
    </div>
  );
}
