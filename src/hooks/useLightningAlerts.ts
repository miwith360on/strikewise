import { useEffect, useRef } from 'react';
import type { AlertConfig, SafetyLevel, SafetyStatus } from '@/services/lightning/types';
import { formatDistance, type DistanceUnit } from '@/services/lightning/units';
import { playTone, showAlertNotification, vibrate, type AlertTone } from '@/services/alerts/alertPlayer';

const RANK: Record<SafetyLevel, number> = { safe: 0, caution: 1, warning: 2, danger: 3 };

export interface AlertMessage {
  title: string;
  body: string;
  tone: AlertTone;
}

export function buildAlertMessage(status: SafetyStatus, unit: DistanceUnit, placeLabel: string): AlertMessage {
  const distance = status.closestStrikeKm < 999 ? formatDistance(status.closestStrikeKm, unit) : null;
  const where = distance ? `Lightning ${distance} from ${placeLabel}.` : `Near ${placeLabel}.`;
  if (status.level === 'danger') {
    return { title: 'Take cover now', body: `${where} ${status.recommendation}`, tone: 'danger' };
  }
  if (status.level === 'warning') {
    return { title: 'Go inside now', body: `${where} ${status.recommendation}`, tone: 'warning' };
  }
  return { title: 'Lightning nearby', body: `${where} ${status.recommendation}`, tone: 'caution' };
}

export function buildAllClearMessage(placeLabel: string): AlertMessage {
  return {
    title: 'All clear',
    body: `No close lightning near ${placeLabel} for 30 minutes. It's OK to head back out.`,
    tone: 'allclear',
  };
}

export function deliverAlert(message: AlertMessage, config: Pick<AlertConfig, 'soundEnabled' | 'vibrationEnabled' | 'notificationsEnabled'>) {
  if (config.soundEnabled) playTone(message.tone);
  if (config.vibrationEnabled) vibrate(message.tone);
  if (config.notificationsEnabled) void showAlertNotification(message.title, message.body, message.tone);
}

interface UseLightningAlertsArgs {
  status: SafetyStatus;
  config: AlertConfig;
  unit: DistanceUnit;
  placeLabel: string;
  /** Only alert once a real place is chosen and live data has arrived. */
  active: boolean;
}

/**
 * Sets off sound, vibration and a notification when the safety level reaches
 * the user's chosen level, repeats while it stays there, and gives one
 * all-clear once the 30-minute wait after the last close strike is over.
 * Works while Strikewise is open, including in a background tab.
 */
export function useLightningAlerts({ status, config, unit, placeLabel, active }: UseLightningAlertsArgs) {
  const prevRankRef = useRef(0);
  const alertedRef = useRef(false);
  const lastAlertAtRef = useRef(0);
  const latest = useRef({ status, config, unit, placeLabel });
  latest.current = { status, config, unit, placeLabel };

  const enabled = active && config.alertsEnabled;
  // Missing data is not lightning: don't alert on it, and never call it all clear.
  const rank = status.dataLimited ? -1 : RANK[status.level];
  const threshold = RANK[config.alertMinLevel];

  // Escalation and all-clear.
  useEffect(() => {
    if (!enabled) {
      prevRankRef.current = Math.max(rank, 0);
      return;
    }
    if (rank < 0) return;

    const prevRank = prevRankRef.current;
    prevRankRef.current = rank;

    if (rank >= threshold && rank > prevRank) {
      const s = latest.current;
      deliverAlert(buildAlertMessage(s.status, s.unit, s.placeLabel), s.config);
      alertedRef.current = true;
      lastAlertAtRef.current = Date.now();
      return;
    }

    if (
      alertedRef.current
      && rank === 0
      && status.allClearMinutesRemaining === 0
    ) {
      alertedRef.current = false;
      const s = latest.current;
      if (s.config.allClearAlertEnabled) {
        deliverAlert(buildAllClearMessage(s.placeLabel), s.config);
      }
    }
  }, [enabled, rank, threshold, status.allClearMinutesRemaining]);

  // Reminders while the danger lasts.
  useEffect(() => {
    if (!enabled || rank < threshold || config.repeatIntervalSec <= 0) return;
    const intervalMs = config.repeatIntervalSec * 1000;
    const timer = window.setInterval(() => {
      if (Date.now() - lastAlertAtRef.current < intervalMs - 500) return;
      const s = latest.current;
      deliverAlert(buildAlertMessage(s.status, s.unit, s.placeLabel), s.config);
      lastAlertAtRef.current = Date.now();
    }, Math.min(intervalMs, 15_000));
    return () => window.clearInterval(timer);
  }, [enabled, rank, threshold, config.repeatIntervalSec]);

  // A new place starts fresh.
  useEffect(() => {
    alertedRef.current = false;
    prevRankRef.current = 0;
  }, [placeLabel]);
}
