import { games } from '../../../packages/games/registry.ts';
import { chooseMove } from '../../../packages/core/src/ai.ts';
import type { BaseState, Difficulty } from '../../../packages/core/src/game.ts';
import { chooseChessExpertMove } from '../../../packages/games/chess/expert.ts';
import type { ChessState } from '../../../packages/games/chess/state.ts';
import type { ChessAiStyle } from '../../../packages/games/chess/training.ts';
import { chooseDominoMove } from '../../../packages/games/dominoes/ai.ts';
import type { DominoesState } from '../../../packages/games/dominoes/state.ts';
import { chooseNavalMove } from '../../../packages/games/naval-battle/ai.ts';
import { chooseCheckersExpertMove } from '../../../packages/games/checkers/ai.ts';
import type { CheckersState } from '../../../packages/games/checkers/state.ts';
import { chooseConnectFourExpertMove } from '../../../packages/games/connect-four/expert.ts';
import type { ConnectFourState } from '../../../packages/games/connect-four/state.ts';
import { chooseMorrisExpertMove } from '../../../packages/games/nine-mens-morris/ai.ts';
import type { MorrisState } from '../../../packages/games/nine-mens-morris/state.ts';
import { chooseDotsExpertMove } from '../../../packages/games/dots-and-boxes/ai.ts';
import type { DotsAndBoxesState } from '../../../packages/games/dots-and-boxes/state.ts';
import { chooseAbaloneExpertMove } from '../../../packages/games/abalone/ai.ts';
import type { AbaloneState } from '../../../packages/games/abalone/state.ts';
import { chooseDigitalExpertMove } from '../../../packages/games/digital-game/expert.ts';
import type { DigitalGameState } from '../../../packages/games/digital-game/state.ts';
import type { NavalBattleState } from '../../../packages/games/naval-battle/state.ts';

self.onmessage = (
  event: MessageEvent<{
    state: BaseState;
    difficulty: Difficulty;
    requestId: string;
    chessStyle?: ChessAiStyle;
  }>,
) => {
  try {
    const { state, difficulty, requestId, chessStyle } = event.data;
    const chessLevel =
      difficulty === 'easy'
        ? { budgetMs: 180, maxDepth: 3 }
        : difficulty === 'medium'
          ? { budgetMs: 850, maxDepth: 4 }
          : { budgetMs: 3200, maxDepth: 6 };
    self.postMessage({
      requestId,
      move:
        state.gameId === 'chess'
          ? chooseChessExpertMove(state as ChessState, {
              ...chessLevel,
              style: chessStyle ?? 'balanced',
            })
          : state.gameId === 'connectFour'
            ? chooseConnectFourExpertMove(state as ConnectFourState, difficulty)
          : state.gameId === 'checkers'
            ? difficulty === 'hard'
              ? chooseCheckersExpertMove(state as CheckersState, difficulty)
              : chooseMove(games.get(state.gameId), state, difficulty)
          : state.gameId === 'nineMensMorris'
            ? difficulty === 'hard'
              ? chooseMorrisExpertMove(state as MorrisState, difficulty)
              : chooseMove(games.get(state.gameId), state, difficulty)
          : state.gameId === 'dotsAndBoxes'
            ? difficulty === 'hard'
              ? chooseDotsExpertMove(state as DotsAndBoxesState, difficulty)
              : chooseMove(games.get(state.gameId), state, difficulty)
          : state.gameId === 'abalone'
            ? difficulty === 'hard'
              ? chooseAbaloneExpertMove(state as AbaloneState, difficulty)
              : chooseMove(games.get(state.gameId), state, difficulty)
          : state.gameId === 'digitalGame'
            ? difficulty === 'hard'
              ? chooseDigitalExpertMove(state as DigitalGameState, difficulty)
              : chooseMove(games.get(state.gameId), state, difficulty)
          : state.gameId === 'dominoes'
            ? chooseDominoMove(state as DominoesState, difficulty)
            : state.gameId === 'navalBattle'
              ? chooseNavalMove(state as NavalBattleState, difficulty)
              : chooseMove(games.get(state.gameId), state, difficulty),
    });
  } catch {
    self.postMessage({ requestId: event.data.requestId, error: 'ai-error' });
  }
};
