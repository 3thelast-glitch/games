import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import { AbaloneBoard } from '../packages/games/abalone/ui.tsx';
import { QuoridorBoard } from '../packages/games/quoridor/ui.tsx';
import { createAbalone, type AbaloneMove } from '../packages/games/abalone/state.ts';
import { createQuoridor, type QuoridorMove } from '../packages/games/quoridor/state.ts';
import { createChess } from '../packages/games/chess/state.ts';
import type { ChessMoveReview } from '../packages/games/chess/review.ts';
import { applyQuoridor } from '../packages/games/quoridor/rules.ts';
import { applyAbalone } from '../packages/games/abalone/rules.ts';
import { I18n } from '../apps/mobile/src/i18n.tsx';
import { Modal } from '../apps/mobile/src/components.tsx';
import { MatchPage, type MatchPageProps } from '../apps/mobile/src/MatchPage.tsx';
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  location: dom.window.location,
  HTMLElement: dom.window.HTMLElement,
  HTMLDialogElement: dom.window.HTMLDialogElement,
  MutationObserver: dom.window.MutationObserver,
  matchMedia: () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, 'navigator', {
  value: dom.window.navigator,
  configurable: true,
});
dom.window.HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute('open', '');
};
dom.window.HTMLDialogElement.prototype.close = function () {
  this.removeAttribute('open');
};
const { render, fireEvent, cleanup } = await import('@testing-library/react');
const { ModeDialog } = await import('../apps/mobile/src/pages.tsx');
afterEach(() => cleanup());
const t = (key: string) => key;
test('Abalone UI emits a legal selected move and prevents selecting the opponent', () => {
  let move: AbaloneMove | undefined;
  const state = createAbalone(),
    view = render(<AbaloneBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />);
  const opposing = view.getByRole('button', {
    name: 'player2 0,-4',
  }) as HTMLButtonElement;
  assert.ok(opposing.disabled);
  fireEvent.click(view.getByRole('button', { name: 'player1 -2,2' }));
  assert.equal(
    view.getByRole('button', { name: 'player1 -2,2' }).getAttribute('aria-pressed'),
    'true',
  );
  fireEvent.click(view.getByRole('button', { name: 'turn ↖' }));
  assert.deepEqual(move, { marbles: [[-2, 2]], direction: 4 });
  view.rerender(
    <AbaloneBoard
      state={applyAbalone(state, move!)}
      disabled={false}
      onMove={(m) => (move = m)}
      t={t}
    />,
  );
  assert.ok((view.getByRole('button', { name: 'clear' }) as HTMLButtonElement).disabled);
});
test('Quoridor wall preview does not commit until confirmed and consumes one wall', () => {
  let move: QuoridorMove | undefined;
  const state = createQuoridor(),
    view = render(
      <QuoridorBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />,
    );
  fireEvent.click(view.getByRole('button', { name: 'placeWall 10' }));
  fireEvent.click(view.getByRole('button', { name: 'placeWall 4,4' }));
  assert.equal(move, undefined);
  assert.equal(view.container.querySelectorAll('.wall-preview').length, 1);
  assert.ok(view.getByText('validWall'));
  fireEvent.click(view.getByRole('button', { name: 'confirmWall' }));
  assert.deepEqual(move, {
    kind: 'wall',
    wall: { row: 3, col: 3, orientation: 'h' },
  });
  const next = applyQuoridor(state, move!);
  assert.equal(next.remaining[0], 9);
  view.rerender(<QuoridorBoard state={next} disabled={false} onMove={(m) => (move = m)} t={t} />);
  assert.equal(view.container.querySelectorAll('.wall-preview').length, 0);
});
test('Quoridor displays the blocked-path reason and disables confirmation', () => {
  const state = createQuoridor();
  state.pawns[0] = [8, 0];
  state.walls = [{ row: 6, col: 0, orientation: 'h', owner: 0 }];
  const view = render(
    <QuoridorBoard
      state={state}
      disabled={false}
      onMove={() => assert.fail('Illegal wall was emitted')}
      t={t}
    />,
  );
  fireEvent.click(view.getByRole('button', { name: 'placeWall 10' }));
  fireEvent.click(view.getByRole('button', { name: 'vertical' }));
  fireEvent.click(view.getByRole('button', { name: 'placeWall 8,2' }));
  assert.ok(view.getByText('path-blocked'));
  assert.ok((view.getByRole('button', { name: 'confirmWall' }) as HTMLButtonElement).disabled);
});
test('Arabic move controls render Arabic while board coordinates remain fixed', () => {
  const state = createQuoridor();
  const view = render(
    <I18n lang="ar">
      <Modal title="طريقة اللعب" onClose={() => {}}>
        <p>تجربة</p>
      </Modal>
    </I18n>,
  );
  assert.ok(view.getByRole('dialog', { name: 'طريقة اللعب' }));
  assert.ok(view.getByRole('button', { name: 'إغلاق' }));
  view.unmount();
  const board = render(
    <QuoridorBoard
      state={state}
      disabled={false}
      onMove={() => {}}
      t={(k) => (k === 'movePawn' ? 'تحريك البيدق' : k === 'placeWall' ? 'وضع جدار' : k)}
    />,
  );
  assert.ok(board.getByRole('button', { name: 'تحريك البيدق 8,5' }));
  assert.equal(board.container.querySelector('svg')?.getAttribute('style'), 'direction: ltr;');
});
function matchProps(mode: 'local' | 'ai' | 'online'): MatchPageProps {
  return {
    id: 'm1',
    state: createQuoridor(),
    mode,
    ranked: mode === 'online',
    players: [
      { id: 'a', name: 'Alice', avatar: 'orbit', rating: 1000, rank: 'Silver' },
      { id: 'b', name: 'Bob', avatar: 'comet', rating: 1000, rank: 'Silver' },
    ],
    self: 0,
    clocks: [600000, 600000],
    turnStartedAt: 1000,
    now: 2000,
    createdAt: 1000,
    endedAt: null,
    result: null,
    disabled: false,
    pending: false,
    canUndo: true,
    sound: false,
    connectionStatus: 'connected',
    disconnected: false,
    graceSeconds: 60,
    drawOffer: null,
    rematchWaiting: false,
    emote: null,
    onMove: () => {},
    onUndo: () => {},
    onRestart: () => {},
    onResign: () => {},
    onDraw: () => {},
    onDrawAnswer: () => {},
    onRematch: () => {},
    onHome: () => {},
    onSound: () => {},
    onEmote: () => {},
  };
}
test('online match has no undo or restart; local match exposes both', () => {
  const view = render(
    <I18n lang="en">
      <MatchPage {...matchProps('online')} />
    </I18n>,
  );
  assert.equal(view.queryByRole('button', { name: 'Undo' }), null);
  assert.equal(view.queryByRole('button', { name: 'Restart' }), null);
  view.rerender(
    <I18n lang="en">
      <MatchPage {...matchProps('local')} />
    </I18n>,
  );
  assert.ok(view.getByRole('button', { name: 'Undo' }));
  assert.ok(view.getByRole('button', { name: 'Restart' }));
});

