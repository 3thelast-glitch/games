import { CheckersBoard } from '../../../packages/games/checkers/ui.tsx';
import type { CheckersState } from '../../../packages/games/checkers/state.ts';
import { GomokuBoard } from '../../../packages/games/gomoku/ui.tsx';
import type { GomokuState } from '../../../packages/games/gomoku/state.ts';
import { ConnectFourBoard } from '../../../packages/games/connect-four/ui.tsx';
import type { ConnectFourState } from '../../../packages/games/connect-four/state.ts';
import { MorrisBoard } from '../../../packages/games/nine-mens-morris/ui.tsx';
import type { MorrisState } from '../../../packages/games/nine-mens-morris/state.ts';
import { ReversiBoard } from '../../../packages/games/reversi/ui.tsx';
import type { ReversiState } from '../../../packages/games/reversi/state.ts';
import { DigitalGameBoard } from '../../../packages/games/digital-game/ui.tsx';
import type { DigitalGameState } from '../../../packages/games/digital-game/state.ts';
import type { BaseState, Seat } from '../../../packages/core/src/game.ts';
import { AbaloneBoard } from '../../../packages/games/abalone/ui.tsx';
import type { AbaloneState } from '../../../packages/games/abalone/state.ts';
import { QuoridorBoard } from '../../../packages/games/quoridor/ui.tsx';
import type { QuoridorState } from '../../../packages/games/quoridor/state.ts';
import { ChessBoard } from '../../../packages/games/chess/ui.tsx';
import type { ChessState } from '../../../packages/games/chess/state.ts';
import type { ChessGuidanceSuggestion } from '../../../packages/games/chess/guidance.ts';
import type { ChessPlanHint } from '../../../packages/games/chess/review.ts';
import { DotsAndBoxesBoard } from '../../../packages/games/dots-and-boxes/ui.tsx';
import type { DotsAndBoxesState } from '../../../packages/games/dots-and-boxes/state.ts';
import { DominoesBoard } from '../../../packages/games/dominoes/ui.tsx';
import type { DominoesState } from '../../../packages/games/dominoes/state.ts';
import { NavalBattleBoard } from '../../../packages/games/naval-battle/ui.tsx';
import type { NavalBattleState } from '../../../packages/games/naval-battle/state.ts';
interface Props {
  state: BaseState;
  disabled: boolean;
  onMove: (move: unknown) => void;
  t: (key: string) => string;
  mode?: 'local' | 'ai' | 'online';
  chessPlan?: ChessPlanHint | null;
  chessGuidance?: ChessGuidanceSuggestion | null;
  chessGuidanceReveal?: 'cue' | 'piece' | 'move';
  connectFourBoard?: {
    moveNumbers?: boolean;
    onJumpToPly?: (ply: number) => void;
    threatsMode?: 'on' | 'off' | 'toggle';
  };
  digitalBoard?: {
    turnRemainingMs?: number | null;
  };
}
export const gameViews: Record<string, (props: Props) => React.ReactNode> = {
  nineMensMorris: (props) => <MorrisBoard {...props} state={props.state as MorrisState} />,
  connectFour: (props) => (
    <ConnectFourBoard
      state={props.state as ConnectFourState}
      disabled={props.disabled}
      onMove={props.onMove}
      t={props.t}
      moveNumbers={props.connectFourBoard?.moveNumbers}
      onJumpToPly={props.connectFourBoard?.onJumpToPly}
      threatsMode={props.connectFourBoard?.threatsMode}
    />
  ),
  gomoku: (props) => <GomokuBoard {...props} state={props.state as GomokuState} />,
  checkers: (props) => <CheckersBoard {...props} state={props.state as CheckersState} />,
  reversi: (props) => <ReversiBoard {...props} state={props.state as ReversiState} />,
  digitalGame: (props) => (
    <DigitalGameBoard
      {...props}
      state={props.state as DigitalGameState}
      turnRemainingMs={props.digitalBoard?.turnRemainingMs}
    />
  ),
  abalone: (props) => <AbaloneBoard {...props} state={props.state as AbaloneState} />,
  quoridor: (props) => <QuoridorBoard {...props} state={props.state as QuoridorState} />,
  chess: (props) => (
    <ChessBoard
      {...props}
      state={props.state as ChessState}
      plan={props.chessPlan}
      guidance={props.chessGuidance}
      guidanceReveal={props.chessGuidanceReveal}
    />
  ),
  dotsAndBoxes: (props) => <DotsAndBoxesBoard {...props} state={props.state as DotsAndBoxesState} />,
  dominoes: (props) => (
    <DominoesBoard
      state={props.state as DominoesState}
      disabled={props.disabled}
      onMove={props.onMove}
      t={props.t}
      mode={props.mode}
    />
  ),
  navalBattle: (props) => (
    <NavalBattleBoard
      state={props.state as NavalBattleState}
      disabled={props.disabled}
      onMove={props.onMove}
      t={props.t}
      mode={props.mode}
    />
  ),
};
export const gameInfo = [
  { id: 'supertux', duration: '—', icon: '❄', tag: 'supertuxTag', description: 'supertuxDesc' },
  { id: 'freecivWeb', duration: '—', icon: '🏛', tag: 'freecivWebTag', description: 'freecivWebDesc' },
  { id: 'mindustry', duration: '—', icon: '⚙', tag: 'mindustryTag', description: 'mindustryDesc' },
  { id: 'ludo', duration: '—', icon: '⚄', tag: 'ludoTag', description: 'ludoDesc' },
  { id: 'appleWorm', duration: '5–10', icon: '🍎', tag: 'appleWormTag', description: 'appleWormDesc' },
  { id: 'basketballLine', duration: '2–8', icon: '🏀', tag: 'basketballLineTag', description: 'basketballLineDesc' },
  { id: 'backroomBill', duration: '8–20', icon: '🟨', tag: 'backroomBillTag', description: 'backroomBillDesc' },
  { id: 'arithmetica', duration: '2–5', icon: '➗', tag: 'arithmeticaTag', description: 'arithmeticaDesc' },
  { id: 'survivalBuilder', duration: '15–30', icon: '🏝️', tag: 'survivalBuilderTag', description: 'survivalBuilderDesc' },
  { id: 'towerDestiny', duration: '5–12', icon: '🏰', tag: 'towerDestinyTag', description: 'towerDestinyDesc' },
  { id: 'gasStation', duration: '10–30', icon: '⛽', tag: 'gasStationTag', description: 'gasStationDesc' },
  { id: 'bounce', duration: '∞', icon: '●', tag: 'bounceTag', description: 'bounceDesc' },
  ...[
    { id: 'checkers', duration: '10–20', icon: '◉' },
    { id: 'gomoku', duration: '5–15', icon: '✣' },
    { id: 'nineMensMorris', duration: '10–20', icon: '▣' },
    { id: 'connectFour', duration: '5–10', icon: '⠿' },
    { id: 'reversi', duration: '5–20', icon: '◐' },
    { id: 'dotsAndBoxes', duration: '5–15', icon: '□' },
    { id: 'dominoes', duration: '5–15', icon: '▤' },
    { id: 'navalBattle', duration: '15–30', icon: '⌖' },
  ].map((game) => ({ ...game, tag: `${game.id}Tag`, description: `${game.id}Desc` })),
  {
    id: 'digitalGame',
    duration: '15–40',
    tag: 'digitalGameTag',
    description: 'digitalGameDesc',
    icon: '▥',
  },
  {
    id: 'abalone',
    duration: '15–25',
    tag: 'abaloneTag',
    description: 'abaloneDesc',
    icon: '⬡',
  },
  {
    id: 'quoridor',
    duration: '10–20',
    tag: 'quoridorTag',
    description: 'quoridorDesc',
    icon: '▦',
  },
  {
    id: 'chess',
    duration: '10–45',
    tag: 'chessTag',
    description: 'chessDesc',
    icon: '♞',
  },
];
export const upcoming = ['mancala'];
const resources: Record<
  string,
  (state: BaseState, player: Seat) => { value: string; label: string }
