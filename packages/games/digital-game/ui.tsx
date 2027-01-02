import { useEffect, useMemo, useRef, useState } from 'react';
import { validateMeld, validateTable } from './rules.ts';
import {
  validateClassicDigital,
  type ClassicDigitalGameMove,
} from './classic-engine.ts';
import type {
  DigitalColor,
  DigitalGameState,
  DigitalMeld,
  DigitalTile,
} from './state.ts';

const SUIT_PIP: Record<DigitalColor, string> = {
  black: '●',
  red: '◆',
  blue: '▲',
  orange: '■',
};
const ALL_COLORS: DigitalColor[] = ['red', 'blue', 'orange', 'black'];

/**
 * The joker's face: a jester drawing (owner amendment to the Baize &
 * Bakelite design — replaces the ✦ foil star). Two printings, crimson and
 * ink, mirroring classic sets; functionally identical.
 */
function JesterFace({ tone }: { tone: 'crimson' | 'ink' }) {
  const main = tone === 'crimson' ? '#B91C1C' : '#1A1D21';
  return (
    <svg className="digital-jester" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path d="M24 13 C19 5 11 4 6 8 C10 11 11 15 10 19 C15 17 20 17 24 19 C28 17 33 17 38 19 C37 15 38 11 42 8 C37 4 29 5 24 13 Z" fill={main} />
      <circle cx="6.5" cy="9.5" r="2.6" fill="#D49B2A" />
      <circle cx="41.5" cy="9.5" r="2.6" fill="#D49B2A" />
      <circle cx="24" cy="11" r="2.6" fill="#D49B2A" />
      <ellipse cx="24" cy="29" rx="12.5" ry="11.5" fill="#FBF3DF" stroke={main} strokeWidth="1.6" />
      <circle cx="19" cy="27" r="1.7" fill="#1A1D21" />
      <circle cx="29" cy="27" r="1.7" fill="#1A1D21" />
      <circle cx="15.8" cy="32" r="2.2" fill="#E05252" opacity="0.45" />
      <circle cx="32.2" cy="32" r="2.2" fill="#E05252" opacity="0.45" />
      <path d="M18.5 32.5 C21 36 27 36 29.5 32.5" fill="none" stroke="#1A1D21" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="24" cy="30.6" r="1.3" fill={main} />
    </svg>
  );
}

/**
 * The joker's uniquely resolved identity inside a meld, when exactly one
 * (colour, value) assignment makes the meld legal — the ghost badge value.
 * Returns null when there is no joker, more than one, or any ambiguity.
 */
export function resolvedJokerValue(
  tiles: (DigitalTile | undefined)[],
): { color: DigitalColor; value: number } | null {
  const present = tiles.filter(Boolean) as DigitalTile[];
  if (present.length !== tiles.length) return null;
  const jokers = present.filter((tile) => tile.isJoker);
  if (jokers.length !== 1) return null;
  const solutions = new Set<string>();
  for (const color of ALL_COLORS) {
    for (let value = 1; value <= 13; value++) {
      const candidate = present.map((tile) =>
        tile.isJoker ? { ...tile, isJoker: false, color, value } : tile,
      );
      if (validateMeld(candidate).ok) solutions.add(`${color}:${value}`);
    }
  }
  if (solutions.size !== 1) return null;
  const [color, value] = [...solutions][0].split(':');
  return { color: color as DigitalColor, value: Number(value) };
}

export interface MeldDiagnosis {
  /** Only the offending tile ids — never the whole meld. */
  culprits: string[];
  /** Index in the meld after which a value gap sits, or null. */
  gapAfterIndex: number | null;
  tooShort: boolean;
}

/**
 * Client-side pinpointing of why a draft meld is broken (Neon §4.2),
 * aligned with the authoritative validator whose code is shown on the card.
 */