test('local chess presents player two toward the opposite physical seat', () => {
  const props = matchProps('local');
  props.state = createChess();
  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  const match = view.container.querySelector<HTMLElement>('.match-page[data-game="chess"]');
  assert.ok(match);
  assert.equal(match?.dataset.mode, 'local');

  const topPanel = view.container.querySelector<HTMLElement>(
    '.multiplayer-opponents .player-panel.player-1.tabletop-facing-panel',
  );
  assert.ok(topPanel);
  assert.match(topPanel?.textContent ?? '', /Bob/);

  const bottomPanel = view.container.querySelector<HTMLElement>(
    '.board-column > .player-panel.player-0',
  );
  assert.ok(bottomPanel);
  assert.match(bottomPanel?.textContent ?? '', /Alice/);

  const clockDock = view.container.querySelector<HTMLElement>('.chess-tabletop-clocks');
  assert.ok(clockDock);
  assert.equal(view.container.querySelector('.match-guide'), null);
  const blackClock = clockDock?.querySelector<HTMLElement>('.chess-black-clock');
  const whiteClock = clockDock?.querySelector<HTMLElement>('.chess-white-clock');
  assert.ok(blackClock);
  assert.ok(whiteClock);
  assert.match(blackClock?.textContent ?? '', /Black/);
  assert.match(blackClock?.textContent ?? '', /Bob/);
  assert.match(blackClock?.textContent ?? '', /10:00/);
  assert.match(whiteClock?.textContent ?? '', /White/);
  assert.match(whiteClock?.textContent ?? '', /Alice/);
  assert.match(whiteClock?.textContent ?? '', /9:59/);
  assert.ok(whiteClock?.classList.contains('active'));

  const blackTurn = createChess();
  blackTurn.turn = 1;
  props.state = blackTurn;
  view.rerender(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );
  assert.ok(view.container.querySelector('.turn-banner.player-1.tabletop-facing-banner'));
  const blackTurnClock = view.container.querySelector<HTMLElement>('.chess-black-clock');
  const whiteWaitingClock = view.container.querySelector<HTMLElement>('.chess-white-clock');
  assert.ok(blackTurnClock?.classList.contains('active'));
  assert.ok(!whiteWaitingClock?.classList.contains('active'));
  assert.match(blackTurnClock?.textContent ?? '', /9:59/);
  assert.match(whiteWaitingClock?.textContent ?? '', /10:00/);
});
test('chess removes the persistent rules card but keeps rules available on demand', () => {
  const props = matchProps('online');
  props.state = createChess();
  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  assert.equal(view.container.querySelector('.match-guide'), null);
  const rulesButton = view.getByRole('button', { name: 'How to play' });
  fireEvent.click(rulesButton);
  assert.ok(view.getByRole('dialog', { name: 'How to play · Chess' }));
  assert.ok(view.getByText(/Standard Chess on an 8×8 board/));
});

