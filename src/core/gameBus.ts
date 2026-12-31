import { EventBus } from './EventBus';
import type { GameEvents } from '../shared/types';

/** Единственная шина Game ↔ UI на всё приложение. */
export const gameBus = new EventBus<GameEvents>();
