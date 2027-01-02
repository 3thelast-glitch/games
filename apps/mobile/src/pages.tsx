import { useEffect, useState, type FormEvent } from 'react';
import type { Profile, PublicPlayer } from '../../../packages/core/src/protocol.ts';
import type { Difficulty, PlayerCount, Seat } from '../../../packages/core/src/game.ts';
import type { TurnTimerSeconds } from '../../../packages/core/src/timing.ts';
import type { ChessGuidanceLevel } from '../../../packages/games/chess/guidance.ts';
import {
  CHESS_AI_STYLES,
  CHESS_TRAINING_FOCUS,
  DEFAULT_CHESS_AI_SESSION,
  type ChessAiSessionConfig,
} from '../../../packages/games/chess/training.ts';
import { RANKS } from '../../../packages/core/src/ranking.ts';
import { Avatar, avatars, Empty, GameArt, Icon, Modal, formatTime } from './components.tsx';
import { gameInfo, upcoming } from './gameViews.tsx';
import { isCommunityGameId } from './CommunityGamesPage.tsx';
import { useI18n, gameSearchAliases } from './i18n.tsx';
import { libraryFilters, gameMatchesLibraryFilter, type LibraryCategory } from './gameLibraryCatalog.ts';
import type { Settings } from './platform.ts';
import { api } from './network.ts';
import { practiceSummary } from './practice.ts';
export type PlayMode = 'local' | 'ai' | 'online' | 'private' | 'lan';
export interface LocalHistory {
  id: string;
  gameId: string;
  mode: 'local' | 'ai';
  winner: Seat | null;
  durationMs: number;
  endedAt: number;
}
// Survives the library's unmount while a game or mode screen is open.
const librarySession = { search: '', category: 'all' as LibraryCategory };