test('chess shows live move evaluation and final player/game ratings', () => {
  const props = matchProps('local');
  const state = createChess();
  state.ply = 2;
  state.turn = 0;
  props.state = state;
  const reviews: ChessMoveReview[] = [
    {
      player: 0,
      ply: 1,
      move: { from: 52, to: 36 },
      notation: 'e2–e4',
      grade: 'best',
      accuracy: 100,
      centipawnLoss: 0,
      bestMove: { from: 52, to: 36 },
      bestNotation: 'e2–e4',
      evaluationAfter: { centipawns: 35, mate: null, whitePercent: 53 },
      strategicAfter: {
        white: {
          material: 50,
          kingSafety: 55,
          centerControl: 70,
          development: 62,
          pieceActivity: 64,
          pawnStructure: 58,
          space: 61,
          initiative: 66,
          passedPawns: 35,
          endgame: 50,
        },
        black: {
          material: 50,
          kingSafety: 52,
          centerControl: 48,
          development: 45,
          pieceActivity: 49,
          pawnStructure: 56,
          space: 44,
          initiative: 48,
          passedPawns: 35,
          endgame: 50,
        },
      },
    },
    {
      player: 1,
      ply: 2,
      move: { from: 10, to: 26 },
      notation: 'c7–c5',
      grade: 'excellent',
      accuracy: 92,
      centipawnLoss: 15,
      bestMove: { from: 10, to: 26 },
      bestNotation: 'c7–c5',
      evaluationAfter: { centipawns: 18, mate: null, whitePercent: 51 },
      strategicAfter: {
        white: {
          material: 50,
          kingSafety: 55,
          centerControl: 64,
          development: 62,
          pieceActivity: 60,
          pawnStructure: 58,
          space: 57,
          initiative: 52,
          passedPawns: 35,
          endgame: 50,
        },
        black: {
          material: 50,
          kingSafety: 54,
          centerControl: 60,
          development: 58,
          pieceActivity: 57,
          pawnStructure: 57,
          space: 54,
          initiative: 56,
          passedPawns: 35,
          endgame: 50,
        },
      },
    },
  ];
  props.chessReviews = reviews;
  props.chessRepertoire = { white: 'e4', black: 'sicilian' };
  props.onChessRepertoireChange = () => {};

  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  assert.ok(view.getByText('CHESS ASSISTANT'));
  assert.ok(view.getByText('Latest move evaluation'));
  assert.ok(view.getByText('Evaluation'));
  assert.ok(view.getByRole('meter', { name: 'Evaluation' }));
  assert.ok(view.getByText('Strategic indicators'));
  assert.ok(view.getByText('Center control'));
  assert.equal(view.queryByText('OPENING EXPLORER'), null);

  fireEvent.click(view.getByRole('tab', { name: 'Opening' }));
  assert.ok(view.getByText('OPENING EXPLORER'));
  assert.ok(view.getAllByText('Sicilian Defence').length >= 1);
  assert.ok(view.getByText('B20'));

  fireEvent.click(view.getByRole('tab', { name: 'Repertoire' }));
  assert.ok(view.getByText('Your repertoire'));

  fireEvent.click(view.getByRole('tab', { name: 'Coach' }));
  assert.ok(view.getByText('STRATEGIC PLAN'));
  assert.ok(view.getByText('Recommended move'));
  assert.ok(view.container.querySelector('.chess-plan-overlay'));

  fireEvent.click(view.getByRole('tab', { name: 'Analysis' }));
  assert.ok(view.getAllByText('Excellent').length >= 1);
  assert.ok(view.getAllByText('c7–c5').length >= 1);
  assert.ok(view.getAllByText('92%').length >= 1);

  props.result = { winner: 0, reason: 'checkmate', ratingDelta: [0, 0] };
  props.endedAt = 61000;
  view.rerender(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  assert.ok(view.getByText('Game quality'));
  assert.ok(view.getByText('Final evaluation'));
  assert.ok(view.getByText('Turning point'));
  assert.ok(view.getByText('Final position profile'));
  assert.ok(view.getByText('96%'));
  assert.equal(view.getAllByText('Accuracy', { exact: true }).length, 2);
  assert.ok(view.getAllByText('Alice').length >= 1);
  assert.ok(view.getAllByText('Bob').length >= 1);
  assert.equal(view.getAllByText('Reviewed moves: 1').length, 2);
});

test('chess AI coach shows the selected training focus and persona without cluttering other tabs', () => {
  const props = matchProps('ai');
  const state = createChess();
  state.ply = 1;
  state.turn = 1;
  props.state = state;
  props.chessAi = {
    style: 'aggressive',
    coach: true,
    focus: 'center',
    minutes: null,
  };
  props.chessReviews = [
    {
      player: 0,
      ply: 1,
      move: { from: 52, to: 36 },
      notation: 'e2–e4',
      grade: 'best',
      accuracy: 100,
      centipawnLoss: 0,
      bestMove: { from: 52, to: 36 },
      bestNotation: 'e2–e4',
      strategicAfter: {
        white: {
          material: 50,
          kingSafety: 55,
          centerControl: 70,
          development: 62,
          pieceActivity: 64,
          pawnStructure: 58,
          space: 61,
          initiative: 66,
          passedPawns: 35,
          endgame: 50,
        },
        black: {
          material: 50,
          kingSafety: 52,
          centerControl: 48,
          development: 45,
          pieceActivity: 49,
          pawnStructure: 56,
          space: 44,
          initiative: 48,
          passedPawns: 35,
          endgame: 50,
        },
      },
    },
  ];

  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  assert.ok(view.getByText('Aggressive'));
  assert.ok(view.getByText('Center control'));
  assert.ok(view.getByText('70/100'));
  assert.ok(view.getByText(/Fight for e4, d4, e5, and d5/));
  assert.equal(view.queryByText('OPENING EXPLORER'), null);
  fireEvent.click(view.getByRole('tab', { name: 'Opening' }));
  assert.ok(view.getByText('OPENING EXPLORER'));
  assert.equal(view.queryByText(/Fight for e4, d4, e5, and d5/), null);
});

test('chess AI setup exposes time, real difficulty, personas, and training focus', () => {
  let started:
    | {
        mode: string;
        difficulty: string;
        chessAi: unknown;
      }
    | undefined;
  const view = render(
    <I18n lang="en">
      <ModeDialog
        gameId="chess"
        initialMode="ai"
        onClose={() => {}}
        onStart={(mode, difficulty, _ranked, _players, _turn, _code, chessAi) => {
          started = { mode, difficulty, chessAi };
        }}
        guest={false}
        onSignIn={() => {}}
        busy={false}
      />
    </I18n>,
  );

  assert.ok(view.getByText('Match time'));
  assert.ok(view.getByRole('button', { name: 'No time limit' }));
  assert.ok(view.getByText('Bot playing style'));
  assert.ok(view.getByText('Training coach'));
  assert.ok(view.getByText('Beginner guidance'));
  assert.ok(view.getByRole('button', { name: /Full guidance/i }));
  fireEvent.click(view.getByRole('button', { name: 'No time limit' }));
  fireEvent.click(view.getByRole('button', { name: /Aggressive/i }));
  fireEvent.click(view.getByRole('button', { name: 'Tactical play' }));
  fireEvent.click(view.getByRole('button', { name: 'Hard' }));
  fireEvent.click(view.getByRole('button', { name: 'Start match' }));

  assert.equal(started?.mode, 'ai');
  assert.equal(started?.difficulty, 'hard');
  assert.deepEqual(started?.chessAi, {
    style: 'aggressive',
    coach: true,
    focus: 'tactics',
    minutes: null,
    guidance: 'full',
  });
});

test('untimed chess AI hides both player clocks', () => {
  const props = matchProps('ai');
  props.state = createChess();
  props.timeControl = { mode: 'none' };
  props.clocks = [0, 0];
  props.chessAi = {
    style: 'balanced',
    coach: true,
    focus: 'development',
    minutes: null,
  };

  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  assert.equal(view.container.querySelectorAll('.match-clock').length, 0);
  assert.equal(view.queryByText('00:00'), null);
});

test('ranked online chess hides engine analysis until the game ends', () => {
  const props = matchProps('online');
  props.state = createChess();
  props.ranked = true;
  props.chessReviews = [];
  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );

  assert.equal(view.queryByText('Latest move evaluation'), null);
  assert.equal(view.queryByRole('meter', { name: 'Evaluation' }), null);
  assert.equal(view.queryByText('OPENING EXPLORER'), null);
  assert.equal(view.queryByText('STRATEGIC PLAN'), null);
  assert.equal(view.container.querySelector('.chess-plan-overlay'), null);
  assert.ok(view.getByText('Live analysis disabled'));
  assert.ok(view.getByText(/unlocks only after the game ends/));
});