export function diagnoseMeld(state: DigitalGameState, meld: DigitalMeld): MeldDiagnosis {
  const tiles = meld.tiles.map((id) => state.tiles[id]).filter(Boolean) as DigitalTile[];
  const clean: MeldDiagnosis = { culprits: [], gapAfterIndex: null, tooShort: meld.tiles.length < 3 };
  if (!tiles.length || validateMeld(tiles).ok) return clean;
  const real = tiles.filter((tile) => !tile.isJoker);
  if (!real.length) return clean;
  const values = real.map((tile) => tile.value ?? 0);
  const colors = real.map((tile) => tile.color ?? 'black');
  const sameValue = values.every((value) => value === values[0]);
  const sameColor = colors.every((color) => color === colors[0]);
  if (sameValue && !sameColor) {
    const seen = new Set<string>();
    const culprits: string[] = [];
    for (const tile of tiles) {
      if (tile.isJoker) continue;
      if (seen.has(tile.color ?? '')) culprits.push(tile.id);
      else seen.add(tile.color ?? '');
    }
    return { ...clean, culprits };
  }
  if (sameColor && !sameValue) {
    const seen = new Set<number>();
    const culprits: string[] = [];
    for (const tile of tiles) {
      if (tile.isJoker) continue;
      if (seen.has(tile.value ?? -1)) culprits.push(tile.id);
      else seen.add(tile.value ?? -1);
    }
    if (culprits.length) return { ...clean, culprits };
    const sorted = [...new Set(values)].sort((a, b) => a - b);
    let jokersLeft = tiles.length - real.length;
    for (let index = 0; index < sorted.length - 1; index++) {
      const gap = sorted[index + 1] - sorted[index] - 1;
      if (gap > jokersLeft) {
        const afterAt = meld.tiles.findIndex((id) => {
          const tile = state.tiles[id];
          return tile && !tile.isJoker && tile.value === sorted[index];
        });
        return { ...clean, gapAfterIndex: afterAt >= 0 ? afterAt : null };
      }
      jokersLeft -= gap;
    }
    return clean;
  }
  const mode = (list: (string | number)[]) =>
    list.reduce((best, item) =>
      list.filter((value) => value === item).length > list.filter((value) => value === best).length
        ? item
        : best,
    );
  const modalValue = mode(values);
  const modalColor = mode(colors);
  const culprits = tiles
    .filter((tile) => !tile.isJoker && tile.value !== modalValue && tile.color !== modalColor)
    .map((tile) => tile.id);
  if (!culprits.length) {
    const joker = tiles.find((tile) => tile.isJoker);
    if (joker) culprits.push(joker.id);
  }
  return { ...clean, culprits };
}

export interface DigitalGameBoardProps {
  state: DigitalGameState;
  disabled: boolean;
  onMove: (move: ClassicDigitalGameMove) => void;
  t: (key: string) => string;
  mode?: 'local' | 'ai' | 'online';
  /** Milliseconds left in the current turn (null when untimed/finished). */
  turnRemainingMs?: number | null;
}

const cloneTable = (table: DigitalMeld[]) =>
  table.map((meld) => ({ id: meld.id, type: meld.type, tiles: [...meld.tiles] }));

function tableFingerprint(table: DigitalMeld[]) {
  return JSON.stringify(table.map((meld) => ({ id: meld.id, tiles: meld.tiles })));
}

