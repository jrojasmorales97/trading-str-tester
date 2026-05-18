export interface RegimeSnapshot {
  timestamp: Date;
  regime: number;
  confidence: number;
  probabilities?: Record<string, number>;
  timeframe?: string;
}

export interface RegimeLookupResult {
  regime?: RegimeSnapshot;
  missing: boolean;
}

export interface RegimeDatasetStats {
  rows: number;
  firstTimestamp: Date;
  lastTimestamp: Date;
  timeframe?: string;
}