test('result screen identifies winner, reason, rating and rematch', () => {
  const props = matchProps('online');
  props.result = { winner: 0, reason: 'goal', ratingDelta: [16, -16] };
  props.endedAt = 61000;
  const view = render(
    <I18n lang="en">
      <MatchPage {...props} />
    </I18n>,
  );
  assert.ok(view.getByRole('dialog', { name: 'Victory!' }));
  assert.ok(view.getByText('Destination row reached.'));
  assert.ok(view.getByText('+16'));
  assert.ok(view.getByRole('button', { name: 'Rematch' }));
});

import { CheckersBoard } from '../packages/games/checkers/ui.tsx';
import { GomokuBoard } from '../packages/games/gomoku/ui.tsx';
import { MorrisBoard } from '../packages/games/nine-mens-morris/ui.tsx';
import { ConnectFourBoard } from '../packages/games/connect-four/ui.tsx';
import { createCheckers, type CheckersMove } from '../packages/games/checkers/state.ts';
import { createGomoku, type GomokuMove } from '../packages/games/gomoku/state.ts';
import { createMorris, type MorrisMove } from '../packages/games/nine-mens-morris/state.ts';
import { createConnectFour, type ConnectFourMove } from '../packages/games/connect-four/state.ts';
import { checkersEngine } from '../packages/games/checkers/rules.ts';
import { gomokuEngine } from '../packages/games/gomoku/rules.ts';
import { morrisEngine } from '../packages/games/nine-mens-morris/rules.ts';
import { connectFourEngine } from '../packages/games/connect-four/rules.ts';
import { games } from '../packages/games/registry.ts';
import { gameInfo, upcoming } from '../apps/mobile/src/gameViews.tsx';

