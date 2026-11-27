import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXPECTED_REPORT_SCHEMA,
  parseReportJson,
  parseRecordsJsonl,
  formatMetricValue,
  buildSafeExportSummary,
  sanitizeDisplayPath,
  parseProgressJson,
  parseMonitorJson,
  detectDatasetMismatch,
  adaptServerReportToSnapshot,
  normalizePrivacyAudit,
  inspectRawFilesClient,
  MAX_IMPORT_FILE_BYTES
} from '../src/utils/reportParser.js';
import { VERIFIED_BENCHMARK_SNAPSHOT } from '../src/data/verifiedBenchmark.js';
import { TECH_STACK_ITEMS } from '../src/data/techStackData.js';
import { PIPELINE_STAGES } from '../src/data/pipelineData.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, '../src');

test('parseReportJson accepts valid raksha-report/1 and preserves unavailable evaluator metrics as null', () => {
  const sample = JSON.stringify({
    schema: EXPECTED_REPORT_SCHEMA,
    files: [
      { input_sha256: 'abc123def4567890', output: 'sanitized/opd/note_001.txt', status: 'sanitized' },
      { input_sha256: 'fff0001112223334', output: null, status: 'quarantined', reason: 'unsupported_format' }
    ],
    counts: {
      files_total: 2,
      files_sanitized: 1,
      files_quarantined: 1,
      records_processed: 5,
      identifiers_detected: 12,
      records_linked: 4,
      records_generalized: 4,
      records_suppressed: 0,
      records_quarantined: 0
    },
    privacy_audit: {
      k_target: 5,
      distinct_patients: 5,
      equivalence_classes: 1,
      min_group_size: 5,
      groups_below_k: 0,
      k_anonymity_satisfied: true,
      tradeoff: {
        clinical_fields_preserved_pct: 100.0
      }
    },
    timing: { seconds: 1.25 },
    resources: { peak_rss_mb: 34.5 }
  });

  const result = parseReportJson(sample);
  assert.equal(result.ok, true);
  assert.equal(result.report.counts.files_total, 2);
  assert.equal(result.report.counts.files_quarantined, 1);
  assert.equal(result.report.aggregates.quarantineReasons[0].reason, 'unsupported_format');
  assert.equal(result.report.aggregates.directoryDistribution[0].directory, 'opd');
  // Must stay null rather than fabricated!
  assert.equal(result.report.evaluation.pii_leakage_pct, null);
  assert.equal(result.report.evaluation.linkage_f05, null);
  assert.equal(formatMetricValue(result.report.evaluation.linkage_f05), 'Not available');
});

test('parseReportJson rejects malformed JSON or wrong schema gracefully', () => {
  assert.equal(parseReportJson('').ok, false);
  assert.equal(parseReportJson('{not json').ok, false);
  assert.equal(parseReportJson(JSON.stringify({ schema: 'wrong/1', counts: {} })).ok, false);
  assert.equal(parseReportJson(JSON.stringify({ schema: EXPECTED_REPORT_SCHEMA })).ok, false);
});

test('parseRecordsJsonl handles valid NDJSON and skips malformed lines cleanly', () => {
  const ndjson = [
    JSON.stringify({ file: 'sanitized/opd/a.csv', loc: 'row:0', patient: 'PSN-AAAAAA' }),
    'not-valid-json',
    JSON.stringify({ file: 'sanitized/fhir/b.json', loc: 'doc', patient: null }),
    JSON.stringify({ file: 'sanitized/lab/c.txt', loc: 'doc', patient: 'PSN-AAAAAA' })
  ].join('\n');

  const res = parseRecordsJsonl(ndjson);
  assert.equal(res.ok, true);
  assert.equal(res.summary.totalRecords, 3);
  assert.equal(res.summary.malformedLines, 1);
  assert.equal(res.summary.linkedCount, 2);
  assert.equal(res.summary.unlinkedCount, 1);
  assert.equal(res.summary.distinctPsns, 1);
  assert.equal(res.summary.fhirRecordCount, 1);
});

