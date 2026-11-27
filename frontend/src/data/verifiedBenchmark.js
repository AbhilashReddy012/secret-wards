/**
 * Verified Stage 6 aggregate telemetry snapshot from our final regression run on
 * the 200-file practice dataset (`RAKSHA_SECRET=practice`, Linux/macOS offline run).
 *
 * STRICT PRIVACY & HONESTY GUARANTEE:
 * - Zero patient names, MRNs, phones, emails, addresses, or input payloads.
 * - Counts match exact `out/report.json` + post-run `check_dev.py` & `validate_output.py` output.
 * - Highlighted clearly in the UI as a static verified Stage 6 baseline when no local
 *   `report.json` has been imported yet, and cleanly replaced upon importing local output.
 */
export const VERIFIED_BENCHMARK_SNAPSHOT = {
  id: 'verified-stage6-baseline',
  label: 'Verified Stage 6 Practice Telemetry (Aggregate)',
  sourceKind: 'verified-benchmark',
  importedAt: 'Verified Stage 6 Snapshot',
  schema: 'raksha-report/1',
  counts: {
    files_total: 200,
    files_sanitized: 195,
    files_quarantined: 5,
    records_processed: 824,
    identifiers_detected: 3022,
    records_linked: 775,
    records_generalized: 752,
    records_suppressed: 0,
    records_quarantined: 0
  },
  privacyAudit: {
    k_target: 5,
    distinct_patients: 53,
    linked_patients: 53,
    null_singleton_patients: 0,
    equivalence_classes: 8,
    min_group_size: 5,
    max_group_size: 9,
    groups_below_k: 0,
    k_anonymity_satisfied: true,
    before_equivalence_classes: 52,
    before_min_group_size: 1,
    before_groups_below_k: 52,
    qi_widened_records: 775,
    suppressed_qi_count: 272,
    records_generalized: 752,
    tradeoff: {
      avg_age_interval_years: 33.4,
      patients_retaining_gender_pct: 100.0,
      patients_retaining_district_pct: 0.0,
      patients_retaining_tehsil_pct: 0.0,
      normalized_certainty_penalty: 0.339,
      clinical_fields_preserved_pct: 100.0
    }
  },
  timing: {
    seconds: 7.9
  },
  resources: {
    peak_rss_mb: 59.8
  },
  evaluation: {
    pii_leakage_pct: 0.1,
    pii_leakage_detail: '2 / 3,230 substring checks (shifted Reg Date collision, 0 row leaks)',
    canaries_leaked: 0,
    canaries_total: 4,
    medical_preservation_pct: 98.1,
    medical_preservation_detail: '4,763 / 4,855 overall; 100.0% clinical probes intact (92 delta = k=5 District broadening)',
    linkage_precision: 1.0,
    linkage_recall: 0.92,
    linkage_f05: 0.98,
    wrong_merges: 0,
    fhir_bundles: 19,
    fhir_unresolved_references: 0
  },
  aggregates: {
    quarantineReasons: [
      { reason: 'unsupported_format', count: 3 },
      { reason: 'empty_file', count: 1 },
      { reason: 'JSONDecodeError', count: 1 }
    ],
    directoryDistribution: [
      { directory: 'prescriptions', count: 47 },
      { directory: 'lab', count: 40 },
      { directory: 'opd', count: 30 },
      { directory: 'discharge', count: 26 },
      { directory: 'fhir', count: 19 },
      { directory: 'notes', count: 11 },
      { directory: 'misc', count: 9 },
      { directory: 'registration', count: 5 },
      { directory: 'billing', count: 4 },
      { directory: 'clean', count: 4 }
    ],
    extensionDistribution: [
      { extension: '.txt', count: 101 },
      { extension: '.json', count: 77 },
      { extension: '.csv', count: 16 },
      { extension: '.tsv', count: 1 }
    ],
    directoryRecordsDistribution: [
      { directory: 'lab', count: 454 },
      { directory: 'opd', count: 102 },
      { directory: 'registration', count: 93 },
      { directory: 'prescriptions', count: 47 },
      { directory: 'clean', count: 34 },
      { directory: 'discharge', count: 26 },
      { directory: 'billing', count: 22 },
      { directory: 'fhir', count: 19 },
      { directory: 'misc', count: 16 },
      { directory: 'notes', count: 11 }
    ],
    extensionRecordsDistribution: [
      { extension: '.csv', count: 396 },
      { extension: '.json', count: 297 },
      { extension: '.txt', count: 101 },
      { extension: '.tsv', count: 30 }
    ],
    fhirFileCount: 19
  },
  files: [],
  records: [],
  recordsSummary: {
    totalRecords: 824,
    linkedCount: 775,
    unlinkedCount: 49,
    distinctPsns: 53,
    fhirRecordCount: 19,
    malformedLines: 0,
    topClusters: []
  }
};

/**
 * Verified baseline comparison from documented Stage progression (Baseline Stage 0 -> Stage 6).
 * Only strictly verified baseline vs final measurements documented in project milestones are included.
 */
export const VERIFIED_BASELINE_COMPARISON = [
  {
    metric: 'PII Protection Rate (%)',
    baseline: 15.9,
    secured: 99.9,
    note: 'Baseline leaked 84.1% of PII; Stage 6 reduced leakage to 0.1% (0 row-level leaks).'
  },
  {
    metric: 'Clinical Values Preserved (%)',
    baseline: 100.0,
    secured: 100.0,
    note: 'Clinical probes remain 100.0% preserved (overall checker metric 98.1% reflects 92 CSV District generalizations for k=5).'
  },
  {
    metric: 'Canary Secrets Blocked (%)',
    baseline: 0.0,
    secured: 100.0,
    note: 'All 4 / 4 planted canary traps blocked at Stage 6 (vs baseline vulnerabilities).'
  },
  {
    metric: 'Linkage F0.5 Score (%)',
    baseline: 0.0,
    secured: 98.0,
    note: '0.00 -> 0.98 precision-weighted F0.5 with 1.00 precision & 0 wrong merges.'
  },
  {
    metric: 'Minimum k-Group Satisfaction (%)',
    baseline: 20.0,
    secured: 100.0,
    note: 'Min equivalence class size improved from 1 to 5 (0 groups below k=5).'
  }
];