test('Checkers UI selects a piece, highlights destinations and emits a legal move', () => {
  const state = createCheckers();
  let move: CheckersMove | undefined;
  const view = render(
    <CheckersBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />,
  );
  assert.ok((view.getByRole('button', { name: 'player2 1,2' }) as HTMLButtonElement).disabled);
  fireEvent.click(view.getByRole('button', { name: 'player1 6,1' }));
  assert.equal(
    view.getByRole('button', { name: 'player1 6,1' }).getAttribute('aria-pressed'),
    'true',
  );
  fireEvent.click(view.getByRole('button', { name: 'emptyCell 5,2' }));
  assert.deepEqual(move, { from: 40, to: 33 });
  view.rerender(
    <CheckersBoard
      state={checkersEngine.apply(state, move!)}
      disabled={false}
      onMove={(m) => (move = m)}
      t={t}
    />,
  );
  assert.equal(view.container.querySelectorAll('[aria-pressed="true"]').length, 0);
});

test('Checkers UI locks the captured piece until the chain completes', () => {
  const state = createCheckers();
  state.board.fill(null);
  state.board[40] = { owner: 0, king: false };
  state.board[44] = { owner: 0, king: false };
  state.board[33] = { owner: 1, king: false };
  state.board[19] = { owner: 1, king: false };
  const next = checkersEngine.apply(state, { from: 40, to: 26 });
  let move: CheckersMove | undefined;
  const view = render(
    <CheckersBoard state={next} disabled={false} onMove={(m) => (move = m)} t={t} />,
  );
  assert.ok(view.getByText('continueCapture'));
  assert.ok((view.getByRole('button', { name: 'player1 6,5' }) as HTMLButtonElement).disabled);
  fireEvent.click(view.getByRole('button', { name: 'emptyCell 2,5' }));
  assert.deepEqual(move, { from: 26, to: 12 });
});