> = {
  abalone: (state, player) => ({
    value: `${(state as AbaloneState).captured[player as 0 | 1]}/6`,
    label: 'captured',
  }),
  quoridor: (state, player) => ({
    value: String((state as QuoridorState).remaining[player as 0 | 1]),
    label: 'walls',
  }),
  digitalGame: (state, player) => ({
    value: String((state as DigitalGameState).rackCounts[player]),
    label: 'digitalTilesLeft',
  }),
  dotsAndBoxes: (state, player) => ({
    value: String((state as DotsAndBoxesState).scores[player as 0 | 1]),
    label: 'boxesClaimed',
  }),
  dominoes: (state, player) => ({
    value: String((state as DominoesState).handCounts[player as 0 | 1]),
    label: 'dominoTiles',
  }),
  navalBattle: (state, player) => ({
    value: String((state as NavalBattleState).remainingShips[player as 0 | 1]),
    label: 'navalShipsRemaining',
  }),
};
export function gameResource(state: BaseState, player: Seat): { value: string; label: string } {
  if (resources[state.gameId]) return resources[state.gameId](state, player);
  const board = (state as CheckersState | GomokuState | MorrisState | ConnectFourState | ReversiState | ChessState).board;
  const count = board.filter((piece) =>
    typeof piece === 'object' && piece !== null ? piece.owner === player : piece === player,
  ).length;
  return { value: String(count), label: state.gameId === 'gomoku' ? 'stones' : 'pieces' };
}
