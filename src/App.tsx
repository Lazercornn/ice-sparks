import { CanvasHost } from './ui/CanvasHost';
import { HUD } from './ui/HUD';
import { ComboHUD } from './ui/ComboHUD';
import { DebugOverlay } from './ui/DebugOverlay';

export default function App() {
  return (
    <div className="relative h-full w-full overflow-hidden">
      <CanvasHost />
      <HUD />
      <ComboHUD />
      {import.meta.env.DEV && <DebugOverlay />}
    </div>
  );
}