test('Gomoku preview requires confirmation and clears after an accepted move', () => {
  const state = createGomoku();
  let move: GomokuMove | undefined;
  const view = render(
    <GomokuBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />,
  );
  fireEvent.click(view.getByRole('button', { name: 'placeStone 8,8' }));
  assert.equal(move, undefined);
  fireEvent.click(view.getByRole('button', { name: 'confirmStone' }));
  assert.deepEqual(move, { row: 7, col: 7 });
  view.rerender(
    <GomokuBoard
      state={gomokuEngine.apply(state, move!)}
      disabled={false}
      onMove={(m) => (move = m)}
      t={t}
    />,
  );
  assert.ok((view.getByRole('button', { name: 'confirmStone' }) as HTMLButtonElement).disabled);
  assert.ok((view.getByRole('button', { name: 'player1 8,8' }) as HTMLButtonElement).disabled);
});

test('Morris UI switches from placing to capturing and protects pieces in a mill', () => {
  let state = createMorris();
  state.board[0] = 0;
  state.board[1] = 0;
  for (const i of [8, 9, 10, 4]) state.board[i] = 1;
  let move: MorrisMove | undefined;
  const view = render(
    <MorrisBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />,
  );
  fireEvent.click(view.getByRole('button', { name: 'emptyCell 3' }));
  assert.deepEqual(move, { kind: 'place', to: 2 });
  state = morrisEngine.apply(state, move!);
  view.rerender(<MorrisBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />);
  assert.ok(view.getByText('morrisCaptureHint'));
  // Morris upgrade (Claude P0): a protected piece is no longer disabled —
  // tapping it answers with the reason and flashes its mill, so no tap is
  // ever silent. The capture itself remains restricted to legal targets.
  fireEvent.click(view.getByRole('button', { name: 'player2 9' }));
  assert.deepEqual(move, { kind: 'place', to: 2 });
  assert.ok(view.getByText('mrProtected'));
  fireEvent.click(view.getByRole('button', { name: 'player2 5' }));
  assert.deepEqual(move, { kind: 'capture', at: 4 });
});

