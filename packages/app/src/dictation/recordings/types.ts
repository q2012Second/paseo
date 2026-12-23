export interface DictationRecordingScope {
  serverId: string;
  /** The composer's agent id: an agent, a draft tab or a new workspace draft. */
  scopeId: string;
}

export interface DictationRecordingMeta extends DictationRecordingScope {
  id: string;
  format: string;
  createdAt: number;
  updatedAt: number;
  segmentCount: number;
  durationMs: number;
}

export interface DictationSegment {
  seq: number;
  /** Base64, the form in which the stream sends it. */
  audio: string;
}

export interface DictationRecordingStore {
  list(): Promise<DictationRecordingMeta[]>;
  /** Writes the meta and the segments in one transaction. */
  append(meta: DictationRecordingMeta, segments: readonly DictationSegment[]): Promise<void>;
  /** In seq order. */
  readSegments(id: string): Promise<DictationSegment[]>;
  remove(id: string): Promise<void>;
}

export interface DictationRecordingHold {
  /**
   * Settles when other windows can see the lock. Never rejects: audio without a lock is better
   * than no audio.
   */
  granted: Promise<void>;
  /** Settles when the recording is free again. Never rejects. */
  release(): Promise<void>;
}

export type LockedRun<Value> = { ran: true; value: Value } | { ran: false };

/** Locks on recordings, shared by all windows of one origin. */
export interface DictationRecordingLocks {
  hold(id: string): DictationRecordingHold;
  runIfFree<Value>(id: string, task: () => Promise<Value>): Promise<LockedRun<Value>>;
  listHeld(): Promise<ReadonlySet<string>>;
}
