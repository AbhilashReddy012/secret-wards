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

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'report.json must be a JSON object.' };
  }

  if (raw.schema !== EXPECTED_REPORT_SCHEMA) {
    return {
      ok: false,
      error: `Unexpected report schema "${String(raw.schema || 'missing')}". Expected "${EXPECTED_REPORT_SCHEMA}".`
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

  // Optional evaluator fields remain null unless explicitly provided in a compatible artifact.
  const rawEval =
    raw.evaluation && typeof raw.evaluation === 'object' ? raw.evaluation : {};

  const evaluation = {
    pii_leakage_pct: asFiniteNumber(rawEval.pii_leakage_pct),
    canaries_leaked: asFiniteNumber(rawEval.canaries_leaked),
    canaries_total: asFiniteNumber(rawEval.canaries_total),
    medical_preservation_pct: asFiniteNumber(rawEval.medical_preservation_pct),
    linkage_precision: asFiniteNumber(rawEval.linkage_precision),
    linkage_recall: asFiniteNumber(rawEval.linkage_recall),
    linkage_f05: asFiniteNumber(rawEval.linkage_f05),
    wrong_merges: asFiniteNumber(rawEval.wrong_merges),
    fhir_bundles:
      asFiniteNumber(rawEval.fhir_bundles) ?? (aggregates.fhirFileCount || null),
    fhir_unresolved_references: asFiniteNumber(rawEval.fhir_unresolved_references)
  };

  return {
    ok: true,
    report: {
      schema: raw.schema,
      counts,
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
    if (rec.file.toLowerCase().includes('fhir/')) {
      fhirRecordCount += 1;
    }
  }

  const topClusters = Array.from(clusterCounts.entries())
    .map(([psn, count]) => ({ psn, count }))
    .sort((a, b) => b.count - a.count || a.psn.localeCompare(b.psn))
    .slice(0, 12);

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
      topClusters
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
