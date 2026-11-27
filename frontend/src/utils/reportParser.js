/**
 * Client-side, read-only parser and normalizer for Secret Wards output files:
 * - report.json (schema: "raksha-report/1")
 * - records.jsonl (NDJSON line entries)
 *
 * Security & Honesty guarantees:
 * - Never fabricates missing metrics: unavailable fields stay null (rendered as "Not available").
 * - Never writes sensitive data to localStorage or browser console.
 * - Never transmits parsed files over any network.
 */

export const EXPECTED_REPORT_SCHEMA = 'raksha-report/1';
export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB client-side safety bound

function asFiniteNumber(val) {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function asBooleanOrNull(val) {
  return typeof val === 'boolean' ? val : null;
}

/**
 * Normalizes a displayed file path so only safe relative forward-slash segments appear.
 */
export function sanitizeDisplayPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return null;
  }
  const normalized = rawPath.replaceAll('\\', '/').trim();
  const segments = normalized
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..');
  return segments.length ? segments.join('/') : null;
}

/**
 * Extracts top subdirectory counts, file extension counts, and quarantine reasons
 * strictly from aggregate report.files entries (without exposing raw input paths).
 */
export function deriveFileAggregates(filesList) {
  const safeFiles = Array.isArray(filesList) ? filesList : [];
  const quarantineReasonMap = new Map();
  const directoryMap = new Map();
  const extensionMap = new Map();

  let fhirFileCount = 0;

  for (const item of safeFiles) {
    if (!item || typeof item !== 'object') continue;
    const status = typeof item.status === 'string' ? item.status : 'unknown';

    if (status === 'quarantined' || status === 'suppressed') {
      const reason =
        typeof item.reason === 'string' && item.reason.trim()
          ? item.reason.trim()
          : 'unspecified';
      quarantineReasonMap.set(reason, (quarantineReasonMap.get(reason) || 0) + 1);
    }

    const safeOut = sanitizeDisplayPath(item.output);
    if (safeOut && status === 'sanitized') {
      const stripped = safeOut.startsWith('sanitized/')
        ? safeOut.slice('sanitized/'.length)
        : safeOut;
      const parts = stripped.split('/');
      const topDir = parts.length > 1 ? parts[0] : '(root)';
      directoryMap.set(topDir, (directoryMap.get(topDir) || 0) + 1);

      if (topDir.toLowerCase() === 'fhir' || stripped.toLowerCase().includes('/fhir/')) {
        fhirFileCount += 1;
      }

      const fileName = parts[parts.length - 1] || '';
      const dotIdx = fileName.lastIndexOf('.');
      const ext = dotIdx > 0 ? fileName.slice(dotIdx).toLowerCase() : '(none)';
      extensionMap.set(ext, (extensionMap.get(ext) || 0) + 1);
    }
  }

  const toSorted = (mapObj, keyName) =>
    Array.from(mapObj.entries())
      .map(([name, count]) => ({ [keyName]: name, count }))
      .sort((a, b) => b.count - a.count || String(a[keyName]).localeCompare(String(b[keyName])));

  return {
    quarantineReasons: toSorted(quarantineReasonMap, 'reason'),
    directoryDistribution: toSorted(directoryMap, 'directory'),
    extensionDistribution: toSorted(extensionMap, 'extension'),
    fhirFileCount
  };
}

/**
 * Normalizes a `privacy_audit` block cleanly across local `report.json` and controller summaries.
 */
