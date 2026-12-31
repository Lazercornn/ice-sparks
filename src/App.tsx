import { CanvasHost } from './ui/CanvasHost';
import { HUD } from './ui/HUD';
import { DebugOverlay } from './ui/DebugOverlay';

export default function App() {
  return (
    <div className="relative h-full w-full overflow-hidden">
      <CanvasHost />
      <HUD />
      {import.meta.env.DEV && <DebugOverlay />}
    </div>
  );
}