export function HomePage({
  onChoose,
  onRules,
  profile,
  onFavorite,
  onResume,
  hasMatch,
}: {
  onChoose: (id: string, mode?: PlayMode) => void;
  onRules: (id: string) => void;
  profile: Profile | null;
  onFavorite: (id: string) => void;
  onResume: () => void;
  hasMatch: boolean;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState(librarySession.search);
  const [category, setCategory] = useState<LibraryCategory>(librarySession.category);
  useEffect(() => {
    librarySession.search = search;
    librarySession.category = category;
  }, [search, category]);
  const favorites = profile?.favorites ?? [];
  const visibleGames = gameInfo.filter((game) =>
    gameMatchesLibraryFilter(
      game.id,
      t(game.id),
      search,
      category,
      favorites,
      gameSearchAliases(game.id),
    ),
  );
  return (
    <div className="home-page naqla-library page-enter">
      <header className="naqla-library-hero">
        <div>
          <span className="naqla-library-kicker">{t('welcome')}</span>
          <h1>{t('library')}</h1>
        </div>
        <span
          className="naqla-library-count"
          aria-live="polite"
          aria-label={`${t('library')}: ${visibleGames.length} / ${gameInfo.length}`}
        >
          {search.trim() || category !== 'all'
            ? `${visibleGames.length} / ${gameInfo.length}`
            : String(gameInfo.length).padStart(2, '0')}
        </span>
      </header>
      {hasMatch && (
        <button className="resume-banner" onClick={onResume}>
          <span className="live-dot" />
          {t('resumeMatch')}
          <Icon name="arrow" />
        </button>
      )}
      <div className="naqla-library-toolbar">
        <label className="naqla-library-search">
          <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m15.5 15.5 5 5" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('librarySearch')}
            aria-label={t('librarySearch')}
            autoComplete="off"
          />
        </label>
        <div className="naqla-library-filters" role="group" aria-label={t('libraryCategories')}>
          {libraryFilters.map((filter) => (
            <button
              key={filter}
              type="button"
              className="naqla-library-filter"
              aria-pressed={category === filter}
              onClick={() => setCategory(filter)}
            >
              {t(`libraryCategory_${filter}`)}
            </button>
          ))}
        </div>
      </div>
      <section className="game-grid naqla-app-grid" aria-label={t('library')}>
        {visibleGames.map((game) => (
          <article className={`game-card naqla-icon-tile ${game.id}`} key={game.id}>
            <button
              type="button"
              className="play-button naqla-icon-launch"
              onClick={() => onChoose(game.id)}
              aria-label={`${isCommunityGameId(game.id) ? t('communityOpenDetails') : t('play')}: ${t(game.id)}`}
            >
              <span className="naqla-icon-frame">
                <GameArt game={game.id} compact />
              </span>
              <span className="naqla-icon-label" dir="auto" title={t(game.id)}>{t(game.id)}</span>
              {isCommunityGameId(game.id) && <small className="naqla-community-state">{t('communityRuntimeRequired')}</small>}
            </button>
            <button
              type="button"
              className="naqla-icon-info"
              aria-label={`${t('rules')}: ${t(game.id)}`}
              title={t('rules')}
              onClick={() => onRules(game.id)}
            >
              <Icon name="info" size={16} />
            </button>
            <button
              type="button"
              className="naqla-icon-favorite"
              aria-label={`${t('favorites')}: ${t(game.id)}`}
              aria-pressed={favorites.includes(game.id)}
              title={t('favorites')}
              onClick={() => onFavorite(game.id)}
            >
              <Icon name="heart" size={16} />
            </button>
          </article>
        ))}
      </section>
      {visibleGames.length === 0 && (
        <div className="naqla-library-empty" role="status">
          <strong>{t('libraryEmpty')}</strong>
          <button
            type="button"
            onClick={() => { setSearch(''); setCategory('all'); }}
          >
            {t('libraryReset')}
          </button>
        </div>
      )}
      <section className="play-way">
        <div className="section-heading">
          <h2>{t('playYourWay')}</h2>
          <span className="small-muted">{t('noAccount')}</span>
        </div>
        <div className="way-grid">
          <button className="way-card" onClick={() => onChoose('abalone', 'local')}>
            <span className="way-icon">
              <Icon name="people" size={25} />
            </span>
            <span>
              <strong>{t('onePhone')}</strong>
              <small>{t('onePhoneDesc')}</small>
            </span>
            <Icon name="arrow" />
          </button>
          <button className="way-card" onClick={() => onChoose('quoridor', 'ai')}>
            <span className="way-icon mint">
              <Icon name="ai" size={25} />
            </span>
            <span>
              <strong>{t('practice')}</strong>
              <small>{t('practiceDesc')}</small>
            </span>
            <Icon name="arrow" />
          </button>
        </div>
      </section>
      <section className="coming-section">
        <div className="section-heading">
          <div>
            <h2>{t('upNext')}</h2>
            <p>{t('upNextDesc')}</p>
          </div>
          <span className="outline-pill">{t('comingSoon')}</span>
        </div>
        <div className="upcoming-grid">
          {upcoming.map((game, i) => (
            <div className="upcoming-game" key={game}>
              <span aria-hidden="true">{['♞', '◐', '◡'][i]}</span>
              <strong>{t(game)}</strong>
              <small>{t('comingSoon')}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
export function ModeDialog({
  gameId,
  initialMode,
  onClose,
  onStart,
  guest,
  onSignIn,
  busy,
  onChessTrainer,
  onChessArchive,
}: {
  gameId: string;
  initialMode?: PlayMode;
  onClose: () => void;
  onStart: (
    mode: PlayMode,
    difficulty: Difficulty,
    ranked: boolean,
    playerCount: PlayerCount,
    turnSeconds: TurnTimerSeconds | null,
    code?: string,
    chessAi?: ChessAiSessionConfig,
  ) => void;
  guest: boolean;
  onSignIn: () => void;
  busy: boolean;
  onChessTrainer?: () => void;
  onChessArchive?: () => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<PlayMode>(initialMode ?? 'local'),
    [difficulty, setDifficulty] = useState<Difficulty>('medium'),
    [ranked, setRanked] = useState(false),
    [playerCount, setPlayerCount] = useState<PlayerCount>(2),
    [turnSeconds, setTurnSeconds] = useState<TurnTimerSeconds | null>(
      gameId === 'digitalGame' ? 60 : null,
    ),
    [chessStyle, setChessStyle] = useState<ChessAiSessionConfig['style']>(
      DEFAULT_CHESS_AI_SESSION.style,
    ),
    [chessCoach, setChessCoach] = useState(DEFAULT_CHESS_AI_SESSION.coach),
    [chessFocus, setChessFocus] = useState<ChessAiSessionConfig['focus']>(
      DEFAULT_CHESS_AI_SESSION.focus,
    ),
    [chessMinutes, setChessMinutes] = useState<ChessAiSessionConfig['minutes']>(
      DEFAULT_CHESS_AI_SESSION.minutes,
    ),
    [chessGuidance, setChessGuidance] = useState<ChessGuidanceLevel>(
      DEFAULT_CHESS_AI_SESSION.guidance ?? 'full',
    ),
    [code, setCode] = useState('');
  return (
    <Modal title={t('chooseMode')} onClose={onClose}>
      <div className="mode-game">
        <GameArt game={gameId} compact />
        <div>
          <span className="eyebrow">BOARD ARENA</span>
          <h3>{t(gameId)}</h3>
          <p>{t('chooseModeDesc')}</p>
        </div>
      </div>
      {gameId === 'chess' && (
        <button
          className="button secondary full chess-trainer-entry"
          type="button"
          onClick={onChessTrainer}
        >
          <Icon name="trophy" />
          <span>
            <strong>{t('chessTacticalTrainer')}</strong>
            <small>{t('chessTrainerEntryDesc')}</small>
          </span>
        </button>
      )}
      {gameId === 'chess' && (
        <button
          className="button secondary full chess-trainer-entry"
          type="button"
          onClick={onChessArchive}
        >
          <Icon name="clock" />
          <span>
            <strong>{t('chessSavedGames')}</strong>
            <small>{t('chessArchiveEntryDesc')}</small>
          </span>
        </button>
      )}
      <div className="mode-grid">
        {([...(['local', 'ai', 'online', 'private'] as PlayMode[]), ...(gameId === 'reversi' ? ['lan' as PlayMode] : [])]).map((item, i) => (
          <button
            key={item}
            className={`mode-card ${mode === item ? 'selected' : ''}`}
            onClick={() => setMode(item)}
            aria-pressed={mode === item}
          >
            <Icon name={['people', 'ai', 'globe', 'lock', 'globe'][i]} />
            <strong>{t(item)}</strong>
            <small>{t(`${item}Desc`)}</small>
            {mode === item && (
              <span className="mode-check">
                <Icon name="check" size={14} />
              </span>
            )}
          </button>
        ))}
      </div>
      {gameId === 'digitalGame' && mode !== 'ai' && (
        <fieldset>
          <legend>{t('playerCountLabel')}</legend>
          <div className="segmented">
            {([2, 3, 4] as PlayerCount[]).map((count) => (
              <button key={count} aria-pressed={playerCount === count} onClick={() => setPlayerCount(count)}>
                {count}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {gameId === 'digitalGame' && (
        <p className="small-muted">{t('digitalTurnTime')}</p>
      )}
      {gameId === 'reversi' && (
        <fieldset>
          <legend>{t('turn')} ⏱</legend>
          <div className="segmented">
            <button aria-pressed={turnSeconds === null} onClick={() => setTurnSeconds(null)}>
              {t('off')}
            </button>
            {([15, 30, 45, 60, 90] as TurnTimerSeconds[]).map((seconds) => (
              <button
                key={seconds}
                aria-pressed={turnSeconds === seconds}
                onClick={() => setTurnSeconds(seconds)}
              >
                {seconds}s
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {mode === 'ai' && (
        <fieldset>
          <legend>{t('difficulty')}</legend>
          <div className="segmented">
            {(['easy', 'medium', 'hard'] as const).map((d) => (
              <button key={d} aria-pressed={difficulty === d} onClick={() => setDifficulty(d)}>
                {t(d)}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {gameId === 'digitalGame' && mode === 'ai' && (
        <>
          <p className="small-muted">{t('digitalAiSeats')}</p>
          <p className="small-muted">
            {t(difficulty === 'hard' ? 'digitalAiStyleHard' : 'digitalAiStyleEasyMedium')}
          </p>
        </>
      )}
      {gameId === 'chess' && mode === 'ai' && (
        <div className="chess-ai-setup">
          <fieldset>
            <legend>{t('chessMatchTime')}</legend>
            <div className="segmented chess-time-segmented">
              <button
                aria-pressed={chessMinutes === null}
                onClick={() => setChessMinutes(null)}
              >
                {t('chessNoTimeLimit')}
              </button>
              {([3, 5, 10, 15] as const).map((minutes) => (
                <button
                  key={minutes}
                  aria-pressed={chessMinutes === minutes}
                  onClick={() => setChessMinutes(minutes)}
                >
                  {minutes} {t('minutes')}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('chessBotStyle')}</legend>
            <div className="chess-ai-style-grid">
              {CHESS_AI_STYLES.map((style) => (
                <button
                  key={style}
                  className={chessStyle === style ? 'selected' : ''}
                  aria-pressed={chessStyle === style}
                  onClick={() => setChessStyle(style)}
                >
                  <strong>{t(`chessBotStyle_${style}`)}</strong>
                  <small>{t(`chessBotStyleDesc_${style}`)}</small>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="chess-guidance-setup">
            <legend>{t('chessGuidanceLevel')}</legend>
            <div className="chess-guidance-level-grid">
              {(['full', 'light', 'test'] as const).map((level) => (
                <button
                  key={level}
                  aria-pressed={chessGuidance === level}
                  className={chessGuidance === level ? 'selected' : ''}
                  onClick={() => setChessGuidance(level)}
                >
                  <strong>{t(`chessGuidanceLevel_${level}`)}</strong>
                  <small>{t(`chessGuidanceLevelDesc_${level}`)}</small>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="chess-coach-setup">
            <legend>{t('chessCoachMode')}</legend>
            <label className="toggle-row">
              <span>
                <strong>{t('chessCoachEnable')}</strong>
                <small>{t('chessCoachEnableDesc')}</small>
              </span>
              <input
                type="checkbox"
                checked={chessCoach}
                onChange={(event) => setChessCoach(event.target.checked)}
              />
            </label>
            {chessCoach && (
              <div className="chess-training-focus-grid">
                {CHESS_TRAINING_FOCUS.map((focus) => (
                  <button
                    key={focus}
                    aria-pressed={chessFocus === focus}
                    className={chessFocus === focus ? 'selected' : ''}
                    onClick={() => setChessFocus(focus)}
                  >
                    {t(`chessTrainingFocus_${focus}`)}
                  </button>
                ))}
              </div>
            )}
          </fieldset>
        </div>
      )}
      {mode === 'online' && (
        <>
          <div className="segmented">
            <button aria-pressed={!ranked} onClick={() => setRanked(false)}>
              {t('casual')}
            </button>
            <button aria-pressed={ranked} onClick={() => setRanked(true)}>
              {t('ranked')} <Icon name="trophy" size={16} />
            </button>
          </div>
          {ranked && guest && (
            <p className="inline-notice">
              {t('rankedSignIn')}{' '}
              <button className="text-button" onClick={onSignIn}>
                {t('signIn')}
              </button>
            </p>
          )}
        </>
      )}
      {mode === 'private' ? (
        <div className="private-actions">
          <button
            className="button primary"
            disabled={busy}
            onClick={() =>
              onStart(
                mode,
                difficulty,
                false,
                playerCount,
                turnSeconds,
                undefined,
                undefined,
              )
            }
          >
            <Icon name="lock" />
            {t('createRoom')}
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onStart(
                mode,
                difficulty,
                false,
                playerCount,
                turnSeconds,
                code,
                undefined,
              );
            }}
          >
            <label>
              {t('roomCode')}
              <input
                value={code}
                onChange={(e) =>
                  setCode(
                    e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z2-9]/g, '')
                      .slice(0, 6),
                  )
                }
                minLength={6}
                maxLength={6}
                required
                placeholder="ABC234"
                autoCapitalize="characters"
                dir="ltr"
              />
            </label>
            <button className="button secondary" disabled={code.length !== 6 || busy}>
              {t('joinRoom')}
            </button>
          </form>
        </div>
      ) : (
        <button
          className="button primary full"
          disabled={busy || (ranked && guest && mode === 'online')}
          onClick={() =>
            onStart(
              mode,
              difficulty,
              ranked,
              mode === 'ai' ? 2 : playerCount,
              turnSeconds,
              undefined,
              gameId === 'chess' && mode === 'ai'
                ? {
                    style: chessStyle,
                    coach: chessCoach,
                    focus: chessFocus,
                    minutes: chessMinutes,
                    guidance: chessGuidance,
                  }
                : undefined,
            )
          }
        >
          {t(mode === 'online' ? 'quickMatch' : mode === 'lan' ? 'lanOpen' : 'start')}
          <Icon name="arrow" />
        </button>
      )}
    </Modal>
  );
}
export function WaitingDialog({
  room,
  onCancel,
  onCopy,
}: {
  room:
    | {
        type: 'room';
        code: string;
        gameId: string;
        expiresAt: number;
        playerCount: PlayerCount;
        turnSeconds: TurnTimerSeconds | null;
        joined: number;
      }
    | {
        type: 'queued';
        gameId: string;
        ranked: boolean;
        playerCount: PlayerCount;
        turnSeconds: TurnTimerSeconds | null;
      };
  onCancel: () => void;
  onCopy: (text: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Modal title={t(room.type === 'room' ? 'private' : 'quickMatch')} onClose={onCancel}>
      <div className="waiting-content">
        <div className="search-orbit">
          <Icon name={room.type === 'room' ? 'lock' : 'globe'} size={35} />
        </div>
        <span className="eyebrow">{t(room.gameId)}</span>
        <h3>{t(room.type === 'room' ? 'waitingFriend' : 'searching')}</h3>
        <p>{t(room.type === 'room' ? 'shareCode' : 'searchHint')}</p>
        <p className="small-muted">
          {t('playerCountLabel')}: {room.type === 'room' ? `${room.joined}/${room.playerCount}` : room.playerCount}
        </p>
        {room.gameId === 'digitalGame' ? (
          <p className="small-muted">{t('digitalTurnTime')}</p>
        ) : (
          (room.turnSeconds !== null || room.gameId === 'reversi') && (
            <p className="small-muted">
              {t('turn')}: {room.turnSeconds === null ? t('off') : `${room.turnSeconds}s`}
            </p>
          )
        )}
        {room.type === 'room' && (
          <>
            <div className="room-code" dir="ltr">
              {room.code}
            </div>
            <button className="button secondary" onClick={() => onCopy(room.code)}>
              <Icon name="copy" />
              {t('copy')}
            </button>
            <small>{t('roomExpires')}</small>
          </>
        )}
      </div>
      <button className="button ghost full" onClick={onCancel}>
        {t('cancel')}
      </button>
    </Modal>
  );
}
export function AuthDialog({
  onClose,
  onSubmit,
  onOAuth,
  onGuest,
  providers,
  busy,
}: {
  onClose: () => void;
  onSubmit: (create: boolean, name: string, email: string, password: string) => void;
  onOAuth: (provider: 'google' | 'apple') => void;
  onGuest: () => void;
  providers: { google: boolean; apple: boolean; emailRecovery?: boolean };
  busy: boolean;
}) {
  const { t } = useI18n();
  const [create, setCreate] = useState(false),
    [name, setName] = useState(''),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [resetMessage, setResetMessage] = useState(''),
    [resetBusy, setResetBusy] = useState(false);
  return (
    <Modal title={t('accountTitle')} onClose={onClose}>
      <p className="modal-description">{t('accountDesc')}</p>
      <div className="provider-buttons">
        {(['google', 'apple'] as const).map((p) => (
          <button
            className="button secondary"
            key={p}
            disabled={!providers[p] || busy}
            onClick={() => onOAuth(p)}
          >
            <span className="provider-letter">{p === 'google' ? 'G' : '●'}</span>
            {t(p)}
            {!providers[p] && <small>{t('notConfigured')}</small>}
          </button>
        ))}
      </div>
      <div className="divider-label">{t('email')}</div>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(create, name, email, password);
        }}
      >
        {create && (
          <label>
            {t('name')}
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={24}
              autoComplete="nickname"
            />
          </label>
        )}
        <label>
          {t('email')}
          <input
            type="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </label>
        <label>
          {t('password')}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={create ? 12 : 1}
            maxLength={128}
            required
            autoComplete={create ? 'new-password' : 'current-password'}
            placeholder={create ? t('passwordHint') : ''}
          />
        </label>
        <button className="button primary" disabled={busy}>
          {t(create ? 'createAccount' : 'signIn')}
        </button>
      </form>
      {!create && providers.emailRecovery && (
        <>
          <button className="text-button auth-switch" type="button" disabled={busy || resetBusy}
            onClick={async () => {
              setResetBusy(true);
              setResetMessage('');
              try {
                await api('/api/auth/password/reset/request', null, { email });
                setResetMessage(t('passwordResetSent'));
              } catch (error) {
                setResetMessage(error instanceof Error ? error.message : String(error));
              } finally {
                setResetBusy(false);
              }
            }}>
            {t('forgotPassword')}
          </button>
          {resetMessage && <p role="status" className="small-muted">{resetMessage}</p>}
        </>
      )}
      <button className="text-button auth-switch" onClick={() => setCreate(!create)}>
        {t(create ? 'haveAccount' : 'needAccount')}
      </button>
      <button className="button ghost full" onClick={onGuest} disabled={busy}>
        {t('continueGuest')}
      </button>
      <button className="text-button auth-switch" onClick={onClose}>
        {t('continueOffline')}
      </button>
    </Modal>
  );
}
export function PasswordResetDialog({
  token,
  onClose,
}: {
  token: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [complete, setComplete] = useState(false);
  return (
    <Modal title={t('resetPasswordTitle')} onClose={onClose}>
      <p className="modal-description">{t('resetPasswordDescription')}</p>
      {!complete && (
        <form className="form-stack" onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setMessage('');
          try {
            await api('/api/auth/password/reset/complete', null, { token, nextPassword: password });
            setComplete(true);
            setPassword('');
            setMessage(t('passwordResetComplete'));
          } catch (error) {
            setMessage(error instanceof Error ? error.message : String(error));
          } finally { setBusy(false); }
        }}>
          <label>
            {t('password')}
            <input type="password" required minLength={12} maxLength={128}
              value={password} onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password" />
          </label>
          <button className="button primary" disabled={busy}>{t('resetPasswordTitle')}</button>
        </form>
      )}
      {message && <p role="status" className="small-muted">{message}</p>}
      {complete && <button className="button primary" onClick={onClose}>{t('signIn')}</button>}
    </Modal>
  );
}

export function ProfilePage({
  profile,
  localHistory,
  onSave,
  onSignIn,
  onAddFriend,
  onRemoveFriend,
}: {
  profile: Profile | null;
  localHistory: LocalHistory[];
  onSave: (data: unknown) => void;
  onSignIn: () => void;
  onAddFriend: (code: string) => void;
  onRemoveFriend: (id: string) => void;
}) {
  const { t, lang } = useI18n();
  const practice = practiceSummary(localHistory);
  const [editing, setEditing] = useState(false),
    [name, setName] = useState(profile?.name ?? ''),
    [avatar, setAvatar] = useState(profile?.avatar ?? 'orbit'),
    [friend, setFriend] = useState('');
  useEffect(() => {
    setName(profile?.name ?? '');
    setAvatar(profile?.avatar ?? 'orbit');
  }, [profile?.name, profile?.avatar]);
  return (
    <div className="page-enter">
      <div className="page-heading">
        <span className="eyebrow">{t('profileEyebrow')}</span>
        <h1>{t('profile')}</h1>
      </div>
      <section className="profile-hero panel">
        <Avatar name={profile?.name ?? t('guest')} avatar={profile?.avatar} large />
        <div>
          <span className="eyebrow">
            {t('level')} {profile?.level ?? 1}
          </span>
          <h2>{profile?.name ?? t('guest')}</h2>
          <p>{profile?.guest || !profile ? t('guestNote') : t('accountDesc')}</p>
        </div>
        <button
          className="button secondary"
          onClick={() => {
            if (!profile || profile.guest) onSignIn();
            else setEditing(true);
          }}
        >
          {!profile || profile.guest ? t('signIn') : t('editProfile')}
        </button>
      </section>
      <div className="section-heading">
        <h2>{t('onlineStats')}</h2>
      </div>
      <div className="stats-grid">
        {[
          ['matches', profile?.totalMatches ?? 0],
          ['wins', profile?.wins ?? 0],
          ['losses', profile?.losses ?? 0],
          ['winRate', `${profile?.winRate ?? 0}%`],
        ].map(([label, value]) => (
          <div className="stat-card" key={label}>
            <strong>{value}</strong>
            <span>{t(String(label))}</span>
          </div>
        ))}
      </div>
      {localHistory.length > 0 && (
        <section className="panel practice-profile" aria-label={t('practiceStatsTitle')}>
          <div className="section-heading">
            <div>
              <h2>{t('practiceStatsTitle')}</h2>
              <p className="small-muted">{t('practiceStatsScope')}</p>
            </div>
          </div>
          <div className="stats-grid">
            {([
              ['practiceAiMatches', practice.aiMatches],
              ['practiceAiWins', practice.aiWins],
              ['practiceAiLosses', practice.aiLosses],
              ['practiceAiDraws', practice.aiDraws],
              ['practiceLocalMatches', practice.localMatches],
            ] as const).map(([label, value]) => (
              <div className="stat-card" key={label}>
                <strong>{value}</strong>
                <span>{t(label)}</span>
              </div>
            ))}
          </div>
          {practice.byGame.length > 0 && (
            <div className="practice-game-list">
              <h3>{t('practiceByGame')}</h3>
              {practice.byGame.map((entry) => (
                <div className="practice-game-row" key={entry.gameId}>
                  <strong>{t(entry.gameId)}</strong>
                  <span>{entry.aiMatches} {t('practiceAiMatches')}</span>
                  <small>{entry.aiWins} {t('practiceShortWins')} · {entry.aiDraws} {t('practiceShortDraws')} · {entry.aiLosses} {t('practiceShortLosses')}</small>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <div className="profile-columns">
        <section className="panel">
          <h2>{t('ranking')}</h2>
          {gameInfo.filter(g => !['ludo','appleWorm','basketballLine','backroomBill','arithmetica','survivalBuilder','towerDestiny','gasStation','supertux','freecivWeb','mindustry'].includes(g.id)).map((g) => (
            <div className="rating-row" key={g.id}>
              <span className={`game-glyph ${g.id}`}>{g.icon}</span>
              <div>
                <strong>{t(g.id)}</strong>
                <small>{t(profile?.ratings[g.id]?.rank ?? 'Silver')}</small>
              </div>
              <strong className="rating-number">
                {profile?.ratings[g.id]?.rating ?? 1000}
                <small>
                  {profile?.ratings[g.id]?.position ? `#${profile.ratings[g.id].position}` : '—'}
                </small>
              </strong>
            </div>
          ))}
        </section>
        <section className="panel">
          <h2>{t('favorites')}</h2>
          {gameInfo.filter(g => !['ludo','appleWorm','basketballLine','backroomBill','arithmetica','survivalBuilder','towerDestiny','gasStation','supertux','freecivWeb','mindustry'].includes(g.id)).map((g) => (
            <label className="favorite-row" key={g.id}>
              <span>{t(g.id)}</span>
              <input
                type="checkbox"
                checked={profile?.favorites.includes(g.id) ?? false}
                onChange={() =>
                  onSave({
                    favorites: profile?.favorites.includes(g.id)
                      ? profile.favorites.filter((x) => x !== g.id)
                      : [...(profile?.favorites ?? []), g.id],
                  })
                }
              />
            </label>
          ))}
        </section>
      </div>
      <section className="panel history-panel">
        <h2>{t('recent')}</h2>
        {profile?.history.length ? (
          <div className="history-list">
            {profile.history.map((h) => (
              <div className="history-row" key={h.matchId}>
                <span className={`result-dot ${h.result}`} />
                <div>
                  <strong>{t(h.gameId)}</strong>
                  <small>
                    {h.opponent} · {new Date(h.endedAt).toLocaleDateString(lang)}
                  </small>
                </div>
                <span>
                  {t(
                    h.result === 'win' ? 'victory' : h.result === 'loss' ? 'defeat' : 'drawResult',
                  )}
                </span>
                <strong className={h.ratingDelta >= 0 ? 'mint-text' : 'error-text'}>
                  {h.ranked ? `${h.ratingDelta > 0 ? '+' : ''}${h.ratingDelta}` : '—'}
                </strong>
              </div>
            ))}
          </div>
        ) : (
          <Empty icon="clock">{t('noMatches')}</Empty>
        )}
      </section>
      {localHistory.length > 0 && (
        <section className="panel history-panel">
          <h2>{t('localHistory')}</h2>
          {localHistory.slice(0, 10).map((h) => (
            <div className="history-row" key={h.id}>
              <Icon name={h.mode === 'local' ? 'people' : 'ai'} />
              <div>
                <strong>{t(h.gameId)}</strong>
                <small>{t(h.mode)}</small>
              </div>
              <span>
                {h.winner === null ? t('drawResult') : t(h.winner === 0 ? 'player1' : 'player2')}
              </span>
              <strong>{formatTime(h.durationMs)}</strong>
            </div>
          ))}
        </section>
      )}
      <section className="panel friends-panel">
        <div className="section-heading">
          <h2>{t('friends')}</h2>
          {profile && (
            <small>
              {t('friendCode')}: <b dir="ltr">{profile.friendCode}</b>
            </small>
          )}
        </div>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            onAddFriend(friend);
            setFriend('');
          }}
        >
          <label>
            {t('followFriend')}
            <input
              value={friend}
              onChange={(e) =>
                setFriend(
                  e.target.value
                    .toUpperCase()
                    .replace(/[^A-F0-9]/g, '')
                    .slice(0, 12),
                )
              }
              required
              minLength={12}
              maxLength={12}
              dir="ltr"
              placeholder="A1B2C3D4E5F6"
            />
          </label>
          <button className="button secondary" disabled={friend.length !== 12}>
            {t('addFriend')}
          </button>
        </form>
        {profile?.friends.length ? (
          profile.friends.map((p) => (
            <div className="friend-row" key={p.id}>
              <Avatar name={p.name} avatar={p.avatar} />
              <strong>{p.name}</strong>
              <button className="text-button" onClick={() => onRemoveFriend(p.id)}>
                {t('remove')}
              </button>
            </div>
          ))
        ) : (
          <p className="small-muted">{t('noFriends')}</p>
        )}
      </section>
      {editing && (
        <Modal title={t('profile')} onClose={() => setEditing(false)}>
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              onSave({ name, avatar });
              setEditing(false);
            }}
          >
            <label>
              {t('name')}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={24}
              />
            </label>
            <fieldset>
              <legend>{t('avatar')}</legend>
              <div className="avatar-picker">
                {Object.keys(avatars).map((a) => (
                  <button
                    type="button"
                    aria-pressed={a === avatar}
                    aria-label={a}
                    key={a}
                    onClick={() => setAvatar(a)}
                  >
                    <Avatar avatar={a} />
                  </button>
                ))}
              </div>
            </fieldset>
            <button className="button primary">{t('save')}</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
export function LeaderboardPage({
  ensureToken,
  onError,
}: {
  ensureToken: () => Promise<string>;
  onError: (e: unknown) => void;
}) {
  const { t } = useI18n();
  const [game, setGame] = useState('abalone'),
    [period, setPeriod] = useState('global'),
    [entries, setEntries] = useState<
      (PublicPlayer & { position: number; score: number; played: number })[]
    >([]),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void ensureToken()
      .then((token) =>
        api<{ entries: typeof entries }>(`/api/leaderboard?gameId=${game}&period=${period}`, token),
      )
      .then((result) => {
        if (active) setEntries(result.entries);
      })
      .catch((error) => {
        if (active) {
          setEntries([]);
          onError(error);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [game, period]);
  return (
    <div className="page-enter arena-page">
      <div className="page-heading">
        <span className="eyebrow">{t('rankingsEyebrow')}</span>
        <h1>{t('leaderboards')}</h1>
        <p>{t('leaderboardDesc')}</p>
      </div>
      <div className="leaderboard-controls">
        <div className="arena-game-scroll" role="group" aria-label={t('library')} tabIndex={0}>
          <div className="segmented">
            {gameInfo.filter(g => !['ludo','appleWorm','basketballLine','backroomBill','arithmetica','survivalBuilder','towerDestiny','gasStation','supertux','freecivWeb','mindustry'].includes(g.id)).map((g) => (
              <button key={g.id} onClick={() => setGame(g.id)} aria-pressed={game === g.id}>
                {t(g.id)}
              </button>
            ))}
          </div>
        </div>
        <div className="period-tabs">
          {['global', 'weekly', 'monthly', 'friends'].map((p) => (
            <button aria-pressed={p === period} key={p} onClick={() => setPeriod(p)}>
              {t(p === 'friends' ? 'friendsBoard' : p)}
            </button>
          ))}
        </div>
      </div>
      <section className="panel leaderboard-panel">
        {loading ? (
          <div className="loading-state">
            <span className="spinner" />
            {t('connecting')}
          </div>
        ) : entries.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('name')}</th>
                  <th>{t('ranking')}</th>
                  <th>{t(period === 'weekly' || period === 'monthly' ? 'gain' : 'rating')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((player) => (
                  <tr key={player.id}>
                    <td>{String(player.position).padStart(2, '0')}</td>
                    <td>
                      <span className="table-player">
                        <Avatar name={player.name} avatar={player.avatar} />
                        {player.name}
                      </span>
                    </td>
                    <td>
                      <span className={`rank-badge ${player.rank.toLowerCase()}`}>
                        {t(player.rank)}
                      </span>
                    </td>
                    <td>
                      {player.score > 0 && (period === 'weekly' || period === 'monthly') ? '+' : ''}
                      {player.score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon="trophy">{t('emptyBoard')}</Empty>
        )}
      </section>
      <p className="small-muted">{t('weeklyNote')}</p>
      <section className="rank-ladder">
        <h2>{t('rankLadder')}</h2>
        <div>
          {RANKS.map((rank, i) => (
            <article key={rank}>
              <span className={`rank-emblem rank-${i}`}>
                <Icon name="trophy" size={25} />
              </span>
              <strong>{t(rank)}</strong>
              <small>
                {['< 1000', '1000–1199', '1200–1399', '1400–1599', '1600–1799', '1800+'][i]}
              </small>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
export function SettingsPage({
  settings,
  onChange,
  profile,
  onAuth,
  onLogout,
  onLogoutAll,
  onChangePassword,
  onVerifyEmail,
  canEmailRecovery = false,
}: {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  profile: Profile | null;
  onAuth: () => void;
  onLogout: () => void;
  onLogoutAll?: () => Promise<void>;
  onChangePassword?: (current: string, next: string) => Promise<void>;
  onVerifyEmail?: () => Promise<void>;
  canEmailRecovery?: boolean;
}) {
  const { t } = useI18n();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityMessage, setSecurityMessage] = useState('');
  return (
    <div className="page-enter settings-page">
      <div className="page-heading">
        <span className="eyebrow">{t('settingsEyebrow')}</span>
        <h1>{t('preferences')}</h1>
        <p>{t('preferencesDesc')}</p>
      </div>
      <section className="panel">
        <h2>{t('settings')}</h2>
        <div className="setting-row">
          <div>
            <strong>{t('language')}</strong>
          </div>
          <div className="segmented">
            <button aria-pressed={settings.lang === 'en'} onClick={() => onChange({ lang: 'en' })}>
              English
            </button>
            <button aria-pressed={settings.lang === 'ar'} onClick={() => onChange({ lang: 'ar' })}>
              العربية
            </button>
          </div>
        </div>
        {(['sound', 'haptics', 'reduceMotion', 'notifications'] as const).map((key) => (
          <label className="setting-row" key={key}>
            <div>
              <strong>{t(key)}</strong>
              {key === 'notifications' && <small>{t('notificationHint')}</small>}
            </div>
            <input
              role="switch"
              className="switch"
              type="checkbox"
              checked={settings[key]}
              onChange={(e) => onChange({ [key]: e.target.checked })}
            />
          </label>
        ))}
      </section>
      <section className="panel">
        <h2>{t('account')}</h2>
        <div className="setting-row">
          <div className="account-setting">
            <Avatar name={profile?.name} />
            <div>
              <strong>{profile?.name ?? t('guest')}</strong>
              <small>
                {profile?.guest ? t('guest') : profile?.id ? t('connected') : t('offline')}
              </small>
            </div>
          </div>
          <button
            className="button secondary"
            onClick={profile && !profile.guest ? onLogout : onAuth}
          >
            {t(profile && !profile.guest ? 'signOut' : 'signIn')}
          </button>
        </div>
        {profile && !profile.guest && (
          <div className="form-stack">
            {onLogoutAll && (
              <button type="button" className="button secondary" disabled={securityBusy}
                onClick={async () => {
                  setSecurityBusy(true);
                  setSecurityMessage('');
                  try { await onLogoutAll(); }
                  catch (error) { setSecurityMessage(error instanceof Error ? error.message : String(error)); }
                  finally { setSecurityBusy(false); }
                }}>
                {t('signOutAllDevices')}
              </button>
            )}
            {profile.accountProvider === 'email' && (
              <>
                <small role="status">{t(profile.emailVerified ? 'emailVerified' : 'emailNotVerified')}</small>
                {!profile.emailVerified && canEmailRecovery && onVerifyEmail && (
                  <button className="button secondary" type="button" disabled={securityBusy}
                    onClick={async () => {
                      setSecurityBusy(true);
                      setSecurityMessage('');
                      try { await onVerifyEmail(); setSecurityMessage(t('verificationEmailSent')); }
                      catch (error) { setSecurityMessage(error instanceof Error ? error.message : String(error)); }
                      finally { setSecurityBusy(false); }
                    }}>
                    {t('sendVerificationEmail')}
                  </button>
                )}
                {onChangePassword && (
                  <form className="form-stack" onSubmit={async (event) => {
                    event.preventDefault();
                    setSecurityBusy(true);
                    setSecurityMessage('');
                    try {
                      await onChangePassword(currentPassword, newPassword);
                      setCurrentPassword('');
                      setNewPassword('');
                      setSecurityMessage(t('passwordResetComplete'));
                    } catch (error) {
                      setSecurityMessage(error instanceof Error ? error.message : String(error));
                    } finally { setSecurityBusy(false); }
                  }}>
                    <label>{t('currentPassword')}
                      <input type="password" required value={currentPassword} minLength={1} maxLength={128}
                        autoComplete="current-password" onChange={(event) => setCurrentPassword(event.target.value)} />
                    </label>
                    <label>{t('newPassword')}
                      <input type="password" required value={newPassword} minLength={12} maxLength={128}
                        autoComplete="new-password" onChange={(event) => setNewPassword(event.target.value)} />
                    </label>
                    <button className="button secondary" disabled={securityBusy}>{t('changePassword')}</button>
                  </form>
                )}
              </>
            )}
            {securityMessage && <p role="status" className="small-muted">{securityMessage}</p>}
          </div>
        )}
      </section>
      <section className="panel lan-panel">
        <Icon name="globe" />
        <div>
          <h3>{t('lan')}</h3>
          <p>{t('lanDesc')}</p>
        </div>
        <span className="outline-pill">{t('lanReversiOnly')}</span>
      </section>
      <footer className="app-footer">
        <strong>{t('about')}</strong>
        <p>{t('privacyNote')}</p>
      </footer>
    </div>
  );
}