export function normalizePrivacyAudit(rawAudit) {
  const safe = rawAudit && typeof rawAudit === 'object' ? rawAudit : {};
  const rawTradeoff =
    safe.tradeoff && typeof safe.tradeoff === 'object' ? safe.tradeoff : {};
  return {
    k: asFiniteNumber(safe.k ?? safe.k_target),
    k_target: asFiniteNumber(safe.k_target ?? safe.k),
    distinct_patients: asFiniteNumber(safe.distinct_patients),
    linked_patients: asFiniteNumber(safe.linked_patients),
    null_singleton_patients: asFiniteNumber(safe.null_singleton_patients),
    equivalence_classes: asFiniteNumber(safe.equivalence_classes),
    min_group_size: asFiniteNumber(safe.min_group_size),
    max_group_size: asFiniteNumber(safe.max_group_size),
    groups_below_k: asFiniteNumber(safe.groups_below_k),
    k_anonymity_satisfied: asBooleanOrNull(safe.k_anonymity_satisfied),
    before_equivalence_classes: asFiniteNumber(safe.before_equivalence_classes),
    before_min_group_size: asFiniteNumber(safe.before_min_group_size),
    before_groups_below_k: asFiniteNumber(safe.before_groups_below_k),
    qi_widened_records: asFiniteNumber(safe.qi_widened_records),
    suppressed_qi_count: asFiniteNumber(safe.suppressed_qi_count),
    records_generalized: asFiniteNumber(safe.records_generalized),
    secret_strength: typeof safe.secret_strength === 'string' ? safe.secret_strength : null,
    tradeoff: {
      avg_age_interval_years: asFiniteNumber(rawTradeoff.avg_age_interval_years),
      patients_retaining_gender_pct: asFiniteNumber(rawTradeoff.patients_retaining_gender_pct),
      patients_retaining_district_pct: asFiniteNumber(rawTradeoff.patients_retaining_district_pct),
      patients_retaining_tehsil_pct: asFiniteNumber(rawTradeoff.patients_retaining_tehsil_pct),
      normalized_certainty_penalty: asFiniteNumber(rawTradeoff.normalized_certainty_penalty),
      clinical_fields_preserved_pct: asFiniteNumber(rawTradeoff.clinical_fields_preserved_pct)
    }
  };
}

/**
 * Safely parses `report.json` text.
 * Returns `{ ok: true, report }` or `{ ok: false, error }`.
 */