test('sanitizeDisplayPath strips traversal segments and normalizes Windows backslashes', () => {
  assert.equal(sanitizeDisplayPath('..\\sanitized\\opd/note.txt'), 'sanitized/opd/note.txt');
  assert.equal(sanitizeDisplayPath(''), null);
});

test('buildSafeExportSummary includes zero secrets and matches schema metadata', () => {
  const exported = buildSafeExportSummary(VERIFIED_BENCHMARK_SNAPSHOT);
  assert.equal(exported.schema, EXPECTED_REPORT_SCHEMA);
  assert.equal(exported.counts.files_total, 200);
  const text = JSON.stringify(exported);
  assert.equal(text.includes('RAKSHA_SECRET'), false);
});

test('frontend covers all 18 technologies and 10 pipeline stages with zero macOS paths or localStorage usage', () => {
  assert.equal(TECH_STACK_ITEMS.length, 18);
  assert.equal(PIPELINE_STAGES.length, 10);

  function walk(dir) {
    let files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files = files.concat(walk(full));
      else if (/\.(js|jsx|css|html)$/.test(entry.name)) files.push(full);
    }
    return files;
  }

  for (const file of walk(FRONTEND_SRC)) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('/Users' + '/'), false, `Found macOS path in ${file}`);
    assert.equal(content.includes('dangerouslySetInnerHTML'), false, `Found unsafe HTML injection in ${file}`);
    assert.equal(/\blocalStorage\s*(\.|\[)/.test(content), false, `Found localStorage API call in ${file}`);
    assert.equal(/\bsessionStorage\s*(\.|\[)/.test(content), false, `Found sessionStorage API call in ${file}`);
    assert.equal(/\bconsole\.log\s*\(/.test(content), false, `Found console.log in ${file}`);
  }
});

test('data display modules contain zero raw markdown backtick strings or secrets', () => {
  const dataFiles = ['demoData.js', 'pipelineData.js', 'techStackData.js'].map((f) =>
    path.join(FRONTEND_SRC, 'data', f)
  );
  for (const file of dataFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('`'), false, `Found literal backtick in ${file}`);
    assert.equal(content.includes('RAKSHA_SECRET='), false, `Found secret assignment in ${file}`);
  }
});

test('parseRecordsJsonl rejects pure malformed or empty inputs gracefully', () => {
  assert.equal(parseRecordsJsonl('').ok, false);
  assert.equal(parseRecordsJsonl('   \n  ').ok, false);
  assert.equal(parseRecordsJsonl('not-json\n{"missing_file": 1}').ok, false);
});

test('real workspace out/report.json and out/records.jsonl parse cleanly if present locally', () => {
  const reportPath = path.resolve(__dirname, '../../out/report.json');
  const recordsPath = path.resolve(__dirname, '../../out/records.jsonl');
  if (fs.existsSync(reportPath) && fs.existsSync(recordsPath)) {
    const rep = parseReportJson(fs.readFileSync(reportPath, 'utf8'));
    const rec = parseRecordsJsonl(fs.readFileSync(recordsPath, 'utf8'));
    assert.equal(rep.ok, true);
    assert.equal(rec.ok, true);
    assert.equal(rep.report.counts.files_total, 200);
    assert.equal(rec.summary.totalRecords, 824);
    assert.equal(typeof rep.report.evaluation.pii_leakage_pct, 'number');
    assert.ok(rec.summary.directoryRecordsDistribution.length > 0);
    assert.ok(rec.summary.extensionRecordsDistribution.length > 0);
  }
});

