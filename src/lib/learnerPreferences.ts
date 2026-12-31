export type LearnerPreferences = {
  patientAudio: boolean;
  mentorAudio: boolean;
  textSize: "standard" | "large" | "extra";
};

export const defaultPreferences: LearnerPreferences = {
  patientAudio: true,
  mentorAudio: true,
  textSize: "standard",
};

export const conversationText = {
  standard: "text-sm leading-6",
  large: "text-base leading-7",
  extra: "text-lg leading-8",
};

export function parsePreferences(raw: string | null): LearnerPreferences {
  if (!raw) return defaultPreferences;
  try {
    const value = JSON.parse(raw);
    return {
      patientAudio: typeof value?.patientAudio === "boolean" ? value.patientAudio : true,
      mentorAudio: typeof value?.mentorAudio === "boolean" ? value.mentorAudio : true,
      textSize: value?.textSize === "large" || value?.textSize === "extra" ? value.textSize : "standard",
    };
  } catch {
    return defaultPreferences;
  }
}

export function createPreferenceStore(userId: string | null) {
  const key = userId && `odontiq:${encodeURIComponent(userId)}:preferences`;
  const listeners = new Set<() => void>();

  function load() {
    if (key && typeof window !== "undefined") {
      try {
        return { values: parsePreferences(window.localStorage.getItem(key)), persistent: true };
      } catch {
        // Restricted browser storage should not prevent a consultation.
      }
    }
    return { values: defaultPreferences, persistent: false };
  }

  let current = load();
  function notify() {
    listeners.forEach(listener => listener());
  }
  function onStorage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    current = load();
    notify();
  }

  return {
    read: () => current,
    subscribe(listener: () => void) {
      if (!listeners.size && key) window.addEventListener("storage", onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size && key) window.removeEventListener("storage", onStorage);
      };
    },
    save(changes: Partial<LearnerPreferences>) {
      const values = { ...current.values, ...changes };
      let persistent = false;
      if (key) {
        try {
          window.localStorage.setItem(key, JSON.stringify(values));
          persistent = true;
        } catch {
          // Keep the preference for this tab and tell the learner.
        }
      }
      current = { values, persistent };
      notify();
    },
  };
}
