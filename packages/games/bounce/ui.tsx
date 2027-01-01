/**
 * خط وكرة (Line & Ball) — the playable game component.
 *
 * Architecture per the advisor contract: the canvas reads RenderFrame
 * every animation frame outside React state; React renders the chrome
 * (HUD, status line, upgrade buttons, sheets) from FlowState, refreshed
 * on engine events and at most 4×/s otherwise. The engine (state.ts)
 * owns every rule; this file only wires input, sound, saves and pixels.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BounceAudio } from './audio.ts';
import { FIELD_HEIGHT, FIELD_WIDTH } from './config.ts';
import { formatCash, type UpgradeId } from './economy.ts';
import { claimSession, loadSave, storeSave, type BounceSaveData } from './persistence.ts';
import { BounceRenderer } from './renderer.ts';
import { BounceEngine, type FlowState, type GameSpeed } from './state.ts';

export interface BounceGameProps {
  t: (key: string) => string;
  lang: 'en' | 'ar';
  sound: boolean;
  reduceMotion: boolean;
  onToggleSound: () => void;
  onExit: () => void;
}

const UPGRADES: readonly { id: UpgradeId; nameKey: string }[] = [
  { id: 'bounceValue', nameKey: 'bounceValueName' },
  { id: 'maxLines', nameKey: 'bounceLinesName' },
  { id: 'bounciness', nameKey: 'bounceBouncinessName' },
];

const CASH_FORMATTED_KEYS = new Set([
  'bounceWelcomeBack',
  'bounceMilestone',
  'bounceBallEarned',
  'bounceCantAfford',
  'bounceCantAffordTime',
]);

function fill(template: string, params: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(params)) out = out.replaceAll(`{${key}}`, value);
  return out;
}

function upgradeValueText(id: UpgradeId, value: number): string {
  return id === 'bounciness' ? `${Math.round(value * 100)}%` : String(value);
}

export function BounceGame(props: BounceGameProps) {
  const { t, lang } = props;
  const engineRef = useRef<BounceEngine | null>(null);
  if (!engineRef.current) engineRef.current = new BounceEngine();
  const engine = engineRef.current;
  const rendererRef = useRef<BounceRenderer | null>(null);
  const audioRef = useRef<BounceAudio | null>(null);
  if (!audioRef.current) audioRef.current = new BounceAudio(props.sound);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const soundRef = useRef(props.sound);
  soundRef.current = props.sound;
  const reduceMotionRef = useRef(props.reduceMotion);
  reduceMotionRef.current = props.reduceMotion;
  const saveInFlight = useRef(false);
  const firstPointer = useRef<number | null>(null);
  const lastChalkAt = useRef(0);
  const lastPointerPos = useRef<{ x: number; y: number; at: number } | null>(null);
  const ballDirRef = useRef(0);

  const [flow, setFlow] = useState<FlowState>(() => engine.getFlowState());
  const [ready, setReady] = useState(false);

  // ------------------------------------------------------------ lifecycle
  useEffect(() => {
    const audio = audioRef.current!;
    audio.enabled = soundRef.current;
    let disposed = false;
    void (async () => {
      const save = await loadSave();
      if (disposed) return;
      if (save) {
        engine.hydrate({
          cash: Number(save.cash),
          levels: save.levels,
          lifetime: save.lifetime,
          progress: save.progress,
          settings: {
            speed: save.settings.speed,
            offsetLine: save.settings.offsetLine,
            twoTap: save.settings.twoTap,
          },
          awayMs: save.savedAt ? Date.now() - save.savedAt : 0,
        });
      } else if (!engine.progress.tutorialDone) {
        engine.hydrate({
          cash: 0,
          levels: { bounceValue: 0, maxLines: 0, bounciness: 0 },
          lifetime: engine.lifetime,
          progress: engine.progress,
          settings: engine.settings,
          awayMs: 0,
        });
      }
      setFlow(engine.getFlowState());
      setReady(true);
    })();

    const flushSave = () => {
      const data: BounceSaveData = {
        version: 1,
        savedAt: Date.now(),
        ...engine.snapshotForSave(soundRef.current),
      };
      void storeSave(data).then((ok) => engine.noteSaveResult(ok));
    };

    const guard = claimSession(() => {
      engine.takeover();
      flushSave(); // final save now, not a frame later: this tab is done
      setFlow(engine.getFlowState());
    });

    const onVisibility = () => {
      if (document.hidden) {
        engine.pause('hidden');
        flushSave();
        setFlow(engine.getFlowState());
      }
    };
    const onBlur = () => {
      engine.pause('blur');
      setFlow(engine.getFlowState());
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);

    // ------------------------------------------------------------ main loop
    if (!rendererRef.current) rendererRef.current = new BounceRenderer();
    const renderer = rendererRef.current;
    let raf = 0;
    let last = performance.now();
    let lastFlowAt = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(100, now - last);
      last = now;
      engine.advance(dt);
      const events = engine.drainEvents();
      for (const ev of events) {
        if (ev.type === 'CONTACT' && ev.paid) audio.plink(now);
        else if (ev.type === 'CONTACT' && ev.surface === 'wall') audio.wallTick();
        else if (ev.type === 'UPGRADE_BOUGHT') audio.purchase();
      }
      if (engine.saveDue && !saveInFlight.current) {
        saveInFlight.current = true;
        const data: BounceSaveData = {
          version: 1,
          savedAt: Date.now(),
          ...engine.snapshotForSave(soundRef.current),
        };
        void storeSave(data).then((ok) => {
          saveInFlight.current = false;
          engine.noteSaveResult(ok);
        });
      }
      const canvas = canvasRef.current;
      if (canvas) {
        renderer.resize(canvas);
        const frame = engine.getRenderFrame();
        ballDirRef.current = Math.atan2(frame.ball.vy, frame.ball.vx);
        renderer.draw(canvas, frame, engine.drainFx(), now, {
          reducedMotion: reduceMotionRef.current,
          soundOn: soundRef.current,
        });
      }
      if (events.length > 0 || now - lastFlowAt > 250) {
        lastFlowAt = now;
        setFlow(engine.getFlowState());
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      engine.pause('exit');
      flushSave();
      guard.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.enabled = props.sound;
  }, [props.sound]);

  // ------------------------------------------------------------ input
  const toLogical = (event: React.PointerEvent): { x: number; y: number } => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * FIELD_WIDTH;
    let y = ((event.clientY - rect.top) / rect.height) * FIELD_HEIGHT;
    if (engine.settings.offsetLine) y -= 32; // "line above finger" option
    return { x, y };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    audioRef.current?.unlock();
    const { x, y } = toLogical(event);
    if (firstPointer.current === null) {
      firstPointer.current = event.pointerId;
      canvasRef.current?.setPointerCapture(event.pointerId);
      lastPointerPos.current = { x, y, at: performance.now() };
    }
    engine.pointerDown(x, y, event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (firstPointer.current !== event.pointerId) return;
    const { x, y } = toLogical(event);
    engine.pointerMove(x, y);
    const now = performance.now();
    const prev = lastPointerPos.current;
    if (prev && now - lastChalkAt.current > 60) {
      const dist = Math.hypot(x - prev.x, y - prev.y);
      const speed = dist / Math.max(1, now - prev.at);
      audioRef.current?.chalk(Math.min(1, speed / 1.2));
      lastChalkAt.current = now;
    }
    lastPointerPos.current = { x, y, at: now };
  };

  const onPointerUp = (event: React.PointerEvent) => {
    if (firstPointer.current === event.pointerId) firstPointer.current = null;
    const { x, y } = toLogical(event);
    engine.pointerUp(x, y);
    setFlow(engine.getFlowState());
  };

  const onPointerCancel = () => {
    firstPointer.current = null;
    engine.pointerCancel();
  };

  // ------------------------------------------------------------ derived text
  const statusText = useMemo(() => {
    if (!flow.status) return t('bounceTagline');
    let params = flow.status.params;
    if (CASH_FORMATTED_KEYS.has(flow.status.key) && params.n !== undefined)
      params = { ...params, n: formatCash(Number(params.n) || 0, lang) };
    return fill(t(flow.status.key), params);
  }, [flow.status, t, lang]);

  const paused = flow.runState === 'paused';
  const inactive = flow.runState === 'inactiveWindow';
  const countdown = flow.runState === 'countdown';

  return (
    <div className="bounce-page">
      <div className="bounce-topbar">
        <button type="button" className="bounce-icon-btn" onClick={props.onExit} aria-label="back">
          ←
        </button>
        <div className="bounce-cash" aria-label="cash">
          <span className="bounce-coin" aria-hidden="true" />
          <span className="bounce-cash-value">{formatCash(flow.cash, lang)}</span>
          {flow.earningsPerMin !== null && (
            <span className="bounce-rate">
              {fill(t('bouncePerMin'), { n: formatCash(Math.round(flow.earningsPerMin), lang) })}
            </span>
          )}
        </div>
        <div className="bounce-pips" aria-hidden="true">
          {Array.from({ length: flow.lines.max }, (_, i) => (
            <span key={i} className={`bounce-pip ${i < flow.lines.max - flow.lines.active ? 'free' : 'used'}`} />
          ))}
        </div>
        <button
          type="button"
          className="bounce-icon-btn"
          onClick={() => props.onToggleSound()}
          aria-label={t('bounceSoundOpt')}
        >
          {props.sound ? '♪' : '✕'}
        </button>
        <button
          type="button"
          className="bounce-icon-btn"
          onClick={() => {
            engine.pause('button');
            setFlow(engine.getFlowState());
          }}
          aria-label={t('bouncePause')}
        >
          ❚❚
        </button>
      </div>

      <div className="bounce-progress" aria-hidden="true">
        <div className="bounce-progress-fill" style={{ width: `${Math.round(flow.milestone.progress * 100)}%` }} />
      </div>

      <div className="bounce-status" role="status">
        {ready ? statusText : ''}
      </div>
      <div className="bounce-sr" aria-live="polite">
        {ready ? statusText : ''}
      </div>

      <div className="bounce-field-wrap" dir="ltr">
        <canvas
          ref={canvasRef}
          className="bounce-field"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onContextMenu={(e) => e.preventDefault()}
        />
        {flow.milestoneBanner !== null && (
          <div className="bounce-banner" key={flow.milestoneBanner}>
            {fill(t('bounceMilestone'), { n: formatCash(flow.milestoneBanner, lang) })}
          </div>
        )}
        {countdown && (
          <div className="bounce-countdown" aria-hidden="true">
            <svg viewBox="0 0 100 100" className="bounce-countdown-svg">
              <circle cx="50" cy="50" r="44" className="bounce-countdown-track" />
              <circle cx="50" cy="50" r="44" className="bounce-countdown-arc" />
            </svg>
            <div
              className="bounce-countdown-arrow"
              style={{ transform: `rotate(${ballDirRef.current}rad)` }}
            >
              ➤
            </div>
          </div>
        )}
        {(paused || inactive) && (
          <div
            className="bounce-sheet"
            onPointerDown={() => {
              if (paused) engine.noteDrawingWhilePaused();
            }}
          >
            <div className="bounce-sheet-card" onPointerDown={(e) => e.stopPropagation()}>
              <h2>{inactive ? t('bounceSecondWindow') : t('bouncePaused')}</h2>
              <div className="bounce-summary">
                <div>
                  <h3>{t('bounceSession')}</h3>
                  <p>
                    {t('bounceEarnedLabel')}: {formatCash(flow.session.earned, lang)} ·{' '}
                    {t('bounceBouncesLabel')}: {flow.session.paidBounces} · {t('bounceBallsLabel')}:{' '}
                    {flow.session.balls} · {t('bounceBestBallLabel')}: {flow.session.bestBall}
                  </p>
                </div>
                <div>
                  <h3>{t('bounceLifetime')}</h3>
                  <p>
                    {t('bounceEarnedLabel')}: {formatCash(flow.lifetime.earned, lang)} ·{' '}
                    {t('bounceBestBallLabel')}: {flow.lifetime.bestBall}
                  </p>
                </div>
              </div>
              {paused && (
                <>
                  <div className="bounce-settings">
                    <span>{t('bounceSpeed')}</span>
                    <div className="bounce-speed-group" role="group">
                      {([1, 0.75, 0.5] as GameSpeed[]).map((speed) => (
                        <button
                          key={speed}
                          type="button"
                          className={flow.settings.speed === speed ? 'selected' : ''}
                          onClick={() => {
                            engine.setSpeed(speed);
                            setFlow(engine.getFlowState());
                          }}
                        >
                          {Math.round(speed * 100)}%
                        </button>
                      ))}
                    </div>
                    <label>
                      <input
                        type="checkbox"
                        checked={flow.settings.offsetLine}
                        onChange={(e) => {
                          engine.setOffsetLine(e.target.checked);
                          setFlow(engine.getFlowState());
                        }}
                      />{' '}
                      {t('bounceOffsetLineOpt')}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={flow.settings.twoTap}
                        onChange={(e) => {
                          engine.setTwoTap(e.target.checked);
                          setFlow(engine.getFlowState());
                        }}
                      />{' '}
                      {t('bounceTwoTapOpt')}
                    </label>
                    <label>
                      <input type="checkbox" checked={props.sound} onChange={() => props.onToggleSound()} />{' '}
                      {t('bounceSoundOpt')}
                    </label>
                  </div>
                  <button
                    type="button"
                    className="bounce-resume"
                    onClick={() => {
                      engine.resume();
                      setFlow(engine.getFlowState());
                    }}
                  >
                    {t('bounceResume')}
                  </button>
                </>
              )}
              <button type="button" className="bounce-exit" onClick={props.onExit}>
                ✕
              </button>
            </div>
          </div>
        )}
      </div>

      {flow.coach.upgradesRevealed ? (
        <div className="bounce-upgrades">
          {UPGRADES.map(({ id, nameKey }) => {
            const up = flow.upgrades[id];
            const fillPct =
              up.price === null ? 100 : Math.min(100, Math.round((flow.cash / up.price) * 100));
            return (
              <button
                key={id}
                type="button"
                className={`bounce-upgrade ${up.maxed ? 'maxed' : up.affordable ? 'afford' : 'unafford'} ${
                  flow.coach.pulseUpgrade === id ? 'pulse' : ''
                }`}
                style={{
                  backgroundImage: `linear-gradient(to top, rgba(245,158,11,0.13) ${fillPct}%, transparent ${fillPct}%)`,
                }}
                onClick={() => {
                  audioRef.current?.unlock();
                  engine.buy(id);
                  setFlow(engine.getFlowState());
                }}
              >
                <span className="bounce-upgrade-name">
                  {t(nameKey)}
                  <span className="bounce-upgrade-level">
                    {fill(t('bounceLevelShort'), { n: String(up.level) })}
                  </span>
                </span>
                <span className="bounce-upgrade-values">
                  {upgradeValueText(id, up.current)}
                  {up.next !== null && <> → {upgradeValueText(id, up.next)}</>}
                </span>
                <span className="bounce-upgrade-cost">
                  {up.maxed ? (
                    t('bounceMaxedBadge')
                  ) : (
                    <>
                      <span className="bounce-coin small" aria-hidden="true" /> {up.price}
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="bounce-upgrades bounce-upgrades-locked" aria-hidden="true">
          <span>{t('bounceUpgradesSoon')}</span>
        </div>
      )}
    </div>
  );
}