test('Connect Four UI drops a disc and disables full columns and finished games', () => {
  let state = createConnectFour();
  let move: ConnectFourMove | undefined;
  const view = render(
    <ConnectFourBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />,
  );
  fireEvent.click(view.getByRole('button', { name: 'dropColumn 4' }));
  assert.deepEqual(move, { column: 3 });
  for (let i = 0; i < 6; i++) state = connectFourEngine.apply(state, { column: 3 });
  view.rerender(
    <ConnectFourBoard state={state} disabled={false} onMove={(m) => (move = m)} t={t} />,
  );
  assert.ok((view.getByRole('button', { name: 'dropColumn 4' }) as HTMLButtonElement).disabled);
  view.rerender(
    <ConnectFourBoard state={state} disabled={true} onMove={(m) => (move = m)} t={t} />,
  );
  assert.ok(view.getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled));
});

for (const id of ['checkers', 'gomoku', 'nineMensMorris', 'connectFour', 'reversi']) {
  test(`${id}: available in the catalog, bilingual match resources and board controls lock online`, () => {
    assert.ok(gameInfo.some((g) => g.id === id));
    assert.ok(!upcoming.includes(id));
    const props = matchProps('online');
    props.state = games.get(id).create();
    props.disabled = true;
    const view = render(
      <I18n lang="ar">
        <MatchPage {...props} />
      </I18n>,
    );
    assert.ok(
      view.getByText(
        id === 'gomoku'
          ? 'خمس قطع تحسمها'
          : id === 'checkers'
            ? 'كل قفزة تصنع الفارق'
            : id === 'nineMensMorris'
              ? 'ضع. حرّك. اقفز.'
              : id === 'reversi'
                ? 'اقلب الصفوف. امتلك الزوايا.'
                : 'أربع قطع للفوز',
      ),
    );
    const board = view.container.querySelector('.classic-game')!;
    assert.ok(Array.from(board.querySelectorAll('button')).every((b) => b.disabled));
    assert.ok(board.querySelector('[dir="ltr"]'));
    props.result = { winner: null, reason: 'threefold-repetition', ratingDelta: [0, 0] };
    view.rerender(
      <I18n lang="en">
        <MatchPage {...props} />
      </I18n>,
    );
    assert.ok(view.getByText('The same position occurred three times.'));
  });
}

test('offline AI and local matches offer optional academy, never ranked or casual online', () => {
  const view = render(
    <I18n lang="en"><MatchPage {...matchProps('ai')} /></I18n>,
  );
  const panel = view.container.querySelector('[data-testid="academy-panel"]');
  assert.ok(panel);
  assert.ok(view.getByRole('button', { name: /Explore strategy/ }));
  fireEvent.click(view.getByRole('button', { name: /Explore strategy/ }));
  assert.ok(view.getByText(/Plan a direct route to the opposite side/));
  assert.equal(view.getByRole('button', { name: /Hide strategy/ }).getAttribute('aria-expanded'), 'true');
  view.rerender(<I18n lang="en"><MatchPage {...matchProps('online')} /></I18n>);
  assert.equal(view.container.querySelector('[data-testid="academy-panel"]'), null);
  view.rerender(<I18n lang="en"><MatchPage {...matchProps('local')} /></I18n>);
  assert.ok(view.container.querySelector('[data-testid="academy-panel"]'));
});

test('academy offers Arabic strategy and saves reached practice milestones on this device', () => {
  const state = createQuoridor();
  window.localStorage.removeItem('naqla:academy:v1:quoridor');
  const props = { ...matchProps('ai'), state };
  const view = render(<I18n lang="ar"><MatchPage {...props} /></I18n>);
  fireEvent.click(view.getByRole('button', { name: /استكشف الاستراتيجية/ }));
  assert.ok(view.getByText(/خطط لأقصر طريق إلى الجهة المقابلة/));
  assert.match(view.container.querySelector('.academy-progress')?.textContent ?? '', /0\/3/);
  view.rerender(
    <I18n lang="ar">
      <MatchPage {...props} state={{ ...state, ply: 5 }} />
    </I18n>,
  );
  assert.match(view.container.querySelector('.academy-progress')?.textContent ?? '', /2\/3/);
  assert.equal(window.localStorage.getItem('naqla:academy:v1:quoridor'), '2');
  view.rerender(<I18n lang="ar"><MatchPage {...props} state={state} /></I18n>);
  assert.match(view.container.querySelector('.academy-progress')?.textContent ?? '', /2\/3/);
  window.localStorage.removeItem('naqla:academy:v1:quoridor');
});
