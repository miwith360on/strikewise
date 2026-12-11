// ─────────────────────────────────────────────────────────────────
// Lightning service singleton
//
// The app always reads real strikes from the Strikewise backend API.
// There is no demo or simulated mode in the frontend.
// ─────────────────────────────────────────────────────────────────

import type { ILightningService } from './types';
import {
  ACTIVE_WINDOW_MINUTES,
  ALL_CLEAR_WINDOW_MS,
  ALL_CLEAR_WINDOW_MINUTES,
} from './insights';
import { DEFAULT_LOCATION, NO_LOCATION_ID, hasRealLocation } from './defaultLocation';
import { HttpLightningService } from './httpLightningService';

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
const apiUrl = configuredApiUrl && configuredApiUrl.length > 0 ? configuredApiUrl : '';

export const lightningService: ILightningService = new HttpLightningService(apiUrl);

export { DEFAULT_LOCATION, NO_LOCATION_ID, hasRealLocation };
export { ACTIVE_WINDOW_MINUTES, ALL_CLEAR_WINDOW_MS, ALL_CLEAR_WINDOW_MINUTES };