test('parseProgressJson and parseMonitorJson validate telemetry and handle malformed payloads safely', () => {
  const okProg = parseProgressJson(JSON.stringify({
    stage: 'pass2_sanitize',
    total_files: 500,
    processed_files: 250,
    pass1_processed: 500,
    sanitized_files: 245,
    quarantined_files: 5,
    error_count: 5,
    records_processed: 620,
    current_category: 'lab',
    elapsed_seconds: 0.45,
    files_per_sec: null,
    eta_seconds: null,
    peak_rss_mb: 72.1,
    history: [{ t: 0.2, stage: 'pass2_sanitize', processed_files: 100, sanitized_files: 98, peak_rss_mb: 70.0 }]
  }));
  assert.equal(okProg.ok, true);
  assert.equal(okProg.progress.processed_files, 250);
  assert.equal(okProg.progress.files_per_sec, null);
  assert.equal(okProg.progress.history.length, 1);

  assert.equal(parseProgressJson('').ok, false);
  assert.equal(parseProgressJson('{bad').ok, false);
  assert.equal(parseMonitorJson('[]').ok, false);
  assert.equal(parseMonitorJson(JSON.stringify({ schema: 'secret-wards-monitor/1' })).ok, true);
  assert.equal(okProg.progress.quarantine_breakdown && typeof okProg.progress.quarantine_breakdown === 'object', true);
  assert.equal(MAX_IMPORT_FILE_BYTES, 25 * 1024 * 1024);
});

test('dynamic dataset scaling across 20, 200, 500, and 1000+ record datasets and mismatch guard', () => {
  for (const nFiles of [20, 200, 500, 1000]) {
    const dirs = ['opd', 'lab', 'fhir'].slice(0, nFiles === 20 ? 1 : 3);
    const files = Array.from({ length: nFiles }, (_, idx) => {
      if (idx === 0 && nFiles >= 20) {
        return { input_sha256: `sha_${idx}`, output: null, status: 'quarantined', reason: 'unsupported_format' };
      }
      const dir = dirs[idx % dirs.length];
      return { input_sha256: `sha_${idx}`, output: `sanitized/${dir}/f_${idx}.json`, status: 'sanitized' };
    });
    const rep = parseReportJson(JSON.stringify({
      schema: EXPECTED_REPORT_SCHEMA,
      files,
      counts: {
        files_total: nFiles,
        files_sanitized: nFiles - 1,
        files_quarantined: 1,
        records_processed: nFiles * 2,
        identifiers_detected: nFiles * 5,
        records_linked: nFiles * 2 - 2,
        records_generalized: nFiles * 2 - 2,
        records_suppressed: 0,
        records_quarantined: 0
      },
      privacy_audit: { k_target: 5, distinct_patients: 20, equivalence_classes: 3, min_group_size: 5, groups_below_k: 0, k_anonymity_satisfied: true },
      timing: { seconds: 0.5 },
      resources: { peak_rss_mb: 42.0 }
    }));
    assert.equal(rep.ok, true);
    assert.equal(rep.report.counts.files_total, nFiles);
    assert.equal(rep.report.aggregates.directoryDistribution.length, dirs.length);
  }

  // Verify 1,200-line JSONL parsing + dataset mismatch guard
  const lines = Array.from({ length: 1200 }, (_, i) =>
    JSON.stringify({ file: `sanitized/opd/doc_${i}.json`, loc: `row:${i}`, patient: `PSN-TEST0${i % 10}` })
  ).join('\n');
  const recLarge = parseRecordsJsonl(lines);
  assert.equal(recLarge.ok, true);
  assert.equal(recLarge.summary.totalRecords, 1200);

  const repSmall = parseReportJson(JSON.stringify({
    schema: EXPECTED_REPORT_SCHEMA,
    files: [{ input_sha256: 'abc', output: 'sanitized/lab/only.csv', status: 'sanitized' }],
    counts: { files_total: 1, files_sanitized: 1, files_quarantined: 0, records_processed: 5 }
  }));
  const mismatchMsg = detectDatasetMismatch(repSmall.report, recLarge);
  assert.equal(typeof mismatchMsg, 'string');
  assert.equal(mismatchMsg.includes('Mismatch'), true);
});

