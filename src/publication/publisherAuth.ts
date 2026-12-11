// Ephemeral in-memory publisher passcode cache for the current browser tab only.
// Never persisted to localStorage, sessionStorage, IndexedDB, cookies, or Vite env vars.
let sessionPasscodeMemory = '';

export function getInMemoryPublisherPasscode(): string {
  return sessionPasscodeMemory;
}

export function setInMemoryPublisherPasscode(passcode: string): void {
  sessionPasscodeMemory = passcode;
}

export function clearInMemoryPublisherPasscode(): void {
  sessionPasscodeMemory = '';
}
