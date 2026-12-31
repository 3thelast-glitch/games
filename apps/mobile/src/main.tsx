import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './styles.css';
import '../../../packages/games/digital-game/ui.css';
import './responsive-overrides.css';
import './reversi.css';
import './chess.css';
import './dots-and-boxes.css';
import './dominoes.css';
import './naval-battle.css';
import './lan.css';
import './academy.css';
import './practice.css';
import './ludo.css';
import './apple-worm.css';
import './apple-worm-immersive.css';
import './apple-worm-three.css';
import './basketball-line.css';
import './backroom-bill.css';
import './arithmetica.css';
import './survival-builder.css';
import './tower-destiny.css';
import './gas-station.css';
import './bounce.css';
import './game-library.css';
import './community-games.css';
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <main className="error-screen">
        <h1>NAQLA | نقلة</h1>
        <p>
          Something went wrong. Reload to recover your match.
          <br />
          حدث خطأ. أعد التحميل لاستعادة المباراة.
        </p>
        <button className="button primary" onClick={() => location.reload()}>
          Reload · إعادة التحميل
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
