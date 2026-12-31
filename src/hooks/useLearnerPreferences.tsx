"use client";

import {
  createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode,
} from "react";
import { createPreferenceStore, defaultPreferences } from "@/lib/learnerPreferences";

const Store = createContext(createPreferenceStore(null));
const initialSnapshot = { values: defaultPreferences, persistent: true };

export function LearnerPreferencesProvider({ userId, children }: { userId: string | null; children: ReactNode }) {
  const [store] = useState(() => createPreferenceStore(userId));
  // Keep listening even while the learner is on a page without controls.
  useEffect(() => store.subscribe(() => {}), [store]);
  return <Store.Provider value={store}>{children}</Store.Provider>;
}

export function useLearnerPreferences() {
  const store = useContext(Store);
  const state = useSyncExternalStore(store.subscribe, store.read, () => initialSnapshot);
  return { ...state, save: store.save };
}

// Replies can arrive after a toggle. Check the live preference at playback
// time and cancel pending synthesis as well as speech already in progress.
export function usePlaybackPermission(channel: "patientAudio" | "mentorAudio", stop: () => void) {
  const store = useContext(Store);
  const allowed = useCallback(() => store.read().values[channel], [channel, store]);
  useEffect(() => {
    let enabled = allowed();
    return store.subscribe(() => {
      if (enabled && !allowed()) stop();
      enabled = allowed();
    });
  }, [allowed, stop, store]);
  return allowed;
}