test('adaptServerReportToSnapshot maps controller/benchmark payloads cleanly and DashboardContext starts empty without silent Stage 6 fallback', () => {
  const ctxSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'context/DashboardContext.jsx'), 'utf8');
  assert.equal(ctxSrc.includes('useState(VERIFIED_BENCHMARK_SNAPSHOT)'), false);
  assert.equal(ctxSrc.includes('useState(null)'), true);

  const snap = adaptServerReportToSnapshot(
    {
      schema: EXPECTED_REPORT_SCHEMA,
      counts: { files_total: 500, files_sanitized: 489, files_quarantined: 11, records_processed: 1296 },
      privacy_audit: { k: 5, distinct_patients: 72, equivalence_classes: 10, min_group_size: 5, groups_below_k: 0 },
      timing: { seconds: 0.94 },
      resources: { peak_rss_mb: 78.3 },
      fhir_bundles: 47,
      output_by_category: [{ category: 'fhir', count: 47 }, { category: 'opd', count: 120 }],
      output_by_extension: [{ extension: '.json', count: 200 }],
      quarantine_reasons: [{ reason: 'empty_file', count: 3 }]
    },
    {
      id: 'run-500-test',
      label: 'Extended 500 Run',
      sourceKind: 'live-completed',
      datasetId: 'combined_500',
      recordsSummary: { totalRecords: 1296, linkedRecords: 1200, unlinkedRecords: 96, uniquePatients: 72, topClusters: [] },
      syntheticEval: {
        fhir_check: { bundles_total: 47, unresolved_references: 0 },
        synthetic_eval: { synthetic_pii_checked: 1477, synthetic_pii_leaked: 0, synthetic_preserve_pct: 100.0 }
      }
    }
  );
  assert.equal(snap.counts.files_total, 500);
  assert.equal(snap.privacyAudit.k, 5);
  assert.equal(snap.evaluation.fhir_bundles, 47);
  assert.equal(snap.evaluation.fhir_unresolved_references, 0);
  assert.equal(snap.evaluation.medical_preservation_pct, 100.0);
});

test('parseReportJson guides raw datasets to Workflow A while inspectRawFilesClient counts files vs records accurately', () => {
  const rawEnvelope = JSON.stringify({
    schema: 'secret-wards-synthetic-json-dataset/1',
    records: [{ patient_name: 'Fictional A' }, { patient_name: 'Fictional B' }]
  });
  const parsedEnv = parseReportJson(rawEnvelope);
  assert.equal(parsedEnv.ok, false);
  assert.equal(parsedEnv.error.includes('Workflow A'), true);

  const rawArray = JSON.stringify([{ patient_name: 'A' }, { patient_name: 'B' }, { patient_name: 'C' }]);
  const parsedArr = parseReportJson(rawArray);
  assert.equal(parsedArr.ok, false);
  assert.equal(parsedArr.error.includes('Workflow A'), true);

  const preview = inspectRawFilesClient([
    { relPath: 'secret_wards_950_records.json', size: rawEnvelope.length, content: rawEnvelope },
    { relPath: 'opd/batch.jsonl', size: 40, content: '{"a":1}\n{"a":2}\n' },
    { relPath: 'scripts/gen.py', size: 30, content: 'import json\nprint(1)\n' }
  ]);
  assert.equal(preview.fileCount, 3);
  assert.equal(preview.estimatedRecords, 5);
  assert.equal(preview.warnings.some((w) => w.includes('never executes')), true);

  const pyWithEmbeddedRows = inspectRawFilesClient([
    {
      relPath: 'run_chaos.py',
      size: 400,
      content:
        'import random\nrows = [\n  "ID\\tName\\tPhone",\n  "1\\tA\\t9811177001",\n  "2\\tB\\t9833366004",\n  "3\\tC\\t9855544009"\n]\n'
    }
  ]);
  assert.equal(pyWithEmbeddedRows.estimatedRecords, 4);
});

