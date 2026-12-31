import { BounceGame } from '../../../packages/games/bounce/ui.tsx';
import { useI18n } from './i18n.tsx';
import type { Settings } from './platform.ts';

/**
 * خط وكرة page shell. The game is single-player with no opponent or mode
 * select: App routes the library card straight here (the same pattern as
 * the other standalone games), and BounceGame owns everything else.
 */
export function BouncePage({
  onExit,
  settings,
  onToggleSound,
}: {
  onExit: () => void;
  settings: Settings;
  onToggleSound: () => void;
}) {
  const { t, lang } = useI18n();
  return (
    <BounceGame
      t={t}
      lang={lang}
      sound={settings.sound}
      reduceMotion={settings.reduceMotion}
      onToggleSound={onToggleSound}
      onExit={onExit}
    />
  );
}