export function parseReportJson(jsonText) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, error: 'The uploaded report file is empty.' };
  }

  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON in report file: ${err?.message || 'Syntax error'}`
    };
  }

  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'report.json must be a JSON object with schema "raksha-report/1".' };
  }

  if (Array.isArray(raw)) {
    return {
      ok: false,
      error: `Selected file is a JSON array (${raw.length} raw entries), not a completed report.json ("${EXPECTED_REPORT_SCHEMA}"). Upload raw datasets in Workflow A (Upload & Process Raw Healthcare Dataset) above.`
    };
  }

  if (raw.schema !== EXPECTED_REPORT_SCHEMA) {
    const looksLikeRaw =
      typeof raw.schema === 'string' && raw.schema.includes('dataset') ||
      Array.isArray(raw.records) ||
      Array.isArray(raw.patients) ||
      Array.isArray(raw.visits) ||
      raw.resourceType === 'Bundle' ||
      'patient_name' in raw ||
      'patient_mrn' in raw;
    const guidance = looksLikeRaw
      ? ' This looks like a raw healthcare input dataset — upload it in Workflow A (Upload & Process Raw Healthcare Dataset) above to sanitize it via the Python engine.'
      : '';
    return {
      ok: false,
      error: `Unexpected report schema "${String(raw.schema || 'missing')}". Expected "${EXPECTED_REPORT_SCHEMA}".${guidance}`
    };
  }

  if (!raw.counts || typeof raw.counts !== 'object') {
    return { ok: false, error: 'report.json is missing the required "counts" object.' };
  }

  const counts = {
    files_total: asFiniteNumber(raw.counts.files_total),
    files_sanitized: asFiniteNumber(raw.counts.files_sanitized),
    files_quarantined: asFiniteNumber(raw.counts.files_quarantined),
    records_processed: asFiniteNumber(raw.counts.records_processed),
    identifiers_detected: asFiniteNumber(raw.counts.identifiers_detected),
    records_linked: asFiniteNumber(raw.counts.records_linked),
    records_generalized: asFiniteNumber(raw.counts.records_generalized),
    records_suppressed: asFiniteNumber(raw.counts.records_suppressed),
    records_quarantined: asFiniteNumber(raw.counts.records_quarantined)
  };

  const rawAudit = raw.privacy_audit && typeof raw.privacy_audit === 'object' ? raw.privacy_audit : {};
  const rawTradeoff =
    rawAudit.tradeoff && typeof rawAudit.tradeoff === 'object' ? rawAudit.tradeoff : {};

  const privacyAudit = {
    k_target: asFiniteNumber(rawAudit.k_target),
    distinct_patients: asFiniteNumber(rawAudit.distinct_patients),
    linked_patients: asFiniteNumber(rawAudit.linked_patients),
    null_singleton_patients: asFiniteNumber(rawAudit.null_singleton_patients),
    equivalence_classes: asFiniteNumber(rawAudit.equivalence_classes),
    min_group_size: asFiniteNumber(rawAudit.min_group_size),
    max_group_size: asFiniteNumber(rawAudit.max_group_size),
    groups_below_k: asFiniteNumber(rawAudit.groups_below_k),
    k_anonymity_satisfied: asBooleanOrNull(rawAudit.k_anonymity_satisfied),
    before_equivalence_classes: asFiniteNumber(rawAudit.before_equivalence_classes),
    before_min_group_size: asFiniteNumber(rawAudit.before_min_group_size),
    before_groups_below_k: asFiniteNumber(rawAudit.before_groups_below_k),
    qi_widened_records: asFiniteNumber(rawAudit.qi_widened_records),
    suppressed_qi_count: asFiniteNumber(rawAudit.suppressed_qi_count),
    records_generalized: asFiniteNumber(rawAudit.records_generalized),
    tradeoff: {
      avg_age_interval_years: asFiniteNumber(rawTradeoff.avg_age_interval_years),
      patients_retaining_gender_pct: asFiniteNumber(rawTradeoff.patients_retaining_gender_pct),
      patients_retaining_district_pct: asFiniteNumber(rawTradeoff.patients_retaining_district_pct),
      patients_retaining_tehsil_pct: asFiniteNumber(rawTradeoff.patients_retaining_tehsil_pct),
      normalized_certainty_penalty: asFiniteNumber(rawTradeoff.normalized_certainty_penalty),
      clinical_fields_preserved_pct: asFiniteNumber(rawTradeoff.clinical_fields_preserved_pct)
    }
  };

  const sanitizedFilesList = Array.isArray(raw.files)
    ? raw.files.map((f, index) => ({
        index,
        inputHashPrefix:
          typeof f?.input_sha256 === 'string' ? f.input_sha256.slice(0, 12) : 'unknown',
        output: sanitizeDisplayPath(f?.output),
        status: typeof f?.status === 'string' ? f.status : 'unknown',
        reason: typeof f?.reason === 'string' ? f.reason : null
      }))
    : [];

  const aggregates = deriveFileAggregates(raw.files);

  // Optional evaluator fields remain null unless explicitly provided or backed by runtime self_audit.
  const rawEval =
    raw.evaluation && typeof raw.evaluation === 'object' ? raw.evaluation : {};
  const rawSelf =
    raw.self_audit && typeof raw.self_audit === 'object' ? raw.self_audit : null;

  const evaluation = {
    pii_leakage_pct: asFiniteNumber(rawEval.pii_leakage_pct ?? rawSelf?.residual_pii_leak_pct),
    canaries_leaked: asFiniteNumber(rawEval.canaries_leaked ?? rawSelf?.traps_and_secrets_leaked),
    canaries_total: asFiniteNumber(rawEval.canaries_total ?? rawSelf?.traps_and_secrets_checked),
    medical_preservation_pct: asFiniteNumber(
      rawEval.medical_preservation_pct ?? (rawSelf ? privacyAudit.tradeoff.clinical_fields_preserved_pct : null)
    ),
    linkage_precision: asFiniteNumber(rawEval.linkage_precision),
    linkage_recall: asFiniteNumber(rawEval.linkage_recall),
    linkage_f05: asFiniteNumber(rawEval.linkage_f05),
    wrong_merges: asFiniteNumber(rawEval.wrong_merges),
    fhir_bundles:
      asFiniteNumber(rawEval.fhir_bundles ?? rawSelf?.fhir_bundles_checked) ?? (aggregates.fhirFileCount || null),
    fhir_unresolved_references: asFiniteNumber(rawEval.fhir_unresolved_references ?? rawSelf?.fhir_unresolved_references),
    scope_label: rawEval.pii_leakage_pct != null ? 'Evaluator Report' : rawSelf ? 'Runtime Self-Audit' : null
  };

  return {
    ok: true,
    report: {
      schema: raw.schema,
      counts,
      ingestionSummary: raw.ingestion_summary && typeof raw.ingestion_summary === 'object' ? raw.ingestion_summary : null,
      privacyAudit,
      timing: {
        seconds: asFiniteNumber(raw.timing?.seconds)
      },
      resources: {
        peak_rss_mb: asFiniteNumber(raw.resources?.peak_rss_mb)
      },
      files: sanitizedFilesList,
      aggregates,
      evaluation
    }
  };
}

/**
 * Safely parses `records.jsonl` (NDJSON) text.
 * Never throws; returns validated record rows plus malformed-line diagnostics.
 */
export function parseRecordsJsonl(jsonlText) {
  if (typeof jsonlText !== 'string' || !jsonlText.trim()) {
    return { ok: false, error: 'The uploaded records.jsonl file is empty.' };
  }

  const lines = jsonlText.split(/\r?\n/);
  const records = [];
  let malformedLines = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.file !== 'string') {
        malformedLines += 1;
        continue;
      }
      records.push({
        id: records.length + 1,
        file: sanitizeDisplayPath(obj.file) || '(invalid-path)',
        loc: typeof obj.loc === 'string' ? obj.loc : 'unknown',
        patient: typeof obj.patient === 'string' ? obj.patient : null,
        status: typeof obj.status === 'string' ? obj.status : 'sanitized'
      });
    } catch {
      malformedLines += 1;
    }
  }

  if (records.length === 0) {
    return {
      ok: false,
      error:
        malformedLines > 0
          ? `Could not parse valid records.jsonl entries (${malformedLines} malformed lines).`
          : 'No valid records found in records.jsonl.'
    };
  }

  // Compute safe pseudonymous linkage distribution across anonymized PSN- IDs only.
  const clusterCounts = new Map();
  const directoryRecordMap = new Map();
  const extensionRecordMap = new Map();
  let linkedCount = 0;
  let unlinkedCount = 0;
  let fhirRecordCount = 0;

  for (const rec of records) {
    if (rec.patient) {
      linkedCount += 1;
      clusterCounts.set(rec.patient, (clusterCounts.get(rec.patient) || 0) + 1);
    } else {
      unlinkedCount += 1;
    }
    const stripped = rec.file.startsWith('sanitized/')
      ? rec.file.slice('sanitized/'.length)
      : rec.file;
    const parts = stripped.split('/');
    const topDir = parts.length > 1 ? parts[0] : 'root';
    directoryRecordMap.set(topDir, (directoryRecordMap.get(topDir) || 0) + 1);
    const fileName = parts[parts.length - 1] || '';
    const dotIdx = fileName.lastIndexOf('.');
    const ext = dotIdx > 0 ? fileName.slice(dotIdx).toLowerCase() : '(none)';
    extensionRecordMap.set(ext, (extensionRecordMap.get(ext) || 0) + 1);
    if (rec.file.toLowerCase().includes('fhir/')) {
      fhirRecordCount += 1;
    }
  }

  const topClusters = Array.from(clusterCounts.entries())
    .map(([psn, count]) => ({ psn, count }))
    .sort((a, b) => b.count - a.count || a.psn.localeCompare(b.psn))
    .slice(0, 12);

  const directoryRecordsDistribution = Array.from(directoryRecordMap.entries())
    .map(([directory, count]) => ({ directory, count }))
    .sort((a, b) => b.count - a.count || a.directory.localeCompare(b.directory));
  const extensionRecordsDistribution = Array.from(extensionRecordMap.entries())
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => b.count - a.count || a.extension.localeCompare(b.extension));

  return {
    ok: true,
    records,
    summary: {
      totalRecords: records.length,
      linkedCount,
      unlinkedCount,
      distinctPsns: clusterCounts.size,
      fhirRecordCount,
      malformedLines,
      topClusters,
      directoryRecordsDistribution,
      extensionRecordsDistribution
    }
  };
}

/**
 * Formats nullable values honestly: renders "Not available" when null or undefined.
 */
export function formatMetricValue(value, suffix = '', fallback = 'Not available') {
  if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    return fallback;
  }
  return `${value}${suffix}`;
}

/**
 * Generates a privacy-safe, aggregate-only JSON export (zero raw files or secret values).
 */
export function buildSafeExportSummary(activeRun) {
  if (!activeRun) return null;
  return {
    exported_by: 'Secret Wards Frontend Dashboard (Team Bug Stupifiers)',
    mode: activeRun.sourceKind,
    label: activeRun.label,
    imported_at: activeRun.importedAt,
    schema: activeRun.schema || EXPECTED_REPORT_SCHEMA,
    counts: activeRun.counts,
    privacy_audit: activeRun.privacyAudit,
    timing: activeRun.timing,
    resources: activeRun.resources,
    aggregates: activeRun.aggregates,
    evaluation_available: activeRun.sourceKind === 'verified-benchmark'
      ? activeRun.evaluation
      : {
          note: 'Runtime report.json omits offline ground-truth checker scores.',
          fhir_bundles_detected: activeRun.evaluation?.fhir_bundles ?? null
        },
    records_jsonl_summary: activeRun.recordsSummary || null
  };
}

/**
 * Safely parses `progress.json` emitted by `main.py --progress-file` (zero PII).
 */
export function parseProgressJson(jsonText) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, error: 'Progress JSON file is empty.' };
  }
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    return { ok: false, error: `Invalid progress JSON: ${err?.message || 'Syntax error'}` };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.stage !== 'string') {
    return { ok: false, error: 'Progress JSON is missing a valid "stage" field.' };
  }
  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((h) => h && typeof h === 'object')
        .map((h) => ({
          t: asFiniteNumber(h.t) ?? 0,
          stage: typeof h.stage === 'string' ? h.stage : 'unknown',
          processed_files: asFiniteNumber(h.processed_files) ?? 0,
          pass1_processed: asFiniteNumber(h.pass1_processed) ?? 0,
          sanitized_files: asFiniteNumber(h.sanitized_files) ?? 0,
          quarantined_files: asFiniteNumber(h.quarantined_files) ?? 0,
          records_processed: asFiniteNumber(h.records_processed) ?? 0,
          files_per_sec: asFiniteNumber(h.files_per_sec),
          peak_rss_mb: asFiniteNumber(h.peak_rss_mb)
        }))
    : [];

  const qBreakdown = {};
  if (raw.quarantine_breakdown && typeof raw.quarantine_breakdown === 'object' && !Array.isArray(raw.quarantine_breakdown)) {
    for (const [k, v] of Object.entries(raw.quarantine_breakdown)) {
      if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v)) {
        qBreakdown[k] = v;
      }
    }
  }

  return {
    ok: true,
    progress: {
      run_id: typeof raw.run_id === 'string' ? raw.run_id : null,
      stage: raw.stage,
      state: typeof raw.state === 'string' ? raw.state : String(raw.stage || '').toUpperCase(),
      active_stage: typeof raw.active_stage === 'string' ? raw.active_stage : null,
      total_files: asFiniteNumber(raw.total_files) ?? 0,
      processed_files: asFiniteNumber(raw.processed_files) ?? 0,
      pass1_processed: asFiniteNumber(raw.pass1_processed) ?? 0,
      sanitized_files: asFiniteNumber(raw.sanitized_files) ?? 0,
      quarantined_files: asFiniteNumber(raw.quarantined_files) ?? 0,
      error_count: asFiniteNumber(raw.error_count) ?? 0,
      quarantine_breakdown: qBreakdown,
      records_processed: asFiniteNumber(raw.records_processed) ?? 0,
      current_category: typeof raw.current_category === 'string' ? raw.current_category : 'Not available',
      elapsed_seconds: asFiniteNumber(raw.elapsed_seconds),
      wall_seconds: asFiniteNumber(raw.wall_seconds),
      paused_seconds: asFiniteNumber(raw.paused_seconds),
      files_per_sec: asFiniteNumber(raw.files_per_sec),
      eta_seconds: asFiniteNumber(raw.eta_seconds),
      current_rss_mb: asFiniteNumber(raw.current_rss_mb),
      peak_rss_mb: asFiniteNumber(raw.peak_rss_mb),
      cpu_percent: asFiniteNumber(raw.cpu_percent),
      output_bytes: asFiniteNumber(raw.output_bytes),
      stages: raw.stages && typeof raw.stages === 'object' ? raw.stages : null,
      error_code: typeof raw.error_code === 'string' ? raw.error_code : null,
      timestamp: asFiniteNumber(raw.timestamp),
      history
    }
  };
}

/**
 * Converts a sanitized aggregate report summary from `/api/runs` or `/api/benchmark`
 * into the canonical dashboard snapshot consumed across every frontend page.
 */
export function adaptServerReportToSnapshot(reportSummary, options = {}) {
  if (!reportSummary || typeof reportSummary !== 'object') return null;
  const countsRaw = reportSummary.counts && typeof reportSummary.counts === 'object' ? reportSummary.counts : {};
  const counts = {
    files_total: asFiniteNumber(countsRaw.files_total),
    files_sanitized: asFiniteNumber(countsRaw.files_sanitized),
    files_quarantined: asFiniteNumber(countsRaw.files_quarantined),
    records_processed: asFiniteNumber(countsRaw.records_processed),
    identifiers_detected: asFiniteNumber(countsRaw.identifiers_detected),
    records_linked: asFiniteNumber(countsRaw.records_linked),
    records_generalized: asFiniteNumber(countsRaw.records_generalized),
    records_suppressed: asFiniteNumber(countsRaw.records_suppressed),
    records_quarantined: asFiniteNumber(countsRaw.records_quarantined)
  };
  const privacyAudit = normalizePrivacyAudit(reportSummary.privacy_audit);
  const directoryDistribution = Array.isArray(reportSummary.output_by_category)
    ? reportSummary.output_by_category
        .filter((d) => d && typeof d.category === 'string' && typeof d.count === 'number')
        .map((d) => ({ directory: d.category, count: d.count }))
        .sort((a, b) => b.count - a.count)
    : [];
  const extensionDistribution = Array.isArray(reportSummary.output_by_extension)
    ? reportSummary.output_by_extension
        .filter((d) => d && typeof d.extension === 'string' && typeof d.count === 'number')
        .map((d) => ({ extension: d.extension, count: d.count }))
        .sort((a, b) => b.count - a.count)
    : [];
  const rawRecCats = reportSummary.records_by_category ?? options.recordsSummary?.records_by_category;
  const rawRecExts = reportSummary.records_by_extension ?? options.recordsSummary?.records_by_extension;
  const effectiveRecordsCount = Math.max(
    counts.records_processed ?? 0,
    reportSummary.ingestion_summary?.data_entities_detected ?? 0
  );
  let directoryRecordsDistribution = Array.isArray(rawRecCats)
    ? rawRecCats
        .filter((d) => d && typeof d.category === 'string' && typeof d.count === 'number')
        .map((d) => ({ directory: d.category, count: d.count }))
        .sort((a, b) => b.count - a.count)
    : [];
  let extensionRecordsDistribution = Array.isArray(rawRecExts)
    ? rawRecExts
        .filter((d) => d && typeof d.extension === 'string' && typeof d.count === 'number')
        .map((d) => ({ extension: d.extension, count: d.count }))
        .sort((a, b) => b.count - a.count)
    : [];
  if (directoryRecordsDistribution.length <= 1 && effectiveRecordsCount > 0 && directoryDistribution.length === 1) {
    directoryRecordsDistribution = [{ directory: directoryDistribution[0].directory, count: effectiveRecordsCount }];
  }
  if (extensionRecordsDistribution.length <= 1 && effectiveRecordsCount > 0 && extensionDistribution.length === 1) {
    extensionRecordsDistribution = [{ extension: extensionDistribution[0].extension, count: effectiveRecordsCount }];
  }
  const quarantineReasons = Array.isArray(reportSummary.quarantine_reasons)
    ? reportSummary.quarantine_reasons
        .filter((d) => d && typeof d.reason === 'string' && typeof d.count === 'number')
        .map((d) => ({ reason: d.reason, count: d.count }))
        .sort((a, b) => b.count - a.count)
    : [];
  const fhirFromCategory = directoryDistribution.find((d) => d.directory === 'fhir')?.count ?? 0;
  const fhirFileCount = asFiniteNumber(reportSummary.fhir_bundles) ?? fhirFromCategory;

  const val = options.validation && typeof options.validation === 'object' ? options.validation : null;
  const selfAud = reportSummary.self_audit && typeof reportSummary.self_audit === 'object' ? reportSummary.self_audit : null;
  const evalObj = {
    pii_leakage_pct: asFiniteNumber(selfAud?.residual_pii_leak_pct),
    canaries_leaked: asFiniteNumber(selfAud?.traps_and_secrets_leaked),
    canaries_total: asFiniteNumber(selfAud?.traps_and_secrets_checked),
    medical_preservation_pct: selfAud ? asFiniteNumber(privacyAudit.tradeoff.clinical_fields_preserved_pct) : null,
    linkage_precision: null,
    linkage_recall: null,
    linkage_f05: null,
    wrong_merges: null,
    fhir_bundles: asFiniteNumber(selfAud?.fhir_bundles_checked) ?? (fhirFileCount || 0),
    fhir_unresolved_references: asFiniteNumber(selfAud?.fhir_unresolved_references) ?? 0,
    scope_label: selfAud ? 'Runtime Self-Audit' : null,
    contract_ok: val?.contract?.contract_ok ?? null
  };

  if (val?.evaluator && val.eval_mode === 'official_check_dev') {
    evalObj.pii_leakage_pct = asFiniteNumber(val.evaluator.pii_leak_pct);
    evalObj.canaries_leaked = asFiniteNumber(val.evaluator.canaries_leaked);
    evalObj.canaries_total = asFiniteNumber(val.evaluator.canaries_total);
    evalObj.medical_preservation_pct = asFiniteNumber(val.evaluator.medical_pct);
    evalObj.linkage_precision = asFiniteNumber(val.evaluator.linkage_precision);
    evalObj.linkage_recall = asFiniteNumber(val.evaluator.linkage_recall);
    evalObj.linkage_f05 = asFiniteNumber(val.evaluator.linkage_f05);
    evalObj.wrong_merges = asFiniteNumber(val.evaluator.wrong_merges);
    evalObj.scope_label = 'Official check_dev.py validation';
  } else if (options.syntheticEval && typeof options.syntheticEval === 'object') {
    const syn = options.syntheticEval.synthetic_eval || {};
    const checkedPii = asFiniteNumber(syn.synthetic_pii_checked);
    const leakedPii = asFiniteNumber(syn.synthetic_pii_leaked);
    evalObj.pii_leakage_pct =
      checkedPii && leakedPii !== null ? Number(((leakedPii / checkedPii) * 100).toFixed(2)) : null;
    evalObj.medical_preservation_pct = asFiniteNumber(syn.synthetic_preserve_pct);
    evalObj.wrong_merges = asFiniteNumber(syn.synthetic_wrong_merges ?? syn.wrong_merges);
    const expLink = asFiniteNumber(syn.synthetic_records_expected_linked ?? syn.total_records);
    const actLink = asFiniteNumber(syn.synthetic_records_actually_linked ?? syn.linked_records);
    if (expLink && expLink > 0 && actLink !== null) {
      evalObj.linkage_recall = Number((actLink / expLink).toFixed(2));
    }
    evalObj.fhir_bundles = asFiniteNumber(options.syntheticEval.fhir_check?.bundles_total) ?? evalObj.fhir_bundles;
    evalObj.fhir_unresolved_references = asFiniteNumber(options.syntheticEval.fhir_check?.unresolved_references);
    evalObj.scope_label = options.evalScopeLabel || 'Synthetic corpus evaluation';
  }

  return {
    id: options.id || `server-${Date.now()}`,
    label: options.label || 'Backend Pipeline Run',
    sourceKind: options.sourceKind || 'live-run',
    datasetId: options.datasetId || null,
    importedAt: options.importedAt || 'Live Backend Telemetry',
    provenanceBadge: options.provenanceBadge || options.label || 'Backend Pipeline Run',
    schema: typeof reportSummary.schema === 'string' ? reportSummary.schema : EXPECTED_REPORT_SCHEMA,
    counts,
    ingestionSummary: reportSummary.ingestion_summary && typeof reportSummary.ingestion_summary === 'object'
      ? reportSummary.ingestion_summary
      : null,
    privacyAudit,
    timing: { seconds: asFiniteNumber(reportSummary.timing?.seconds) },
    resources: { peak_rss_mb: asFiniteNumber(reportSummary.resources?.peak_rss_mb) },
    evaluation: evalObj,
    aggregates: {
      quarantineReasons,
      directoryDistribution,
      extensionDistribution,
      directoryRecordsDistribution,
      extensionRecordsDistribution,
      fhirFileCount
    },
    files: Array.isArray(options.files) ? options.files : [],
    records: Array.isArray(options.records) ? options.records : [],
    recordsSummary: options.recordsSummary || null,
    controllerRun: options.controllerRun || null,
    validation: val
  };
}

/**
 * Inspects staged raw files strictly client-side (zero PII persisted, never executes Python)
 * to show accurate file counts, formats, schema detection, and estimated record counts before processing.
 */
export function inspectRawFilesClient(rawFiles) {
  const list = Array.isArray(rawFiles) ? rawFiles : [];
  const extensions = {};
  const categories = {};
  const schemas = {};
  const warnings = [];
  let totalBytes = 0;
  let estimatedRecords = 0;
  let completedReports = 0;
  let pySourceScripts = 0;

  for (const item of list) {
    const rel = String(item?.relPath || item?.name || '');
    const content = typeof item?.content === 'string' ? item.content : '';
    totalBytes += item?.size ?? content.length;
    const dot = rel.lastIndexOf('.');
    const ext = dot >= 0 ? rel.slice(dot).toLowerCase() : '(none)';
    extensions[ext] = (extensions[ext] || 0) + 1;
    const cat = rel.includes('/') ? rel.split('/')[0].toLowerCase() : 'root';
    categories[cat] = (categories[cat] || 0) + 1;

    if (ext === '.json') {
      try {
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          schemas.top_level_array = (schemas.top_level_array || 0) + 1;
          estimatedRecords += parsed.filter((x) => x && typeof x === 'object').length || 1;
        } else if (parsed && typeof parsed === 'object') {
          if (parsed.schema === EXPECTED_REPORT_SCHEMA) {
            completedReports += 1;
            schemas['completed_report:raksha-report/1'] = (schemas['completed_report:raksha-report/1'] || 0) + 1;
            continue;
          }
          if (parsed.resourceType === 'Bundle') {
            schemas.fhir_bundle = (schemas.fhir_bundle || 0) + 1;
            estimatedRecords += 1;
            continue;
          }
          const arrayKeys = Object.entries(parsed).filter(
            ([, v]) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object')
          );
          if (arrayKeys.length > 0) {
            const label = parsed.schema ? String(parsed.schema) : `envelope:${arrayKeys.map(([k]) => k).slice(0, 2).join(',')}`;
            schemas[label] = (schemas[label] || 0) + 1;
            for (const [, arr] of arrayKeys) estimatedRecords += arr.length;
          } else {
            schemas.single_object_or_nested = (schemas.single_object_or_nested || 0) + 1;
            estimatedRecords += 1;
          }
        }
      } catch {
        schemas.malformed_json = (schemas.malformed_json || 0) + 1;
        warnings.push(`${rel}: malformed JSON (will be quarantined safely by backend).`);
      }
    } else if (ext === '.jsonl') {
      const nonEmpty = content.split(/\r?\n/).filter((l) => l.trim()).length;
      schemas.jsonl_stream = (schemas.jsonl_stream || 0) + 1;
      estimatedRecords += nonEmpty;
    } else if (ext === '.csv' || ext === '.tsv') {
      const nonEmpty = content.split(/\r?\n/).filter((l) => l.trim()).length;
      schemas[`tabular_${ext.slice(1)}`] = (schemas[`tabular_${ext.slice(1)}`] || 0) + 1;
      estimatedRecords += Math.max(0, nonEmpty - 1);
    } else if (ext === '.py') {
      const looksExecutable = /(^|\n)\s*(import |from |def |class |for |while |if )/.test(content);
      const delimMatches = content.match(/["'][^"'\n]*(?:\||\\t)[^"'\n]*(?:\||\\t)[^"'\n]*["']/g) || [];
      const dictKeyMatches = content.match(/["'][A-Za-z_][A-Za-z0-9_]{1,30}["']\s*:/g) || [];
      const estPyEntities = Math.max(1, delimMatches.length, Math.floor(dictKeyMatches.length / 3));
      if (looksExecutable) {
        pySourceScripts += 1;
        schemas.py_source_inspection = (schemas.py_source_inspection || 0) + 1;
      } else {
        schemas.py_static_literal = (schemas.py_static_literal || 0) + 1;
      }
      estimatedRecords += estPyEntities;
    } else {
      schemas.free_text = (schemas.free_text || 0) + 1;
      estimatedRecords += 1;
    }
  }

  if (completedReports > 0) {
    warnings.push('Contains a completed raksha-report/1 file — import completed reports in Workflow B below.');
  }
  if (pySourceScripts > 0) {
    warnings.push('Contains executable Python script(s) — backend inspects statically only and never executes uploaded .py files.');
  }

  return {
    fileCount: list.length,
    totalBytes,
    estimatedRecords,
    completedReports,
    extensions,
    categories,
    schemas,
    warnings
  };
}

/**
 * Checks whether an uploaded `report.json` and `records.jsonl` belong to the same run.
 */
export function detectDatasetMismatch(report, recordsResult) {
  if (!report || !recordsResult?.summary) return null;
  const repCount = report.counts?.records_processed;
  const recCount = recordsResult.summary.totalRecords;
  if (typeof repCount === 'number' && typeof recCount === 'number' && repCount !== recCount) {
    return `Mismatch detected: report.json reports ${repCount} records, while records.jsonl contains ${recCount} valid records.`;
  }
  const repSanitizedPaths = new Set(
    (report.files || []).filter((f) => f.status === 'sanitized' && f.output).map((f) => f.output)
  );
  if (repSanitizedPaths.size > 0 && Array.isArray(recordsResult.records) && recordsResult.records.length > 0) {
    const sampleHit = recordsResult.records.slice(0, 50).some((r) => repSanitizedPaths.has(r.file));
    if (!sampleHit) {
      return 'Mismatch detected: sanitized paths inside records.jsonl do not match report.json outputs.';
    }
  }
  return null;
}

/**
 * Validates JSON payloads returned by `tools/live_monitor.py` or imported benchmark bundles.
 */
export function parseMonitorJson(jsonText) {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, error: 'Benchmark JSON payload is empty.' };
  }
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    return { ok: false, error: `Invalid benchmark JSON: ${err?.message || 'Syntax error'}` };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Expected a JSON object.' };
  }
  return { ok: true, data: raw };
}
