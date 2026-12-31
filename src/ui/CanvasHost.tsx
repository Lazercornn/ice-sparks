import { useEffect, useRef } from 'react';
import { GameEngine } from '../game/GameEngine';
import { gameBus } from '../core/gameBus';

/**
 * Единственная точка, где UI касается движка. Каждый эффект создаёт свой экземпляр
 * и полностью уничтожает его в cleanup — безопасно для двойного mount в StrictMode.
 */
export function CanvasHost() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const engine = new GameEngine(gameBus);
    engine.mount(el);
    return () => engine.destroy();
  }, []);

  return <div ref={containerRef} className="absolute inset-0" />;
}