export function DigitalGameBoard({
  state,
  disabled,
  onMove,
  t,
  mode,
  turnRemainingMs,
}: DigitalGameBoardProps) {
  // AI matches always show the human's rack, including while the bot thinks.
  // Online projections keep their authoritative viewer seat; local pass-and-play follows the turn.
  const visibleSeat = state.viewerSeat ?? (mode === 'ai' ? 0 : state.turn);
  const currentRackVisible = (state.racks[visibleSeat] ?? []).every((id) => !!state.tiles[id]);
  const canEdit = !disabled && visibleSeat === state.turn;
  const [workingTable, setWorkingTable] = useState<DigitalMeld[]>(() => cloneTable(state.table));
  const [workingRack, setWorkingRack] = useState<string[]>(() => [...state.racks[visibleSeat]]);
  const [selected, setSelected] = useState<string[]>([]);
  // The long draft-penalty explanation is shown once per board mount.
  const [draftNoticeSeen, setDraftNoticeSeen] = useState(false);

  useEffect(() => {
    setWorkingTable(cloneTable(state.table));
    setWorkingRack([...(state.racks[visibleSeat] ?? [])]);
    setSelected([]);
  }, [state.ply, state.turn, visibleSeat]);

  const startRack = useMemo(
    () => new Set(state.racks[visibleSeat].filter((id) => !!state.tiles[id])),
    [state.ply, visibleSeat, state.racks, state.tiles],
  );
  const oldTableIds = useMemo(
    () => new Set(state.table.flatMap((meld) => meld.tiles)),
    [state.ply, state.table],
  );
  const move: ClassicDigitalGameMove = useMemo(
    () => ({
      type: 'commit',
      table: workingTable.map((meld) => ({ id: meld.id, tiles: meld.tiles })),
    }),
    [workingTable],
  );
  const validation = useMemo(
    () => (canEdit ? validateClassicDigital(state, move) : ({ ok: false, code: 'not-your-turn' } as const)),
    [canEdit, move, state],
  );
  const tableValidation = useMemo(
    () => validateTable(state, workingTable),
    [state.tiles, workingTable],
  );
  const changed = tableFingerprint(workingTable) !== tableFingerprint(state.table);

  useEffect(() => {
    if (canEdit && state.manipulationInProgress && !changed)
      onMove({ type: 'manipulation-reset', ply: state.ply });
  }, [canEdit, changed, state.manipulationInProgress, state.ply, onMove]);

  const initialScore = useMemo(() => {
    if (state.hasCompletedInitialMeld[visibleSeat]) return null;
    for (const meld of workingTable) {
      if (meld.tiles.some((id) => oldTableIds.has(id))) continue;
      const tiles = meld.tiles.map((id) => state.tiles[id]).filter(Boolean);
      const result = validateMeld(tiles);
      return result.ok ? result.score : 0;
    }
    return 0;
  }, [workingTable, visibleSeat, state.hasCompletedInitialMeld, state.tiles, oldTableIds]);

  const markManipulation = () => {
    if (!state.manipulationInProgress)
      onMove({ type: 'manipulation-start', ply: state.ply });
  };

  const toggle = (id: string) => {
    if (!canEdit) return;
    if (oldTableIds.has(id) && !state.hasCompletedInitialMeld[visibleSeat]) return;
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  };

  const detach = (ids: string[]) => {
    const set = new Set(ids);
    setWorkingRack((rack) => rack.filter((id) => !set.has(id)));
    setWorkingTable((table) =>
      table
        .map((meld) => ({ ...meld, tiles: meld.tiles.filter((id) => !set.has(id)) }))
        .filter((meld) => meld.tiles.length),
    );
  };

  const newMeld = () => {
    if (!selected.length || !canEdit) return;
    markManipulation();
    detach(selected);
    const id = `draft-${state.ply}-${Date.now()}-${workingTable.length}`;
    setWorkingTable((table) => [...table, { id, type: 'group', tiles: [...selected] }]);
    setSelected([]);
  };

  const addToMeld = (meldId: string) => {
    if (!selected.length || !canEdit) return;
    markManipulation();
    const ids = [...selected];
    detach(ids);
    setWorkingTable((table) =>
      table.map((meld) => (meld.id === meldId ? { ...meld, tiles: [...meld.tiles, ...ids] } : meld)),
    );
    setSelected([]);
  };

  const returnToRack = () => {
    if (!selected.length || selected.some((id) => !startRack.has(id)) || !canEdit) return;
    const set = new Set(selected);
    const removesFromTable = workingTable.some((meld) => meld.tiles.some((id) => set.has(id)));
    if (!removesFromTable) {
      setSelected([]);
      return;
    }
    markManipulation();
    const ids = [...selected];
    setWorkingTable((table) =>
      table
        .map((meld) => ({ ...meld, tiles: meld.tiles.filter((id) => !set.has(id)) }))
        .filter((meld) => meld.tiles.length),
    );
    setWorkingRack((rack) => [...rack, ...ids.filter((id) => !rack.includes(id))]);
    setSelected([]);
  };

  const shiftSelected = (offset: -1 | 1) => {
    if (selected.length !== 1 || !canEdit) return;
    const id = selected[0];
    const source = workingTable.find((meld) => meld.tiles.includes(id));
    if (!source) return;
    const index = source.tiles.indexOf(id),
      next = index + offset;
    if (next < 0 || next >= source.tiles.length) return;
    markManipulation();
    setWorkingTable((table) =>
      table.map((meld) => {
        const currentIndex = meld.tiles.indexOf(id);
        if (currentIndex < 0) return meld;
        const target = currentIndex + offset;
        if (target < 0 || target >= meld.tiles.length) return meld;
        const tiles = [...meld.tiles];
        [tiles[currentIndex], tiles[target]] = [tiles[target], tiles[currentIndex]];
        return { ...meld, tiles };
      }),
    );
  };

  const sortRack = (mode: 'number' | 'color') => {
    const colors = ['red', 'blue', 'orange', 'black'];
    setWorkingRack((rack) =>
      [...rack].sort((a, b) => {
        const left = state.tiles[a], right = state.tiles[b];
        if (!left || !right) return 0;
        if (left.isJoker !== right.isJoker) return left.isJoker ? 1 : -1;
        if (mode === 'number') return (left.value ?? 99) - (right.value ?? 99) || colors.indexOf(left.color ?? '') - colors.indexOf(right.color ?? '');
        return colors.indexOf(left.color ?? '') - colors.indexOf(right.color ?? '') || (left.value ?? 99) - (right.value ?? 99);
      }),
    );
  };

  const reset = () => {
    setWorkingTable(cloneTable(state.table));
    setWorkingRack([...state.racks[visibleSeat]]);
    setSelected([]);
    if (state.manipulationInProgress)
      onMove({ type: 'manipulation-reset', ply: state.ply });
  };

  const [shake, setShake] = useState<{ id: string; key: number } | null>(null);

  const renderTile = (
    id: string,
    location: 'rack' | 'table',
    opts?: { meldTiles?: (DigitalTile | undefined)[]; culprit?: boolean },
  ) => {
    const tile = state.tiles[id];
    if (!tile) return null;
    const active = selected.includes(id);
    const ghost =
      location === 'table' && opts?.meldTiles ? resolvedJokerValue(opts.meldTiles) : null;
    const classes = [
      'digital-tile',
      tile.isJoker ? 'joker' : (tile.color ?? ''),
      active ? 'selected' : '',
      location === 'table' && changed && startRack.has(id) ? 'from-rack' : '',
      opts?.culprit ? 'culprit' : '',
      location === 'rack' && penaltyTileIds.has(id) ? 'penalty-rim' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <button
        key={id}
        className={classes}
        onClick={() => toggle(id)}
        disabled={!canEdit}
        aria-pressed={active}
        aria-label={tile.isJoker ? t('digitalJoker') : `${tile.value} ${t(`digitalColor.${tile.color}`)}`}
        data-location={location}
        dir="ltr"
      >
        {tile.isJoker ? (
          <>
            <JesterFace tone={Number(id.slice(1)) % 2 === 0 ? 'crimson' : 'ink'} />
            {ghost && (
              <span className={`digital-joker-badge ${ghost.color}`}>{ghost.value}</span>
            )}
          </>
        ) : (
          <span className="digital-tile-well">
            <span className="digital-tile-num">{tile.value}</span>
            <span className="digital-tile-pip" aria-hidden="true">
              {SUIT_PIP[tile.color ?? 'black']}
            </span>
          </span>
        )}
      </button>
    );
  };

  const poolEmpty = state.drawPool.length === 0;
  const passLabel = t('digitalPass');
  // Tiles dealt by the latest timeout penalty against the visible seat keep
  // a fading coral rim so the player sees exactly what was added.
  const lastHistoryEntry = state.history?.[state.history.length - 1];
  const penaltyTileIds = new Set(
    lastHistoryEntry?.t === 'draw' &&
      lastHistoryEntry.why !== 'chosen' &&
      lastHistoryEntry.seat === visibleSeat
      ? (lastHistoryEntry.tiles ?? [])
      : [],
  );
  const attemptCommit = () => {
    if (validation.ok && tableValidation.ok) {
      onMove(move);
      return;
    }
    // Blocked-commit tap: scroll the first broken meld into view and shake it.
    const firstInvalid =
      workingTable.find(
        (meld) =>
          !validateMeld(meld.tiles.map((id) => state.tiles[id]).filter(Boolean)).ok,
      ) ?? workingTable[0];
    if (firstInvalid) {
      setShake({ id: firstInvalid.id, key: Date.now() });
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-meld-id="${firstInvalid.id}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      );
    }
  };
  // The draft-penalty warning mirrors the server's penalty condition: it is
  // shown exactly while a manipulation draft is open (locally edited or
  // already started on the server), and escalates in the last 15 seconds.
  const draftOpen = canEdit && (changed || !!state.manipulationInProgress);
  const draftUrgent = draftOpen && turnRemainingMs != null && turnRemainingMs <= 15000;
  const wasDraftOpen = useRef(false);
  useEffect(() => {
    // The long explanation covers the whole first draft episode of this
    // mount; later drafts get the persistent short line.
    if (wasDraftOpen.current && !draftOpen) setDraftNoticeSeen(true);
    wasDraftOpen.current = draftOpen;
  }, [draftOpen]);

  const committedFingerprints = new Map(
    state.table.map((meld) => [meld.id, JSON.stringify(meld.tiles)]),
  );
  const fusePct =
    turnRemainingMs == null ? null : Math.max(0, Math.min(100, (turnRemainingMs / 60000) * 100));
  const timeLow = turnRemainingMs != null && turnRemainingMs <= 20000 && turnRemainingMs > 10000;
  const timeCritical = turnRemainingMs != null && turnRemainingMs <= 10000;
  const rackTierSize = 7;
  const rackTier1 = workingRack.slice(0, rackTierSize);
  const rackTier2 = workingRack.slice(rackTierSize);
  const rackOverflow = Math.max(0, workingRack.length - 14);

  return (
    <div
      className={`digital-game ${timeCritical ? 'time-critical' : timeLow ? 'time-low' : ''}`}
    >
      <div className="digital-status-row">
        <span>{t('digitalPool')}: <b>{state.drawPool.length}</b></span>
        <span>{t('digitalRack')}: <b>{state.rackCounts[visibleSeat]}</b></span>
      </div>

      <div className="digital-table" aria-label={t('digitalTable')} dir="ltr">
        {!workingTable.length && <p className="digital-empty">{t('digitalEmptyTable')}</p>}
        {workingTable.map((meld) => {
          const tiles = meld.tiles.map((id) => state.tiles[id]).filter(Boolean);
          const meldValidation = validateMeld(tiles);
          const unchanged =
            committedFingerprints.get(meld.id) === JSON.stringify(meld.tiles);
          const meldState = unchanged
            ? 'committed'
            : meldValidation.ok
              ? 'draft-valid'
              : 'draft-invalid';
          const diagnosis =
            meldState === 'draft-invalid'
              ? diagnoseMeld(state, meld)
              : { culprits: [] as string[], gapAfterIndex: null, tooShort: false };
          const culpritSet = new Set(diagnosis.culprits);
          return (
            <section
              key={`${meld.id}-${shake?.id === meld.id ? shake.key : 'steady'}`}
              data-meld-id={meld.id}
              className={`digital-meld ${meldState} ${shake?.id === meld.id ? 'shake' : ''}`}
            >
              <header>
                <span>
                  {meldValidation.ok
                    ? t(`digital${meldValidation.type === 'run' ? 'Run' : 'Group'}`)
                    : t('digitalMeld')}{' '}
                  · {unchanged ? t('digitalCommitted') : t('digitalDraft')}
                </span>
                {meldState === 'draft-valid' && <span className="digital-meld-valid">✓ {t('digitalValid')}</span>}
                {initialScore !== null && !unchanged && meldValidation.ok && (
                  <span className="digital-meld-chip">+{meldValidation.score}</span>
                )}
              </header>
              <div className="digital-meld-tiles">
                {meld.tiles.map((id, tileIndex) => (
                  <span key={id} className="digital-meld-slot">
                    {renderTile(id, 'table', { meldTiles: tiles, culprit: culpritSet.has(id) })}
                    {diagnosis.gapAfterIndex === tileIndex && (
                      <span className="digital-gap-chip" aria-hidden="true">?</span>
                    )}
                  </span>
                ))}
                {diagnosis.tooShort && meldState === 'draft-invalid' && (
                  <span className="digital-ghost-tile" aria-hidden="true" />
                )}
              </div>
              {meldState === 'draft-invalid' && (
                <span className="digital-meld-error">{t(meldValidation.ok ? 'invalid-meld' : meldValidation.code)}</span>
              )}
              {canEdit && (
                <button className="digital-mini" disabled={!selected.length} onClick={() => addToMeld(meld.id)}>
                  + {t('digitalAddSelected')}
                </button>
              )}
            </section>
          );
        })}
      </div>

      <div className="digital-selection-bar">
        <span>{t('digitalSelected')}: {selected.length}</span>
        <button disabled={!canEdit || !selected.length} onClick={newMeld}>{t('digitalNewMeld')}</button>
        <button disabled={!canEdit || !selected.length || selected.some((id) => !startRack.has(id))} onClick={returnToRack}>{t('digitalReturnRack')}</button>
        <button disabled={!canEdit || selected.length !== 1} onClick={() => shiftSelected(-1)}>◀</button>
        <button disabled={!canEdit || selected.length !== 1} onClick={() => shiftSelected(1)}>▶</button>
        <button disabled={!selected.length} onClick={() => setSelected([])}>{t('clear')}</button>
      </div>

      <div className="digital-rack-wrap">
        {fusePct !== null && (
          <div
            className={`digital-fuse ${timeCritical ? 'critical' : timeLow ? 'low' : ''}`}
            aria-hidden="true"
          >
            <div className="digital-fuse-fill" style={{ width: `${fusePct}%` }} />
          </div>
        )}
        <div className="digital-rack-head">
          <strong>{canEdit ? t('yourTurn') : t('digitalYourRack')}</strong>
          <span>
            <button onClick={() => sortRack('number')}>{t('digitalSortNumber')}</button>
            <button onClick={() => sortRack('color')}>{t('digitalSortColor')}</button>
          </span>
        </div>
        <div className="digital-rack">
          <div className="digital-rack-tier">{rackTier1.map((id) => renderTile(id, 'rack'))}</div>
          <div className="digital-rack-tier">{rackTier2.map((id) => renderTile(id, 'rack'))}</div>
          {rackOverflow > 0 && <span className="digital-rack-overflow">+{rackOverflow}</span>}
        </div>
      </div>

      {draftOpen && (
        <p className={`digital-draft-warning ${draftUrgent ? 'urgent' : ''}`} role="status">
          {draftUrgent
            ? t('digitalDraftWarningUrgent')
            : draftNoticeSeen
              ? t('digitalDraftWarning')
              : t('digitalDraftWarningLong')}
        </p>
      )}
      <div className="digital-actions">
        <button
          className="digital-draw"
          disabled={!canEdit || changed}
          onClick={() => onMove(poolEmpty ? { type: 'pass' } : { type: 'draw' })}
        >
          {poolEmpty ? passLabel : t('digitalDraw')}
        </button>
        <button disabled={!canEdit || !changed} onClick={reset}>{t('digitalCancelChanges')}</button>
        {initialScore !== null && (
          <span className={`digital-opening ${initialScore >= 30 ? 'ready' : ''}`} dir="ltr">
            <span className="digital-opening-label">{t('digitalOpening')}</span>
            <span className="digital-opening-bar">
              <span
                className="digital-opening-fill"
                style={{ width: `${Math.min(100, (initialScore / 30) * 100)}%` }}
              />
            </span>
            <b>{initialScore >= 30 ? '✓ ' : ''}{initialScore}/30</b>
          </span>
        )}
        <button
          className={`digital-commit ${changed && (!validation.ok || !tableValidation.ok) ? 'invalid' : ''}`}
          disabled={!canEdit || !changed}
          onClick={attemptCommit}
        >
          {t('digitalCommit')}
        </button>
      </div>
      {changed && !validation.ok && <p className="digital-error" role="status">{t(validation.code)}</p>}
      {!tableValidation.ok && <p className="digital-error" role="status">{t(tableValidation.code)}</p>}
    </div>
  );
}