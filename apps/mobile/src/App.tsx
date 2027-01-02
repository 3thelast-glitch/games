import { useCallback, useEffect, useRef, useState } from 'react';
import type { Difficulty, PlayerCount, Seat } from '../../../packages/core/src/game.ts';
import { OfflineMatch, type OfflineSnapshot } from '../../../packages/core/src/offline.ts';
import {
  bankTimeControl,
  noTimeControl,
  turnTimeControl,
  type TimeControl,
  type TurnTimerSeconds,
} from '../../../packages/core/src/timing.ts';
import type {
  MatchCommand,
  MatchSnapshot,
  Profile,
  PublicPlayer,
  ServerMessage,
} from '../../../packages/core/src/protocol.ts';
import { games } from '../../../packages/games/registry.ts';
import type { ChessMoveReview } from '../../../packages/games/chess/review.ts';
import {
  DEFAULT_CHESS_REPERTOIRE,
  detectChessOpening,
  type ChessRepertoire,
} from '../../../packages/games/chess/opening.ts';
import {
  appendAcceptedChessMove,
  createChessMoveJournal,
  rewindChessMoveJournal,
  type ChessMoveJournal,
} from '../../../packages/games/chess/journal.ts';
import type { ChessMove, ChessState } from '../../../packages/games/chess/state.ts';
import {
  migrateAbaloneState,
  type AbaloneState,
} from '../../../packages/games/abalone/state.ts';
import {
  normalizeChessAiSessionConfig,
  type ChessAiSessionConfig,
} from '../../../packages/games/chess/training.ts';
import { Avatar, Icon, Logo, Modal, NoticeContext } from './components.tsx';
import {
  HomePage,
  ProfilePage,
  LeaderboardPage,
  SettingsPage,
  ModeDialog,
  AuthDialog,
  PasswordResetDialog,
  WaitingDialog,
  type PlayMode,
  type LocalHistory,
} from './pages.tsx';
import { MatchPage } from './MatchPage.tsx';
import { requestConnectFourAiMove, type AiWorkerLike } from './connectFourAi.ts';
import type { ConnectFourState } from '../../../packages/games/connect-four/state.ts';
import { analyzeConnectFourLoss } from '../../../packages/games/connect-four/review.ts';
import type { DigitalGameState } from '../../../packages/games/digital-game/state.ts';
import { digitalCanTakeback as digitalTakebackAllowed } from '../../../packages/games/digital-game/takeback.ts';
import { requestDigitalAiMove } from './digitalAi.ts';
import { ChessTrainerPage } from './ChessTrainerPage.tsx';
import { ChessArchivePage } from './ChessArchivePage.tsx';
import { LanPage } from './LanPage.tsx';
import { LudoPage } from './LudoPage.tsx';
import { AppleWormPage } from './AppleWormPage.tsx';
import { requestGameFullscreen } from './immersive-game.ts';
import { BasketballLinePage } from './BasketballLinePage.tsx';
import { BackroomBillPage } from './BackroomBillPage.tsx';
import { ArithmeticaPage } from './ArithmeticaPage.tsx';
import { SurvivalBuilderPage } from './SurvivalBuilderPage.tsx';
import { TowerDestinyPage } from './TowerDestinyPage.tsx';
import { GasStationPage } from './GasStationPage.tsx';
import { BouncePage } from './BouncePage.tsx';
import { CommunityGamesPage, isCommunityGameId, type CommunityGameId } from './CommunityGamesPage.tsx';
import { lan } from './lan.ts';
import {
  archiveAnalysisStatus,
  chessArchive,
  type ChessArchiveRecord,
} from './chessArchive.ts';
import { I18n, useI18n } from './i18n.tsx';
import { api, connection, onlineServerConfigured, serverURL } from './network.ts';
import {
  defaults,
  feedback,
  isNative,
  listenAuth,
  openAuth,
  storage,
  type Settings,
} from './platform.ts';
type Page =
  | 'library'
  | 'arena'
  | 'profile'
  | 'settings'
  | 'match'
  | 'chessTrainer'
  | 'chessArchive'
  | 'lan'
  | 'ludo'
  | 'appleWorm'
  | 'basketballLine'
  | 'backroomBill'
  | 'arithmetica'
  | 'survivalBuilder'
  | 'towerDestiny'
  | 'gasStation'
  | 'bounce'
  | CommunityGameId;
/** Per-session Connect Four vs-AI bookkeeping (take-backs, recovery notice). */
interface ConnectFourSessionMeta {
  takebacks: number;
  /** Set at the first Medium take-back: the game no longer counts as rated. */
  casual?: boolean;
  /** The worker-recovery notice is shown at most once per game. */
  recoveredNotice?: boolean;
}
/** Per-session Digital Game vs-AI bookkeeping (take-backs, recovery notice). */
interface DigitalSessionMeta {
  takebacks: number;
  /** The worker-recovery notice is shown at most once per game. */
  recoveredNotice?: boolean;
}
interface OfflineSession {
  id: string;
  controller: OfflineMatch;
  difficulty: Difficulty;
  chessAi?: ChessAiSessionConfig;
  chessJournal?: ChessMoveJournal;
  connectFour?: ConnectFourSessionMeta;
  digital?: DigitalSessionMeta;
}
interface SavedOffline {
  id: string;
  gameId: string;
  mode: 'local' | 'ai';
  difficulty: Difficulty;
  chessAi?: ChessAiSessionConfig;
  chessJournal?: ChessMoveJournal;
  connectFour?: ConnectFourSessionMeta;
  digital?: DigitalSessionMeta;
  current: OfflineSnapshot;
  history: OfflineSnapshot[];
}
/** Whether a Connect Four AI take-back is currently available and in budget. */
function connectFourCanTakeback(session: OfflineSession | null): boolean {
  if (!session || session.controller.mode !== 'ai') return false;
  const { controller, difficulty } = session;
  const state = controller.current.state;
  if (state.gameId !== 'connectFour' || controller.current.result || state.turn !== 0)
    return false;
  const limit = controller.game.aiTakebacks?.[difficulty] ?? 0;
  return limit > (session.connectFour?.takebacks ?? 0) && controller.history.length >= 2;
}
/**
 * Whether a Digital Game AI take-back is currently available and in budget.
 * Unlike Connect Four it is also offered while the AI is still thinking
 * (the pending reply is cancelled and one ply is popped), and the game's
 * own guard decides from the move history: never after the player's own
 * draw, timeout penalty, or pass, and never with a draft open.
 */
