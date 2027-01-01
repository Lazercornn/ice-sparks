import { CanvasHost } from './ui/CanvasHost';
import { HUD } from './ui/HUD';
import { ComboHUD } from './ui/ComboHUD';
import { TouchControls } from './ui/TouchControls';
import { ShopDrawer } from './ui/ShopDrawer';
import { PrestigeModal } from './ui/PrestigeModal';
import { PauseMenu } from './ui/PauseMenu';
import { StartScreen } from './ui/StartScreen';
import { DebugOverlay } from './ui/DebugOverlay';

export default function App() {
  return (
    <div className="relative h-full w-full overflow-hidden touch-none select-none">
      <CanvasHost />
      <HUD />
      <ComboHUD />
      <TouchControls />
      <ShopDrawer />
      <PrestigeModal />
      <PauseMenu />
      <StartScreen />
      {import.meta.env.DEV && <DebugOverlay />}
    </div>
  );
}