test('normalizePrivacyAudit and adaptServerReportToSnapshot preserve all k-anonymity fields without dropping before_equivalence_classes or max_group_size', () => {
  const sampleAudit = {
    k_target: 5,
    distinct_patients: 82,
    linked_patients: 80,
    null_singleton_patients: 2,
    equivalence_classes: 12,
    min_group_size: 5,
    max_group_size: 11,
    groups_below_k: 0,
    k_anonymity_satisfied: true,
    before_equivalence_classes: 82,
    before_min_group_size: 1,
    before_groups_below_k: 82,
    qi_widened_records: 950,
    suppressed_qi_count: 140,
    records_generalized: 950,
    tradeoff: {
      avg_age_interval_years: 28.5,
      patients_retaining_gender_pct: 100.0,
      patients_retaining_district_pct: 0.0,
      patients_retaining_tehsil_pct: 0.0,
      normalized_certainty_penalty: 0.295,
      clinical_fields_preserved_pct: 100.0
    }
  };
  const norm = normalizePrivacyAudit(sampleAudit);
  assert.equal(norm.k, 5);
  assert.equal(norm.k_target, 5);
  assert.equal(norm.linked_patients, 80);
  assert.equal(norm.null_singleton_patients, 2);
  assert.equal(norm.max_group_size, 11);
  assert.equal(norm.k_anonymity_satisfied, true);
  assert.equal(norm.before_equivalence_classes, 82);
  assert.equal(norm.before_min_group_size, 1);
  assert.equal(norm.before_groups_below_k, 82);

  const snap = adaptServerReportToSnapshot(
    {
      counts: { files_total: 1, files_sanitized: 1, records_processed: 950, patients_linked: 82 },
      privacy_audit: sampleAudit
    },
    {
      datasetId: 'raw_upload',
      datasetLabel: 'Uploaded Raw Batch (1 files)',
      recordsSummary: { totalRecords: 950, uniquePatients: 82 }
    }
  );
  assert.equal(snap.privacyAudit.k_target, 5);
  assert.equal(snap.privacyAudit.before_equivalence_classes, 82);
  assert.equal(snap.privacyAudit.max_group_size, 11);
  assert.equal(snap.privacyAudit.k_anonymity_satisfied, true);
  assert.equal(snap.privacyAudit.linked_patients, 80);
  assert.equal(snap.privacyAudit.null_singleton_patients, 2);

  // When backend self_audit is present without external evaluator, evaluation fields fill from self_audit cleanly
  const snapWithSelf = adaptServerReportToSnapshot({
    counts: { files_total: 1, files_sanitized: 1, records_processed: 1, identifiers_detected: 52 },
    ingestion_summary: { data_entities_detected: 200, embedded_datasets_detected: 4 },
    privacy_audit: sampleAudit,
    self_audit: {
      mode: 'runtime_post_sanitization_audit',
      pii_spans_audited: 52,
      residual_pii_hits: 0,
      residual_pii_leak_pct: 0.0,
      traps_and_secrets_checked: 4,
      traps_and_secrets_leaked: 0,
      fhir_bundles_checked: 2,
      fhir_unresolved_references: 0
    }
  });
  assert.equal(snapWithSelf.evaluation.pii_leakage_pct, 0.0);
  assert.equal(snapWithSelf.evaluation.canaries_leaked, 0);
  assert.equal(snapWithSelf.evaluation.canaries_total, 4);
  assert.equal(snapWithSelf.evaluation.medical_preservation_pct, 100.0);
  assert.equal(snapWithSelf.evaluation.fhir_bundles, 2);

  // Per-record category and extension distributions must take precedence over file-count distributions
  const snapRecordDist = adaptServerReportToSnapshot({
    counts: { files_total: 2, files_sanitized: 2, records_processed: 205, records_linked: 200 },
    output_by_category: [{ category: 'root', count: 1 }, { category: 'lab', count: 1 }],
    output_by_extension: [{ extension: '.py', count: 1 }, { extension: '.csv', count: 1 }],
    records_by_category: [{ category: 'root', count: 200 }, { category: 'lab', count: 5 }],
    records_by_extension: [{ extension: '.py', count: 200 }, { extension: '.csv', count: 5 }]
  });
  assert.equal(snapRecordDist.aggregates.directoryRecordsDistribution[0].count, 200);
  assert.equal(snapRecordDist.aggregates.extensionRecordsDistribution[0].extension, '.py');
  assert.equal(snapRecordDist.aggregates.extensionRecordsDistribution[0].count, 200);
});