function digitalCanTakeback(session: OfflineSession | null): boolean {
  if (!session || session.controller.mode !== 'ai') return false;
  const { controller, difficulty } = session;
  const state = controller.current.state;
  if (state.gameId !== 'digitalGame' || controller.current.result) return false;
  const limit = controller.game.aiTakebacks?.[difficulty] ?? 0;
  if (limit <= (session.digital?.takebacks ?? 0)) return false;
  if (!digitalTakebackAllowed(state as DigitalGameState)) return false;
  // Two plies to pop once the AI replied; one while its reply is pending.
  return controller.history.length >= (state.turn === 0 ? 2 : 1);
}
export default function App() {
  const [settings, setSettings] = useState<Settings>(defaults);
  useEffect(() => {
    void storage.get('settings', defaults).then(setSettings);
  }, []);
  useEffect(() => {
    document.documentElement.lang = settings.lang;
    document.documentElement.dir = settings.lang === 'ar' ? 'rtl' : 'ltr';
    document.title = settings.lang === 'ar' ? 'نقلة | NAQLA' : 'NAQLA | نقلة';
    document.documentElement.dataset.reduceMotion = String(settings.reduceMotion);
  }, [settings]);
  return (
    <I18n lang={settings.lang}>
      <ArenaApp
        settings={settings}
        changeSettings={(patch) =>
          setSettings((previous) => {
            const next = { ...previous, ...patch };
            void storage.set('settings', next);
            return next;
          })
        }
      />
    </I18n>
  );
}
function ArenaApp({
  settings,
  changeSettings,
}: {
  settings: Settings;
  changeSettings: (p: Partial<Settings>) => void;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState<Page>('library'),
    [profile, setProfile] = useState<Profile | null>(null),
    [token, setToken] = useState<string | null>(null),
    [notice, setNotice] = useState(''),
    [status, setStatus] = useState('offline'),
    [busy, setBusy] = useState(false),
    [online, setOnline] = useState<MatchSnapshot | null>(null),
    [offline, setOffline] = useState<OfflineSession | null>(null),
    [localHistory, setLocalHistory] = useState<LocalHistory[]>([]),
    [clock, setClock] = useState(Date.now()),
    [, render] = useState(0),
    [authOpen, setAuthOpen] = useState(false),
    [passwordResetToken, setPasswordResetToken] = useState<string | null>(null),
    [providers, setProviders] = useState({ google: false, apple: false, emailRecovery: false }),
    [choice, setChoice] = useState<{ gameId: string; mode?: PlayMode } | null>(null),
    [lanTurnSeconds, setLanTurnSeconds] = useState<TurnTimerSeconds | null>(null),
    [rules, setRules] = useState<string | null>(null),
    [lobby, setLobby] = useState<Extract<ServerMessage, { type: 'room' | 'queued' }> | null>(null),
    [emote, setEmote] = useState<{ player: Seat; value: string } | null>(null),
    [chessReviews, setChessReviews] = useState<ChessMoveReview[]>([]),
    [chessRepertoire, setChessRepertoire] =
      useState<ChessRepertoire>(DEFAULT_CHESS_REPERTOIRE);
  const tokenRef = useRef<string | null>(null),
    onlineRef = useRef<MatchSnapshot | null>(null),
    offlineRef = useRef<OfflineSession | null>(null),
    connectFourHardStarter = useRef<0 | 1>(0),
    settingsRef = useRef(settings),
    ignored = useRef(new Set<string>()),
    finished = useRef(new Set<string>()),
    ensurePromise = useRef<Promise<string> | null>(null),
    toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    emoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    chessReviewMatch = useRef<string | null>(null),
    chessReviewWorkers = useRef(new Set<Worker>()),
    rankedChessReviewJobs = useRef<
      { matchId: string; state: ChessState; move: ChessMove }[]
    >([]),
    rankedChessReviewFlushed = useRef(new Set<string>()),
    chessReviewsRef = useRef<ChessMoveReview[]>([]),
    archiveWriteQueue = useRef<Promise<void>>(Promise.resolve()),
    serverOffset = useRef(0);
  settingsRef.current = settings;
  chessReviewsRef.current = chessReviews;
  useEffect(() => {
    void storage
      .get<ChessRepertoire>('chess-repertoire', DEFAULT_CHESS_REPERTOIRE)
      .then(setChessRepertoire);
  }, []);
  const notify = useCallback((value: unknown) => {
    setNotice(value instanceof Error ? value.message : String(value));
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(''), 6500);
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const reset = fragment.get('resetPassword');
    const verify = fragment.get('verifyEmail');
    if (!reset && !verify) return;
    fragment.delete('resetPassword');
    fragment.delete('verifyEmail');
    // Remove single-use secrets from browser history before network activity.
    url.hash = fragment.toString();
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    if (verify) {
      void api('/api/auth/email/verification/complete', null, { token: verify })
        .then(() => notify(t('emailVerifiedSuccessfully')))
        .catch(notify);
    } else if (reset) {
      setPasswordResetToken(reset);
    }
  }, [notify, t]);
  const queueChessReview = useCallback(
    (matchId: string, state: ChessState, move: ChessMove) => {
      if (state.gameId !== 'chess') return;
      if (chessReviewMatch.current !== matchId) {
        chessReviewMatch.current = matchId;
        setChessReviews([]);
      }

      const requestId = crypto.randomUUID();
      const worker = new Worker(new URL('./chess-review.worker.ts', import.meta.url), {
        type: 'module',
      });
      chessReviewWorkers.current.add(worker);
      const cleanup = () => {
        worker.terminate();
        chessReviewWorkers.current.delete(worker);
      };
      const timeout = setTimeout(cleanup, 6000);

      worker.onmessage = (event) => {
        if (event.data.requestId !== requestId) return;
        clearTimeout(timeout);
        if (event.data.review && chessReviewMatch.current === matchId) {
          const review = event.data.review as ChessMoveReview;
          setChessReviews((previous) =>
            [...previous.filter((item) => item.ply !== review.ply), review].sort(
              (a, b) => a.ply - b.ply,
            ),
          );
        }
        cleanup();
      };
      worker.onerror = () => {
        clearTimeout(timeout);
        cleanup();
      };
      worker.postMessage({ requestId, state, move });
    },
    [],
  );
  const flushRankedChessReview = useCallback((matchId: string) => {
    if (rankedChessReviewFlushed.current.has(matchId)) return;
    const batch = rankedChessReviewJobs.current
      .filter((job) => job.matchId === matchId)
      .map(({ state, move }) => ({ state, move }));
    if (!batch.length) return;

    rankedChessReviewFlushed.current.add(matchId);
    rankedChessReviewJobs.current = rankedChessReviewJobs.current.filter(
      (job) => job.matchId !== matchId,
    );
    chessReviewMatch.current = matchId;
    setChessReviews([]);

    const requestId = crypto.randomUUID();
    const worker = new Worker(new URL('./chess-review.worker.ts', import.meta.url), {
      type: 'module',
    });
    chessReviewWorkers.current.add(worker);
    const cleanup = () => {
      worker.terminate();
      chessReviewWorkers.current.delete(worker);
    };
    const timeout = setTimeout(cleanup, 90000);

    worker.onmessage = (event) => {
      if (event.data.requestId !== requestId) return;
      clearTimeout(timeout);
      if (Array.isArray(event.data.reviews) && chessReviewMatch.current === matchId) {
        setChessReviews(
          (event.data.reviews as ChessMoveReview[]).sort((a, b) => a.ply - b.ply),
        );
      }
      cleanup();
    };
    worker.onerror = () => {
      clearTimeout(timeout);
      cleanup();
    };
    worker.postMessage({ requestId, batch });
  }, []);

  useEffect(
    () => () => {
      for (const worker of chessReviewWorkers.current) worker.terminate();
      chessReviewWorkers.current.clear();
    },
    [],
  );

  const acceptSession = useCallback(async (session: { token: string; profile: Profile }) => {
    tokenRef.current = session.token;
    setToken(session.token);
    setProfile(session.profile);
    await storage.set('token', session.token);
    await connection.start(session.token);
  }, []);
  const ensureToken = useCallback(async (): Promise<string> => {
    if (tokenRef.current) {
      await connection.start(tokenRef.current);
      return tokenRef.current;
    }
    if (ensurePromise.current) return ensurePromise.current;
    ensurePromise.current = api<{ token: string; profile: Profile }>('/api/auth/guest', null, {
      name: 'Guest',
    })
      .then(async (session) => {
        await acceptSession(session);
        return session.token;
      })
      .finally(() => {
        ensurePromise.current = null;
      });
    return ensurePromise.current;
  }, [acceptSession]);
  const refreshProfile = useCallback(async () => {
    const currentToken = tokenRef.current;
    if (currentToken) {
      const next = await api<Profile>('/api/profile', currentToken);
      if (tokenRef.current === currentToken) setProfile(next);
    }
  }, []);
  const saveOffline = useCallback((session: OfflineSession) => {
    void storage.set('offline-match', {
      id: session.id,
      gameId: session.controller.game.id,
      mode: session.controller.mode,
      difficulty: session.difficulty,
      chessAi: session.chessAi,
      chessJournal: session.chessJournal,
      connectFour: session.connectFour,
      digital: session.digital,
      current: session.controller.current,
      history: session.controller.history.slice(-200),
    } satisfies SavedOffline);
  }, []);
  const persistChessArchive = useCallback(
    async (session: OfflineSession) => {
      const current = session.controller.current;
      if (current.state.gameId !== 'chess' || !session.chessJournal) return;
      const opening = detectChessOpening(session.chessJournal.entries.map((entry) => entry.move));
      const reviews = chessReviewsRef.current;
      const record: ChessArchiveRecord = {
        schemaVersion: 1,
        id: session.id,
        createdAt: current.createdAt,
        updatedAt: Date.now(),
        finishedAt: current.endedAt,
        result: current.result,
        whiteName: profileRef.current?.name ?? 'Player 1',
        blackName:
          session.controller.mode === 'ai'
            ? `NAQLA · ${session.chessAi?.style ?? 'balanced'}`
            : 'Player 2',
        mode: session.controller.mode,
        difficulty: session.difficulty,
        bot: session.controller.mode === 'ai' ? session.chessAi : undefined,
        timeControl: current.timeControl ?? session.controller.timeControl,
        journal: session.chessJournal,
        ...(opening
          ? {
              opening: {
                id: opening.id,
                eco: opening.eco,
                nameEn: opening.nameEn,
                nameAr: opening.nameAr,
              },
            }
          : {}),
        assistanceUsed:
          session.controller.mode === 'ai' &&
          !!session.chessAi &&
          (session.chessAi.guidance !== 'test' || session.chessAi.coach),
        analysisStatus: archiveAnalysisStatus(session.chessJournal, reviews),
        analysisVersion: 1,
        reviews: [...reviews],
      };
      await chessArchive.put(record);
    },
    [],
  );

  const syncOffline = useCallback(() => {
    const session = offlineRef.current;
    if (!session) return;
    render((n) => n + 1);
    saveOffline(session);
    if (session.controller.current.state.gameId === 'chess') {
      // Serialize writes so a slower earlier IndexedDB operation cannot overwrite a newer ply.
      archiveWriteQueue.current = archiveWriteQueue.current
        .catch(() => {})
        .then(() => persistChessArchive(session));
      void archiveWriteQueue.current.catch(() => notify('chessArchiveSaveFailed'));
    }
    const { result, endedAt, createdAt, state } = session.controller.current;
    if (result && !finished.current.has(session.id)) {
      finished.current.add(session.id);
      const entry: LocalHistory = {
        id: session.id,
        gameId: state.gameId,
        mode: session.controller.mode,
        winner: result.winner,
        durationMs: (endedAt ?? Date.now()) - createdAt,
        endedAt: endedAt ?? Date.now(),
      };
      setLocalHistory((previous) => {
        const next = [entry, ...previous.filter((p) => p.id !== entry.id)].slice(0, 100);
        void storage.set('local-history', next);
        return next;
      });
      if (result.winner !== null && (session.controller.mode === 'local' || result.winner === 0))
        feedback(settingsRef.current, 'win');
    }
  }, [notify, persistChessArchive, saveOffline]);
  const exchangeOAuth = useCallback(
    async (code: string) => {
      setBusy(true);
      try {
        const verifier = await storage.get<string | null>('oauth-verifier', null);
        if (!verifier) throw new Error('invalid-auth-code');
        const session = await api<{ token: string; profile: Profile }>('/api/auth/exchange', null, {
          code,
          verifier,
        });
        await storage.remove('oauth-verifier');
        await acceptSession(session);
        setAuthOpen(false);
        setPage('profile');
      } catch (e) {
        notify(e);
      } finally {
        setBusy(false);
      }
    },
    [acceptSession, notify],
  );
  useEffect(() => {
    const unsubscribe = connection.subscribe((message) => {
      if (message.type === 'match') {
        const match = message.match;
        if (ignored.current.has(match.id)) return;
        const previous = onlineRef.current;
        if (previous?.id === match.id && previous.revision > match.revision) return;
        serverOffset.current = match.serverNow - Date.now();
        onlineRef.current = match;
        setOnline(match);
        setBusy(connection.hasPending);
        setLobby(null);
        setChoice(null);
        if (previous?.id !== match.id) {
          offlineRef.current = null;
          setOffline(null);
          void storage.remove('offline-match');
          chessReviewMatch.current = match.id;
          rankedChessReviewJobs.current = rankedChessReviewJobs.current.filter(
            (job) => job.matchId === match.id,
          );
          rankedChessReviewFlushed.current.delete(match.id);
          setChessReviews([]);
          setPage('match');
          if (settingsRef.current.notifications) notify('matchReady');
        }
        if (
          previous?.id === match.id &&
          previous.state.gameId === 'chess' &&
          match.state.gameId === 'chess' &&
          match.state.ply === previous.state.ply + 1
        ) {
          const nextChess = match.state as ChessState;
          if (nextChess.lastMove) {
            const job = {
              matchId: match.id,
              state: structuredClone(previous.state) as ChessState,
              move: nextChess.lastMove as ChessMove,
            };
            if (match.ranked) rankedChessReviewJobs.current.push(job);
            else queueChessReview(match.id, job.state, job.move);
          }
        }
        if (previous?.id === match.id && previous.state.ply < match.state.ply)
          feedback(settingsRef.current);
        if (match.result && !finished.current.has(match.id)) {
          finished.current.add(match.id);
          if (match.state.gameId === 'chess' && match.ranked)
            flushRankedChessReview(match.id);
          const seat = match.players.findIndex((p) => p.id === profileRef.current?.id);
          if (match.result.winner === seat) feedback(settingsRef.current, 'win');
          void refreshProfile().catch(() => {});
        }
      } else if (message.type === 'room' || message.type === 'queued') {
        setLobby(message);
        setChoice(null);
        setBusy(false);
      } else if (message.type === 'error') {
        setBusy(false);
        notify(message.code);
        if (message.code === 'unauthorized') {
          tokenRef.current = null;
          setToken(null);
          void storage.remove('token');
        }
      } else if (message.type === 'emote') {
        if (settingsRef.current.sound && message.matchId === onlineRef.current?.id) {
          setEmote({ player: message.player, value: message.emote });
          if (emoteTimer.current) clearTimeout(emoteTimer.current);
          emoteTimer.current = setTimeout(() => setEmote(null), 3000);
        }
      }
    });
    const unsubscribeStatus = connection.status((next) => {
      setStatus(next);
      if (next === 'reconnecting') setLobby(null);
    });
    void storage.get<string | null>('token', null).then(async (saved) => {
      if (saved && !tokenRef.current) {
        tokenRef.current = saved;
        setToken(saved);
        await connection.start(saved);
        void refreshProfile().catch((e) => {
          if ((e as Error).message === 'unauthorized' && tokenRef.current === saved) {
            tokenRef.current = null;
            setToken(null);
            void storage.remove('token');
          } else notify(e);
        });
      }
    });
    void storage.get<LocalHistory[]>('local-history', []).then(setLocalHistory);
    void storage.get<SavedOffline | null>('offline-match', null).then((saved) => {
      if (saved && !saved.current.result) {
        try {
          const controller = new OfflineMatch(
            games.get(saved.gameId),
            saved.mode,
            Date.now,
            (saved.current.state.playerCount ?? 2) as PlayerCount,
            saved.current.timeControl ?? bankTimeControl(600000),
          );
          controller.current = {
            ...saved.current,
            state:
              saved.gameId === 'abalone'
                ? migrateAbaloneState(saved.current.state as AbaloneState)
                : saved.current.state,
            turnStartedAt: Date.now(),
          };
          controller.history = saved.history;
          const session = {
            id: saved.id,
            controller,
            difficulty: saved.difficulty,
            connectFour: saved.connectFour,
            digital: saved.digital,
            chessAi:
              saved.gameId === 'chess' && saved.mode === 'ai'
                ? normalizeChessAiSessionConfig(saved.chessAi)
                : saved.chessAi,
            chessJournal:
              saved.gameId === 'chess'
                ? saved.chessJournal ??
                  {
                    ...createChessMoveJournal(saved.id, saved.current.state as ChessState),
                    incomplete: saved.current.state.ply > 0,
                  }
                : undefined,
          };
          offlineRef.current = session;
          setOffline(session);
        } catch {
          void storage.remove('offline-match');
        }
      }
    });
    void api<typeof providers>('/api/auth/providers')
      .then(setProviders)
      .catch(() => {});
    const code = new URLSearchParams(location.hash.slice(1)).get('auth');
    if (code) {
      history.replaceState(null, '', location.pathname + location.search);
      void exchangeOAuth(code);
    }
    let removeAuth: (() => void) | undefined;
    if (isNative)
      void listenAuth((code) => void exchangeOAuth(code)).then((remove) => {
        removeAuth = remove;
      });
    return () => {
      unsubscribe();
      unsubscribeStatus();
      removeAuth?.();
      connection.stop();
    };
  }, [flushRankedChessReview, queueChessReview]);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  useEffect(() => {
    const interval = setInterval(() => {
      setClock(Date.now());
      const session = offlineRef.current;
      if (session && !session.controller.current.result) {
        const previousPly = session.controller.current.state.ply;
        session.controller.tick();
        if (
          session.controller.current.result ||
          session.controller.current.state.ply !== previousPly
        )
          syncOffline();
      }
    }, 250);
    return () => clearInterval(interval);
  }, [syncOffline]);
  useEffect(() => {
    if (lobby?.type === 'room' && clock > lobby.expiresAt) {
      setLobby(null);
      notify('room-not-found');
    }
  }, [clock, lobby, notify]);
  const localState = offline?.controller.current.state;
  useEffect(() => {
    if (
      !offline ||
      offline.controller.mode !== 'ai' ||
      offline.controller.current.result ||
      localState?.turn !== 1
    )
      return;
    const sessionId = offline.id,
      ply = localState.ply,
      requestId = crypto.randomUUID();
    if (localState.gameId === 'digitalGame') {
      // The Digital Game runs the recovery ladder (digitalAi.ts): the AI
      // always moves, even when the worker crashes, hangs, or answers late.
      // A take-back while the AI thinks changes the state, which cancels
      // this effect run and discards the pending reply.
      let cancelled = false;
      void requestDigitalAiMove(localState as DigitalGameState, offline.difficulty, {
        createWorker: () =>
          new Worker(new URL('./ai.worker.ts', import.meta.url), {
            type: 'module',
          }) as unknown as AiWorkerLike,
      })
        .then((result) => {
          if (cancelled || !result) return;
          const current = offlineRef.current;
          if (
            !current ||
            current.id !== sessionId ||
            current.controller.current.state.ply !== ply
          )
            return;
          if (result.step >= 3 && !current.digital?.recoveredNotice) {
            current.digital = {
              takebacks: 0,
              ...current.digital,
              recoveredNotice: true,
            };
            notify('digitalAiRecovered');
          }
          try {
            current.controller.move(result.move);
            feedback(settingsRef.current);
            syncOffline();
          } catch (e) {
            notify(e);
          }
        })
        .catch(() => notify('ai-error'));
      return () => {
        cancelled = true;
      };
    }
    if (localState.gameId === 'connectFour') {
      // Connect Four runs the recovery ladder (connectFourAi.ts): the AI
      // always moves, even when the worker crashes, hangs, or answers late.
      let cancelled = false;
      // The AI's drop starts no sooner than ~200ms after the player's disc
      // lands; the fall animation owns the board until then.
      const wait = Math.max(
        0,
        250 - (Date.now() - offline.controller.current.turnStartedAt),
      );
      const timer = setTimeout(() => {
        void requestConnectFourAiMove(
          localState as ConnectFourState,
          offline.difficulty,
          {
            createWorker: () =>
              new Worker(new URL('./ai.worker.ts', import.meta.url), {
                type: 'module',
              }) as unknown as AiWorkerLike,
          },
        )
          .then((result) => {
            if (cancelled || !result) return;
            const current = offlineRef.current;
            if (
              !current ||
              current.id !== sessionId ||
              current.controller.current.state.ply !== ply
            )
              return;
            if (result.step >= 3 && !current.connectFour?.recoveredNotice) {
              current.connectFour = {
                takebacks: 0,
                ...current.connectFour,
                recoveredNotice: true,
              };
              notify('connectFourAiRecovered');
            }
            try {
              current.controller.move(result.move);
              feedback(settingsRef.current);
              syncOffline();
            } catch (e) {
              notify(e);
            }
          })
          .catch(() => notify('ai-error'));
      }, wait);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    const worker = new Worker(new URL('./ai.worker.ts', import.meta.url), {
      type: 'module',
    });
    const timeout = setTimeout(() => {
      worker.terminate();
      notify('ai-error');
    }, 15000);
    worker.onmessage = (event) => {
      if (
        event.data.requestId !== requestId ||
        offlineRef.current?.id !== sessionId ||
        offlineRef.current.controller.current.state.ply !== ply
      )
        return;
      clearTimeout(timeout);
      if (event.data.error) notify(event.data.error);
      else if (event.data.move) {
        try {
          const currentSession = offlineRef.current;
          const before =
            currentSession.controller.current.state.gameId === 'chess'
              ? (structuredClone(currentSession.controller.current.state) as ChessState)
              : null;
          currentSession.controller.move(event.data.move);
          if (before) {
            const after = currentSession.controller.current.state as ChessState;
            if (currentSession.chessJournal)
              currentSession.chessJournal = appendAcceptedChessMove(
                currentSession.chessJournal,
                before,
                event.data.move as ChessMove,
                after,
                Date.now(),
                currentSession.controller.current.clocks,
              );
            queueChessReview(sessionId, before, event.data.move as ChessMove);
          }
          feedback(settingsRef.current);
          syncOffline();
        } catch (e) {
          notify(e);
        }
      }
      worker.terminate();
    };
    worker.onerror = () => {
      clearTimeout(timeout);
      notify('ai-error');
      worker.terminate();
    };
    const aiState =
      (localState.gameId === 'dominoes' || localState.gameId === 'navalBattle') &&
      offline.controller.game.view
        ? offline.controller.game.view(localState, 1)
        : localState;
    worker.postMessage({
      state: aiState,
      difficulty: offline.difficulty,
      chessStyle: offline.chessAi?.style,
      requestId,
    });
    return () => {
      clearTimeout(timeout);
      worker.terminate();
    };
  }, [
    offline?.id,
    localState?.ply,
    offline?.controller.current.result,
    notify,
    queueChessReview,
    syncOffline,
  ]);
  const startOffline = (
    gameId: string,
    mode: 'local' | 'ai',
    difficulty: Difficulty,
    playerCount: PlayerCount = 2,
    timeControl: TimeControl = bankTimeControl(600000),
    chessAi?: ChessAiSessionConfig,
  ) => {
    const id = crypto.randomUUID();
    const controller = new OfflineMatch(
      games.get(gameId),
      mode,
      Date.now,
      mode === 'ai' ? 2 : playerCount,
      timeControl,
    );
    if (gameId === 'connectFour' && mode === 'ai' && difficulty === 'hard') {
      // Owner ruling: the human always starts on Easy/Medium; Hard keeps
      // normal alternation of the starting player between games.
      const starter = connectFourHardStarter.current;
      connectFourHardStarter.current = starter === 0 ? 1 : 0;
      if (starter === 1)
        controller.current = {
          ...controller.current,
          state: { ...controller.current.state, turn: 1 },
        };
    }
    const session: OfflineSession = {
      id,
      controller,
      difficulty,
      connectFour:
        gameId === 'connectFour' && mode === 'ai' ? { takebacks: 0 } : undefined,
      digital: gameId === 'digitalGame' && mode === 'ai' ? { takebacks: 0 } : undefined,
      chessAi:
        gameId === 'chess' && mode === 'ai'
          ? normalizeChessAiSessionConfig(chessAi)
          : chessAi,
      chessJournal:
        gameId === 'chess'
          ? createChessMoveJournal(id, controller.current.state as ChessState)
          : undefined,
    };
    offlineRef.current = session;
    setOffline(session);
    chessReviewMatch.current = session.id;
    setChessReviews([]);
    onlineRef.current = null;
    setOnline(null);
    connection.forgetMatch();
    setChoice(null);
    setPage('match');
    saveOffline(session);
  };
  const start = async (
    mode: PlayMode,
    difficulty: Difficulty,
    ranked: boolean,
    playerCount: PlayerCount,
    turnSeconds: TurnTimerSeconds | null,
    code?: string,
    chessAi?: ChessAiSessionConfig,
  ) => {
    if (!choice) return;
    try {
      if (onlineRef.current && !onlineRef.current.result) throw new Error('already-in-match');
      if (mode === 'lan') {
        if (choice.gameId !== 'reversi') throw new Error('lan-game-not-supported');
        if (!lan.available) throw new Error('lan-native-only');
        setLanTurnSeconds(turnSeconds);
        setChoice(null);
        setPage('lan');
        return;
      }
      if (mode === 'local' || mode === 'ai') {
        startOffline(
          choice.gameId,
          mode,
          difficulty,
          playerCount,
          choice.gameId === 'digitalGame'
            ? turnTimeControl(turnSeconds ?? 60)
            : choice.gameId === 'reversi' && turnSeconds !== null
              ? turnTimeControl(turnSeconds)
              : choice.gameId === 'chess' && mode === 'ai' && chessAi
                ? chessAi.minutes === null
                  ? noTimeControl()
                  : bankTimeControl(chessAi.minutes * 60_000)
                : bankTimeControl(600000),
          choice.gameId === 'chess' && mode === 'ai' ? chessAi : undefined,
        );
        return;
      }
      if (!onlineServerConfigured) throw new Error('online-server-not-configured');
      setBusy(true);
      await ensureToken();
      await connection.waitReady();
      if (mode === 'private')
        connection.send(
          code
            ? { type: 'join-room', code }
            : {
                type: 'create-room',
                gameId: choice.gameId,
                playerCount,
                ...(choice.gameId === 'digitalGame'
                  ? { turnSeconds: turnSeconds ?? 60 }
                  : choice.gameId === 'reversi' && turnSeconds !== null
                    ? { turnSeconds }
                    : {}),
              },
        );
      else
        connection.send({
          type: 'queue',
          gameId: choice.gameId,
          ranked,
          playerCount,
          ...(choice.gameId === 'digitalGame'
            ? { turnSeconds: turnSeconds ?? 60 }
            : choice.gameId === 'reversi' && turnSeconds !== null
              ? { turnSeconds }
              : {}),
        });
    } catch (e) {
      notify(e);
      setBusy(false);
    }
  };
  const updateProfile = async (data: unknown) => {
    try {
      const current = await ensureToken();
      setProfile(await api<Profile>('/api/profile', current, data, 'PATCH'));
      notify('saved');
    } catch (e) {
      notify(e);
    }
  };
  const submit = (
    type: 'move' | 'resign' | 'draw-offer' | 'draw-answer',
    extra: Record<string, unknown> = {},
  ) => {
    const m = onlineRef.current;
    if (!m) return;
    try {
      connection.submit({
        type,
        matchId: m.id,
        commandId: crypto.randomUUID(),
        expectedRevision: m.revision,
        ...extra,
      } as MatchCommand);
      setBusy(true);
    } catch (e) {
      notify(e);
    }
  };
  const makeMove = (move: unknown) => {
    if (onlineRef.current) {
      submit('move', { move });
      return;
    }
    const local = offlineRef.current;
    if (!local) return;
    try {
      if (local.controller.mode === 'ai' && local.controller.current.state.turn !== 0) return;
      const before =
        local.controller.current.state.gameId === 'chess'
          ? (structuredClone(local.controller.current.state) as ChessState)
          : null;
      local.controller.move(move);
      if (before) {
        const after = local.controller.current.state as ChessState;
        if (local.chessJournal)
          local.chessJournal = appendAcceptedChessMove(
            local.chessJournal,
            before,
            move as ChessMove,
            after,
            Date.now(),
            local.controller.current.clocks,
          );
        queueChessReview(local.id, before, move as ChessMove);
      }
      feedback(settings);
      syncOffline();
    } catch (e) {
      notify(e);
    }
  };
  const goHome = () => {
    if (onlineRef.current?.result) {
      ignored.current.add(onlineRef.current.id);
      connection.forgetMatch();
      onlineRef.current = null;
      setOnline(null);
    }
    if (offlineRef.current?.controller.current.result) {
      offlineRef.current = null;
      setOffline(null);
      void storage.remove('offline-match');
    }
    setPage('library');
  };
  const oauth = async (provider: 'google' | 'apple') => {
    try {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const encode = (input: Uint8Array) =>
        btoa(String.fromCharCode(...input))
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');
      const verifier = encode(bytes),
        hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      await storage.set('oauth-verifier', verifier);
      await openAuth(
        `${serverURL}/api/auth/oauth/${provider}/start?challenge=${encode(new Uint8Array(hash))}&native=${isNative ? '1' : '0'}`,
      );
    } catch (e) {
      notify(e);
    }
  };
  const signIn = async (create: boolean, name: string, email: string, password: string) => {
    setBusy(true);
    try {
      const session = await api<{ token: string; profile: Profile }>(
        `/api/auth/${create ? 'register' : 'login'}`,
        tokenRef.current,
        create ? { name, email, password } : { email, password },
      );
      await acceptSession(session);
      setAuthOpen(false);
      notify('saved');
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  };
  const clearAuthenticatedSession = async () => {
    connection.stop();
    tokenRef.current = null;
    setToken(null);
    setProfile(null);
    setOnline(null);
    onlineRef.current = null;
    await storage.remove('token');
  };
  const logout = async () => {
    try {
      if (tokenRef.current) await api('/api/auth/logout', tokenRef.current, {});
    } catch (e) {
      notify(e);
    } finally {
      await clearAuthenticatedSession();
    }
  };
  const logoutAll = async () => {
    if (!tokenRef.current) throw new Error('unauthorized');
    await api('/api/auth/logout-all', tokenRef.current, {});
    await clearAuthenticatedSession();
    notify(t('sessionsRevoked'));
  };
  const changeAccountPassword = async (currentPassword: string, nextPassword: string) => {
    if (!tokenRef.current) throw new Error('unauthorized');
    await api('/api/auth/password/change', tokenRef.current, { currentPassword, nextPassword });
    await clearAuthenticatedSession();
    notify(t('passwordResetComplete'));
  };
  const requestVerifyEmail = async () => {
    if (!tokenRef.current) throw new Error('unauthorized');
    await api('/api/auth/email/verification/request', tokenRef.current, {});
  };
  const isOnline = !!online;
  const current = online?.state ?? offline?.controller.current.state;
  const self = (online ? online.players.findIndex((p) => p.id === profile?.id) : 0) as Seat;
  const localPlayerCount = (offline?.controller.current.state.playerCount ?? 2) as PlayerCount;
  const localPlayers: PublicPlayer[] = Array.from({ length: localPlayerCount }, (_, index) => ({
    id: `local-${index}`,
    name:
      index === 0
        ? profile?.name ?? t('player1')
        : offline?.controller.mode === 'ai' && index === 1
          ? `${t('aiName')} · ${t(offline.difficulty)}${
              offline.controller.current.state.gameId === 'chess' && offline.chessAi
                ? ` · ${t(`chessBotStyle_${offline.chessAi.style}`)}`
                : ''
            }`
          : t(`player${index + 1}`),
    avatar: index === 0 ? profile?.avatar ?? 'orbit' : ['comet', 'hex', 'crown'][index - 1] ?? 'moon',
    rating: 1000,
    rank: 'Silver',
  }));
  const navigate = (destination: Page) => {
    if (page === 'lan' && destination !== 'lan') void lan.leave().catch(notify);
    setPage(destination);
  };
  const navigation: { id: Page; icon: string; label: string }[] = [
    { id: 'library', icon: 'library', label: 'library' },
    { id: 'arena', icon: 'trophy', label: 'arena' },
    { id: 'profile', icon: 'user', label: 'profile' },
    { id: 'settings', icon: 'settings', label: 'settings' },
  ];
  const local = online ? undefined : offline?.controller.current;
  const matchNow = online ? clock + serverOffset.current : clock;
  return (
    <NoticeContext.Provider value={notice}>
      <div className={`app-shell ${page === 'match' || page === 'lan' ? 'in-match' : ''} ${page === 'appleWorm' || page === 'arithmetica' || page === 'ludo' || page === 'gasStation' ? 'is-immersive-game' : ''}`}>
        <aside className="sidebar">
          <button className="brand-button" onClick={() => navigate('library')}>
            <Logo />
          </button>
          <span className="nav-label">{t('navMotto')}</span>
          <nav>
            {navigation.map((item) => (
              <button
                key={item.id}
                className={page === item.id ? 'active' : ''}
                onClick={() => navigate(item.id)}
              >
                <Icon name={item.icon} />
                <span>{t(item.label)}</span>
                {page === item.id && <span className="nav-dot" />}
              </button>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="sidebar-promo">
              <span className="promo-mark">✧</span>
              <strong>{t('playYourWay')}</strong>
              <p>{t('noAccount')}</p>
            </div>
            <button className="sidebar-account" onClick={() => navigate('profile')}>
              <Avatar name={profile?.name} avatar={profile?.avatar} />
              <span>
                <strong>{profile?.name ?? t('guest')}</strong>
                <small>
                  {t('level')} {profile?.level ?? 1}
                </small>
              </span>
              <Icon name="arrow" size={17} />
            </button>
          </div>
        </aside>
        <div className="main-shell">
          <header className="topbar">
            <button className="mobile-brand brand-button" onClick={() => navigate('library')}>
              <Logo />
            </button>
            <span className="topbar-title">
              {t(page === 'match' ? 'arena' : page === 'arena' ? 'leaderboards' : page)}
            </span>
            <div className="topbar-actions">
              <span className={`connection-status ${status === 'connected' ? 'live' : ''}`}>
                <span />
                {t(status)}
              </span>
              <button
                className="language-button"
                onClick={() => changeSettings({ lang: settings.lang === 'en' ? 'ar' : 'en' })}
                aria-label={t('language')}
              >
                <Icon name="globe" size={17} />
                {settings.lang === 'en' ? 'العربية' : 'EN'}
              </button>
              <button
                className="icon-button desktop-sound"
                onClick={() => changeSettings({ sound: !settings.sound })}
                aria-label={t(settings.sound ? 'mute' : 'unmute')}
              >
                <Icon name={settings.sound ? 'volume' : 'mute'} />
              </button>
              <button
                className="topbar-avatar"
                onClick={() => (profile && !profile.guest ? setPage('profile') : setAuthOpen(true))}
                aria-label={t('profile')}
              >
                <Avatar avatar={profile?.avatar} name={profile?.name} />
              </button>
            </div>
          </header>
          <main className={`main-content ${page === 'match' ? 'match-content' : ''}`}>
            {page === 'library' && (
              <HomePage
                onChoose={(gameId, mode) => gameId === 'ludo' ? (requestGameFullscreen(), setPage('ludo')) : gameId === 'appleWorm' ? (requestGameFullscreen(), setPage('appleWorm')) : gameId === 'basketballLine' ? setPage('basketballLine') : gameId === 'backroomBill' ? setPage('backroomBill') : gameId === 'arithmetica' ? (requestGameFullscreen(), setPage('arithmetica')) : gameId === 'survivalBuilder' ? setPage('survivalBuilder') : gameId === 'towerDestiny' ? setPage('towerDestiny') : gameId === 'gasStation' ? (requestGameFullscreen(), setPage('gasStation')) : gameId === 'bounce' ? setPage('bounce') : isCommunityGameId(gameId) ? setPage(gameId) : setChoice({ gameId, mode })}
                onRules={setRules}
                profile={profile}
                onFavorite={(id) =>
                  void updateProfile({
                    favorites: profile?.favorites.includes(id)
                      ? profile.favorites.filter((x) => x !== id)
                      : [...(profile?.favorites ?? []), id],
                  })
                }
                hasMatch={
                  !!((online && !online.result) || (offline && !offline.controller.current.result))
                }
                onResume={() => setPage('match')}
              />
            )}
            {page === 'ludo' && <LudoPage onExit={() => setPage('library')} settings={settings} onSettingsChange={(patch) => changeSettings(patch)} />}
            {page === 'appleWorm' && <AppleWormPage onExit={() => setPage('library')} settings={settings} onToggleSound={() => changeSettings({ sound: !settings.sound })} />}
            {page === 'basketballLine' && <BasketballLinePage onExit={() => setPage('library')} settings={settings} />}
            {page === 'backroomBill' && <BackroomBillPage onExit={() => setPage('library')} settings={settings} />}
            {page === 'arithmetica' && <ArithmeticaPage onExit={() => setPage('library')} settings={settings} />}
            {page === 'survivalBuilder' && <SurvivalBuilderPage onExit={() => setPage('library')} settings={settings} />}
            {page === 'towerDestiny' && <TowerDestinyPage onExit={() => setPage('library')} settings={settings} />}
            {page === 'gasStation' && <GasStationPage onExit={() => setPage('library')} settings={settings} />}
            {page === 'bounce' && <BouncePage onExit={() => setPage('library')} settings={settings} onToggleSound={() => changeSettings({ sound: !settings.sound })} />}
            {isCommunityGameId(page) && <CommunityGamesPage gameId={page} onExit={() => setPage('library')} />}
            {page === 'profile' && (
              <ProfilePage
                profile={profile}
                localHistory={localHistory}
                onSave={(data) => void updateProfile(data)}
                onSignIn={() => setAuthOpen(true)}
                onAddFriend={(code) => {
                  void ensureToken()
                    .then((token) => api<Profile>('/api/friends', token, { code }))
                    .then(setProfile)
                    .catch(notify);
                }}
                onRemoveFriend={(id) => {
                  void ensureToken()
                    .then((token) => api<Profile>(`/api/friends/${id}`, token, undefined, 'DELETE'))
                    .then(setProfile)
                    .catch(notify);
                }}
              />
            )}
            {page === 'arena' && <LeaderboardPage ensureToken={ensureToken} onError={notify} />}
            {page === 'chessTrainer' && (
              <ChessTrainerPage onBack={() => setPage('library')} />
            )}
            {page === 'chessArchive' && (
              <ChessArchivePage onBack={() => setPage('library')} />
            )}
            {page === 'lan' && (
              <LanPage
                playerName={profile?.name ?? t('player1')}
                turnSeconds={lanTurnSeconds}
                onExit={() => setPage('library')}
              />
            )}
            {page === 'settings' && (
              <SettingsPage
                settings={settings}
                onChange={changeSettings}
                profile={profile}
                onAuth={() => setAuthOpen(true)}
                onLogout={() => void logout()}
                onLogoutAll={logoutAll}
                onChangePassword={changeAccountPassword}
                onVerifyEmail={requestVerifyEmail}
                canEmailRecovery={providers.emailRecovery}
              />
            )}
            {page === 'match' && current && (online || local) && (
              <MatchPage
                id={online?.id ?? offline!.id}
                state={current}
                mode={online ? 'online' : offline!.controller.mode}
                ranked={online?.ranked ?? false}
                players={online?.players ?? localPlayers}
                self={self >= 0 ? self : 0}
                clocks={online?.clockMs ?? local!.clocks}
                timeControl={
                  online?.timeControl ?? local!.timeControl ?? bankTimeControl(600000)
                }
                turnStartedAt={online?.turnStartedAt ?? local!.turnStartedAt}
                now={matchNow}
                createdAt={online?.createdAt ?? local!.createdAt}
                endedAt={online?.endedAt ?? local?.endedAt ?? null}
                result={online?.result ?? local?.result ?? null}
                disabled={
                  !!(online?.result ?? local?.result) ||
                  (isOnline
                    ? status !== 'connected' || self !== current.turn || busy
                    : offline?.controller.mode === 'ai' && current.turn === 1)
                }
                pending={isOnline && busy}
                canUndo={
                  !isOnline &&
                  (offline?.controller.current.state.gameId === 'connectFour' &&
                  offline?.controller.mode === 'ai'
                    ? connectFourCanTakeback(offline)
                    : offline?.controller.current.state.gameId === 'digitalGame' &&
                        offline?.controller.mode === 'ai'
                      ? digitalCanTakeback(offline)
                      : !!offline?.controller.history.length)
                }
                takebacksLeft={
                  offline?.controller.current.state.gameId === 'connectFour' &&
                  offline?.controller.mode === 'ai' &&
                  offline?.difficulty === 'medium'
                    ? Math.max(0, 3 - (offline.connectFour?.takebacks ?? 0))
                    : offline?.controller.current.state.gameId === 'digitalGame' &&
                        offline?.controller.mode === 'ai' &&
                        offline?.difficulty === 'medium'
                      ? Math.max(0, 3 - (offline.digital?.takebacks ?? 0))
                      : null
                }
                connectFourLoss={
                  offline?.controller.current.state.gameId === 'connectFour' &&
                  offline?.controller.mode === 'ai' &&
                  local?.result?.winner === 1
                    ? analyzeConnectFourLoss(
                        offline.controller.current.state as ConnectFourState,
                      )
                    : null
                }
                sound={settings.sound}
                connectionStatus={status}
                disconnected={
                  !!online && online.disconnectedAt.some((at, index) => index !== self && at !== null)
                }
                graceSeconds={
                  online
                    ? Math.max(
                        0,
                        Math.ceil(
                          Math.min(
                            ...online.disconnectedAt
                              .map((at, index) => (index === self || at === null ? Infinity : online.graceMs - (matchNow - at)))
                              .filter(Number.isFinite),
                            online.graceMs,
                          ) / 1000,
                        ),
                      )
                    : 0
                }
                drawOffer={online?.drawOffer ?? null}
                drawAccepts={online?.drawAccepts ?? []}
                rematchWaiting={!!online?.rematchVotes.includes(self)}
                emote={emote}
                chessReviews={current.gameId === 'chess' ? chessReviews : []}
                chessRepertoire={chessRepertoire}
                chessAi={offline?.controller.current.state.gameId === 'chess' ? offline.chessAi : undefined}
                difficulty={offline?.difficulty}
                onChessRepertoireChange={(next) => {
                  setChessRepertoire(next);
                  void storage.set('chess-repertoire', next);
                }}
                onMove={makeMove}
                onUndo={() => {
                  try {
                    if (
                      offline!.controller.current.state.gameId === 'connectFour' &&
                      offline!.controller.mode === 'ai'
                    ) {
                      if (offline!.controller.takeback()) {
                        const meta = (offline!.connectFour ??= { takebacks: 0 });
                        meta.takebacks += 1;
                        // A rated Medium game becomes casual at the first
                        // take-back (recorded; offline AI games carry no Elo
                        // delta in this platform, so nothing else changes).
                        if (offline!.difficulty === 'medium') meta.casual = true;
                        syncOffline();
                      }
                      return;
                    }
                    if (
                      offline!.controller.current.state.gameId === 'digitalGame' &&
                      offline!.controller.mode === 'ai'
                    ) {
                      // While the AI is thinking, its pending reply is
                      // cancelled by the state change and one ply is popped;
                      // after it replied, both plies are popped.
                      const thinking = offline!.controller.current.state.turn !== 0;
                      const done = thinking
                        ? offline!.controller.takebackPendingReply()
                        : offline!.controller.takeback();
                      if (done) {
                        const meta = (offline!.digital ??= { takebacks: 0 });
                        meta.takebacks += 1;
                        syncOffline();
                      }
                      return;
                    }
                    offline!.controller.undo();
                    if (offline!.controller.current.state.gameId === 'chess') {
                      const state = offline!.controller.current.state as ChessState;
                      if (offline!.chessJournal)
                        offline!.chessJournal = rewindChessMoveJournal(offline!.chessJournal, state);
                      setChessReviews((previous) => previous.filter((review) => review.ply <= state.ply));
                    }
                    finished.current.delete(offline!.id);
                    setLocalHistory((previous) => {
                      const next = previous.filter((h) => h.id !== offline!.id);
                      void storage.set('local-history', next);
                      return next;
                    });
                    syncOffline();
                  } catch (e) {
                    notify(e);
                  }
                }}
                onRestart={() =>
                  startOffline(
                    offline!.controller.game.id,
                    offline!.controller.mode,
                    offline!.difficulty,
                    (offline!.controller.current.state.playerCount ?? 2) as PlayerCount,
                    offline!.controller.current.timeControl ?? bankTimeControl(600000),
                    offline!.chessAi,
                  )
                }
                onResign={() => {
                  if (online) submit('resign');
                  else {
                    offline!.controller.finish(
                      offline!.controller.mode === 'ai'
                        ? 1
                        : (((current.turn + 1) % (current.playerCount ?? 2)) as Seat),
                      'resignation',
                    );
                    syncOffline();
                  }
                }}
                onDraw={() => {
                  if (online) submit('draw-offer');
                  else {
                    offline!.controller.finish(null, 'agreement');
                    syncOffline();
                  }
                }}
                onDrawAnswer={(accept) => submit('draw-answer', { accept })}
                onRematch={() => {
                  if (online) {
                    try {
                      connection.send({ type: 'rematch', matchId: online.id });
                    } catch (e) {
                      notify(e);
                    }
                  } else
                    startOffline(
                      offline!.controller.game.id,
                      offline!.controller.mode,
                      offline!.difficulty,
                      (offline!.controller.current.state.playerCount ?? 2) as PlayerCount,
                      offline!.controller.current.timeControl ?? bankTimeControl(600000),
                      offline!.chessAi,
                    );
                }}
                onHome={goHome}
                onSound={() => changeSettings({ sound: !settings.sound })}
                onEmote={(value) => {
                  if (online) {
                    try {
                      connection.send({
                        type: 'emote',
                        matchId: online.id,
                        emote: value as '👋',
                      });
                    } catch (e) {
                      notify(e);
                    }
                  } else {
                    setEmote({ player: current.turn, value });
                    setTimeout(() => setEmote(null), 3000);
                  }
                }}
              />
            )}
          </main>
        </div>
        <nav className="mobile-nav">
          {navigation.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? 'active' : ''}
              onClick={() => navigate(item.id)}
            >
              <Icon name={item.icon} />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </nav>
        {notice && (
          <div className="toast" role="status">
            <Icon name="info" size={18} />
            <span>{t(notice)}</span>
            <button aria-label={t('close')} onClick={() => setNotice('')}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        {choice && (
          <ModeDialog
            {...choice}
            initialMode={choice.mode}
            guest={!profile || profile.guest}
            busy={busy}
            onClose={() => setChoice(null)}
            onStart={(...args) => void start(...args)}
            onChessTrainer={() => {
              setChoice(null);
              setPage('chessTrainer');
            }}
            onChessArchive={() => {
              setChoice(null);
              setPage('chessArchive');
            }}
            onSignIn={() => {
              setChoice(null);
              setAuthOpen(true);
            }}
          />
        )}
        {lobby && (
          <WaitingDialog
            room={lobby}
            onCancel={() => {
              try {
                connection.send({ type: 'cancel' });
              } catch {}
              setLobby(null);
              setBusy(false);
            }}
            onCopy={(code) => {
              void navigator.clipboard
                .writeText(code)
                .then(() => notify('copied'))
                .catch(() => notify(code));
            }}
          />
        )}
        {passwordResetToken && (
          <PasswordResetDialog token={passwordResetToken}
            onClose={() => { setPasswordResetToken(null); setAuthOpen(true); }} />
        )}
        {authOpen && (
          <AuthDialog
            onClose={() => setAuthOpen(false)}
            onSubmit={(...args) => void signIn(...args)}
            onOAuth={(p) => void oauth(p)}
            onGuest={() => {
              setBusy(true);
              void ensureToken()
                .then(() => setAuthOpen(false))
                .catch(notify)
                .finally(() => setBusy(false));
            }}
            providers={providers}
            busy={busy}
          />
        )}
        {rules && (
          <Modal title={`${t('rules')} · ${t(rules)}`} onClose={() => setRules(null)}>
            <p className="rules-text">{t(`${rules}Rules`)}</p>
          </Modal>
        )}
      </div>
    </NoticeContext.Provider>
  );
}
