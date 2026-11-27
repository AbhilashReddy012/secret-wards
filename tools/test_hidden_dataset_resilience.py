#!/usr/bin/env python3
"""Adversarial & hidden-dataset generalization test suite for Secret Wards.

Exercises completely synthetic unseen schemas, cross-script transliteration &
relation-type linkage, non-merge homonym guards, k-anonymity small-cohort &
regularization guarantees, untrusted Python non-execution, AES-256-GCM vault
key-separation & AAD/tamper fail-closed checks, clinical utility preservation,
byte-identical determinism, and cross-release RAKSHA_SECRET unlinkability.
"""
from __future__ import annotations

import ast
import base64
import hashlib
import json
import os
import secrets
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "tools"))
import crypto_store  # noqa: E402


def _run_main(inp: Path, out: Path, *, secret: str, field_map: dict | None = None) -> tuple[dict, list[dict]]:
    env = os.environ.copy()
    env["RAKSHA_SECRET"] = secret
    cmd = [sys.executable, str(REPO_ROOT / "main.py"), "--input", str(inp), "--output", str(out)]
    fmap_path = None
    if field_map is not None:
        fmap_path = inp.parent / "_fmap.json"
        fmap_path.write_text(json.dumps(field_map), encoding="utf-8")
        cmd.extend(["--field-map-file", str(fmap_path)])
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT), env=env, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise AssertionError(f"main.py exited {proc.returncode}: {proc.stderr}\n{proc.stdout}")
    report = json.loads((out / "report.json").read_text(encoding="utf-8"))
    recs = [
        json.loads(line)
        for line in (out / "records.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    return report, recs


class HiddenDatasetResilienceTests(unittest.TestCase):
    def test_cross_script_y_ending_and_fhir_typed_relatives_link_without_homonym_collisions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out = td / "out"
            inp.mkdir()

            # Patient 1 across 4 completely synthetic unseen formats/scripts:
            # A) Devanagari text with Devanagari digits (Aditi Chaudharee / आदित्य चौधरी)
            (inp / "ward_hindi_note.txt").write_text(
                "सरकारी अस्पताल\n"
                "मरीज़ का नाम: आदित्य चौधरी   आयु: 52 वर्ष / पुरुष\n"
                "पिता का नाम: हरीश चौधरी\n"
                "पता: ग्राम रामपुर कलां, जिला सीतापुर - 261001\n"
                "मोबाइल: ९८११२२३३४४\n"
                "निदान: Essential hypertension (I10); Parkinson's disease.\n",
                encoding="utf-8",
            )
            # B) FHIR Bundle with Mother's Name extension + Father contact + Chaudhari spelling
            fhir_doc = {
                "resourceType": "Bundle",
                "type": "document",
                "entry": [
                    {
                        "resource": {
                            "resourceType": "Patient",
                            "identifier": [{"value": "SYNTH-9901"}],
                            "name": [{"text": "Aditya Chaudhari", "given": ["Aditya"], "family": "Chaudhari"}],
                            "gender": "male",
                            "birthDate": "1974-03-14",
                            "telecom": [{"system": "phone", "value": "+91-9811223344"}],
                            "contact": [
                                {"relationship": [{"text": "Father"}], "name": {"text": "Harish Chaudhary"}}
                            ],
                            "extension": [
                                {"url": "https://example.org/mothers-name", "valueString": "Kamla Devi"}
                            ],
                        }
                    }
                ],
            }
            (inp / "fhir_p1.json").write_text(json.dumps(fhir_doc, ensure_ascii=False), encoding="utf-8")

            # C) Unfamiliar nested JSON envelope with Chaudhary spelling
            (inp / "unfamiliar_env.json").write_text(
                json.dumps({
                    "meta": {"source": "Regional Clinic"},
                    "payload": {
                        "cases": [
                            {
                                "client_full_name": "Aditya Choudhary",
                                "mobile_phone": "9811223344",
                                "guardian_name": "Harish Chaudhari",
                                "age": 52,
                                "gender": "M",
                                "district": "Sitapur",
                                "diagnosis": "Type 2 diabetes mellitus (E11.9)",
                                "vitals": "BP 138/84 mmHg, SpO2 99%",
                            },
                            # Patient 2: Female homonym variant Vijaya across 2 records (MUST link to self, NOT Vijay!)
                            {
                                "client_full_name": "Vijaya Sharma",
                                "mobile_phone": "9700112233",
                                "age": 34,
                                "gender": "F",
                                "district": "Unnao",
                                "diagnosis": "Migraine",
                            },
                            {
                                "client_full_name": "Vijaya Sharma",
                                "mobile_phone": "9700112233",
                                "age": 34,
                                "gender": "F",
                                "district": "Unnao",
                                "diagnosis": "Tension headache",
                            },
                            # Patient 3: Male Vijay Sharma sharing family phone across 2 records (MUST link to self, NOT Vijaya!)
                            {
                                "client_full_name": "Vijay Sharma",
                                "mobile_phone": "9700112233",
                                "age": 36,
                                "gender": "M",
                                "district": "Unnao",
                                "diagnosis": "Asthma",
                            },
                            {
                                "client_full_name": "Vijay Sharma",
                                "mobile_phone": "9700112233",
                                "age": 36,
                                "gender": "M",
                                "district": "Unnao",
                                "diagnosis": "Allergic rhinitis",
                            },
                            # Patients 4-7 to ensure >= 5 patients in dataset
                            {"client_full_name": "Meera Gupta", "mobile_phone": "9700112244", "age": 29, "gender": "F", "district": "Hardoi", "diagnosis": "Anemia"},
                            {"client_full_name": "Kavita Verma", "mobile_phone": "9700112255", "age": 31, "gender": "F", "district": "Barabanki", "diagnosis": "Hypothyroidism"},
                            {"client_full_name": "Sunita Patel", "mobile_phone": "9700112266", "age": 33, "gender": "F", "district": "Bahraich", "diagnosis": "Gastritis"},
                            {"client_full_name": "Rohan Tiwari", "mobile_phone": "9700112277", "age": 55, "gender": "M", "district": "Lucknow", "diagnosis": "Dolo 650 mg"},
                        ]
                    },
                }),
                encoding="utf-8",
            )

            report, recs = _run_main(inp, out, secret="hidden-test-secret-alpha-32chars!")
            psn_by_file_loc = {(r["file"], r["loc"]): r["patient"] for r in recs}

            p_hindi = psn_by_file_loc[("sanitized/ward_hindi_note.txt", "doc")]
            p_fhir = psn_by_file_loc[("sanitized/fhir_p1.json", "doc")]
            p_env0 = psn_by_file_loc[("sanitized/unfamiliar_env.json", "/payload/cases/0")]
            p_vijaya_1 = psn_by_file_loc[("sanitized/unfamiliar_env.json", "/payload/cases/1")]
            p_vijaya_2 = psn_by_file_loc[("sanitized/unfamiliar_env.json", "/payload/cases/2")]
            p_vijay_1 = psn_by_file_loc[("sanitized/unfamiliar_env.json", "/payload/cases/3")]
            p_vijay_2 = psn_by_file_loc[("sanitized/unfamiliar_env.json", "/payload/cases/4")]

            self.assertIsNotNone(p_hindi)
            self.assertEqual(p_hindi, p_fhir)
            self.assertEqual(p_hindi, p_env0)
            self.assertIsNotNone(p_vijaya_1)
            self.assertEqual(p_vijaya_1, p_vijaya_2)
            self.assertIsNotNone(p_vijay_1)
            self.assertEqual(p_vijay_1, p_vijay_2)
            self.assertNotEqual(p_vijaya_1, p_vijay_1)

            # Clinical preservation + k>=5 audit
            hindi_san = (out / "sanitized" / "ward_hindi_note.txt").read_text(encoding="utf-8")
            self.assertNotIn("आदित्य", hindi_san)
            self.assertNotIn("९८११२२३३४४", hindi_san)
            self.assertNotIn("9811223344", hindi_san)
            self.assertIn("Essential hypertension (I10)", hindi_san)
            self.assertIn("Parkinson's disease", hindi_san)

            env_san = json.loads((out / "sanitized" / "unfamiliar_env.json").read_text(encoding="utf-8"))
            self.assertEqual(env_san["payload"]["cases"][0]["diagnosis"], "Type 2 diabetes mellitus (E11.9)")
            self.assertEqual(env_san["payload"]["cases"][0]["vitals"], "BP 138/84 mmHg, SpO2 99%")
            self.assertTrue(report["privacy_audit"]["k_anonymity_satisfied"])
            self.assertGreaterEqual(report["privacy_audit"]["min_group_size"], 5)
            self.assertEqual(report["privacy_audit"]["groups_below_k"], 0)
            self.assertEqual(report["privacy_audit"]["tradeoff"]["clinical_fields_preserved_pct"], 100.0)

    def test_single_patient_multi_panel_json_stays_doc_and_custom_field_map(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out = td / "out"
            inp.mkdir()

            single_ehr = {
                "facility": "Clinic North",
                "patient": {"custom_pt_name": "Deepak Mishra", "age": 44, "sex": "M", "mobile": "9654321098"},
                "panels": [
                    {"panel": "Lipid Profile", "results": [{"test": "LDL", "loinc": "2089-1", "value": 112}]},
                    {"panel": "Renal", "results": [{"test": "Creatinine", "value": 0.9}]},
                ],
                "medications": [{"drug": "Atorvastatin 10 mg", "freq": "0-0-1"}],
            }
            (inp / "ehr_single.json").write_text(json.dumps(single_ehr), encoding="utf-8")
            report, recs = _run_main(inp, out, secret="hidden-test-secret-beta-32chars!!", field_map={"custom_pt_name": "PATIENT_NAME"})
            self.assertEqual(len(recs), 1)
            self.assertEqual(recs[0]["loc"], "doc")
            san_ehr = json.loads((out / "sanitized" / "ehr_single.json").read_text(encoding="utf-8"))
            self.assertEqual(san_ehr["patient"]["custom_pt_name"], recs[0]["patient"])
            self.assertNotIn("Deepak Mishra", json.dumps(san_ehr))
            self.assertEqual(san_ehr["panels"][0]["results"][0]["loinc"], "2089-1")
            self.assertEqual(san_ehr["medications"][0]["drug"], "Atorvastatin 10 mg")
            # Small <k cohort still completes without crash and strips district/direct IDs
            self.assertEqual(report["privacy_audit"]["distinct_patients"], 1)

    def test_determinism_and_secret_unlinkability_plus_poison_inputs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out1 = td / "out1"
            out2 = td / "out2"
            out3 = td / "out3"
            inp.mkdir()
            canary_secret = "CANARY_RAW_SECRET_999"

            (inp / "note.txt").write_text(
                f"Patient Name: Kavita Joshi\nDOB: 14-08-1988\nMob: 9812345678\nRef: {canary_secret}\nDiagnosis: Dengue fever (A90)\n",
                encoding="utf-8",
            )
            payload_b64 = base64.b64encode(b"Patient Name: Kavita Joshi, Ph: 9812345678, Hb 11.8 g/dL").decode("ascii")
            (inp / "nested.json").write_text(
                json.dumps({"patient_name": "Kavita Joshi", "visit_date": "2025-07-10", "attachment": {"contentType": "text/plain", "data": payload_b64}}),
                encoding="utf-8",
            )
            # Poison inputs: invalid UTF-8, broken JSON, executable python trap with escaped \t rows
            (inp / "broken.bin.txt").write_bytes(b"\xff\xfe\x00\x80corrupt bytes")
            (inp / "broken.json").write_text("{bad json", encoding="utf-8")
            trap_marker = td / "trap_should_never_run.txt"
            (inp / "poison_script.py").write_text(
                f'import os\nopen({repr(str(trap_marker))}, "w").write("EXECUTED")\n'
                '# Patient: Kavita Joshi 9812345678\n'
                'DATA = "Patient Kavita Joshi"\n'
                'ROWS = [\n'
                '    "MRN\\tName\\tRel\\tAge\\tPhone",\n'
                '    "M1\\tAarav\\tS/o Ramesh\\t46\\t9811177001",\n'
                '    "M2\\tMeera\\tW/o Suresh\\t38\\t9833366004",\n'
                ']\n',
                encoding="utf-8",
            )

            r1, recs1 = _run_main(inp, out1, secret="release-key-alpha-0123456789abcdef")
            r2, recs2 = _run_main(inp, out2, secret="release-key-alpha-0123456789abcdef")
            r3, recs3 = _run_main(inp, out3, secret="release-key-beta-fedcba9876543210")

            self.assertFalse(trap_marker.exists(), "Poison Python script MUST NEVER execute")
            self.assertGreater(r1["ingestion_summary"]["data_entities_detected"], r1["counts"]["records_processed"])
            self.assertGreaterEqual(r1["ingestion_summary"]["embedded_datasets_detected"], 1)
            poison_san = (out1 / "sanitized" / "poison_script.py").read_text(encoding="utf-8")
            self.assertNotIn("9811177001", poison_san)
            self.assertNotIn("9833366004", poison_san)
            self.assertIn("46", poison_san)
            self.assertEqual(r1["self_audit"]["residual_pii_hits"], 0)
            self.assertEqual(r1["self_audit"]["traps_and_secrets_leaked"], 0)
            self.assertEqual(
                (out1 / "records.jsonl").read_bytes(),
                (out2 / "records.jsonl").read_bytes(),
                "records.jsonl must be byte-identical across deterministic runs",
            )
            for rel in ["note.txt", "nested.json", "poison_script.py"]:
                self.assertEqual(
                    hashlib.sha256((out1 / "sanitized" / rel).read_bytes()).hexdigest(),
                    hashlib.sha256((out2 / "sanitized" / rel).read_bytes()).hexdigest(),
                )
            # Zero secret or leaked PII in sanitized text or report
            rep_txt = json.dumps(r1)
            self.assertNotIn("release-key-alpha", rep_txt)
            self.assertNotIn("9812345678", (out1 / "sanitized" / "note.txt").read_text(encoding="utf-8"))
            self.assertNotIn("Kavita Joshi", (out1 / "sanitized" / "poison_script.py").read_text(encoding="utf-8"))
            ast.parse((out1 / "sanitized" / "poison_script.py").read_text(encoding="utf-8"))
            # Disjoint pseudonyms across distinct RAKSHA_SECRET releases
            psns1 = {r["patient"] for r in recs1 if r.get("patient")}
            psns3 = {r["patient"] for r in recs3 if r.get("patient")}
            self.assertTrue(psns1 and psns3)
            self.assertEqual(psns1 & psns3, set())

    def test_python_with_imports_and_200_static_records_uses_mode_a_without_executing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            inp = td / "inp"
            out = td / "out"
            inp.mkdir()
            records_lit = [
                {
                    "patient_name": f"Patient Synth {i:03d}",
                    "age": 25 + (i % 45),
                    "gender": "M" if i % 2 == 0 else "F",
                    "district": ["Lucknow", "Hardoi", "Barabanki", "Unnao", "Sitapur"][i % 5],
                    "phone": f"98111{10000 + i:05d}",
                    "diagnosis": "Type 2 diabetes mellitus",
                }
                for i in range(200)
            ]
            (inp / "batch_200.py").write_text(
                "import json\nfrom typing import List, Dict\n\nPATIENTS: List[Dict] = " + repr(records_lit) + "\n",
                encoding="utf-8",
            )
            rep, recs = _run_main(inp, out, secret="hidden-py-200-test-key-32bytes!!")
            self.assertEqual(rep["counts"]["records_processed"], 200)
            self.assertEqual(rep["ingestion_summary"]["py_literal_files"], 1)
            self.assertEqual(rep["ingestion_summary"]["data_entities_detected"], 200)
            self.assertTrue(rep["privacy_audit"]["k_anonymity_satisfied"])
            self.assertGreaterEqual(rep["privacy_audit"]["min_group_size"], 5)
            self.assertEqual(rep["self_audit"]["residual_pii_hits"], 0)
            py_san = (out / "sanitized" / "batch_200.py").read_text(encoding="utf-8")
            ast.parse(py_san)
            self.assertIn("import json", py_san)
            self.assertNotIn("Patient Synth 001", py_san)
            self.assertIn("Type 2 diabetes mellitus", py_san)
            self.assertEqual(len(recs), 200)

    def test_aes_gcm_staging_vault_properties_and_fail_closed_tamper(self) -> None:
        if not crypto_store.CRYPTO_AVAILABLE:
            self.skipTest("cryptography package not installed in this Python interpreter")
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            vault = crypto_store.StagingVault()
            vpath = td / "sub" / "raw_vault.enc"
            vpath2 = td / "sub" / "raw_vault2.enc"
            sample = [("a.json", '{"patient": "Hidden Name", "phone": "9999988888"}')]

            meta1 = vault.seal_to_file(vpath, "run-abc", sample)
            vault.seal_to_file(vpath2, "run-abc", sample)
            self.assertEqual(meta1["cipher"], "AES-256-GCM")
            self.assertEqual(meta1["kdf"], "HKDF-SHA256")
            b1, b2 = vpath.read_bytes(), vpath2.read_bytes()
            self.assertNotEqual(b1, b2, "Fresh CSPRNG salt + nonce must prevent identical ciphertexts")
            self.assertNotIn(b"Hidden Name", b1)

            # Fail closed when run_id AAD mismatches
            with self.assertRaises(crypto_store.VaultIntegrityError):
                vault.open_to_ephemeral_dir(vpath, "run-wrong-id", td / "out_wrong")
            self.assertFalse((td / "out_wrong").exists())

            # Fail closed on 1-bit ciphertext/tag tamper
            bad = bytearray(b1)
            bad[10] ^= 0x01
            vpath.write_bytes(bytes(bad))
            with self.assertRaises(crypto_store.VaultIntegrityError):
                vault.open_to_ephemeral_dir(vpath, "run-abc", td / "out_tamper")

            # Enforce RAKSHA_SECRET key separation
            os_prev = os.environ.get("RAKSHA_SECRET")
            try:
                exact_32 = "X" * 32
                os.environ["RAKSHA_SECRET"] = exact_32
                with self.assertRaises(ValueError):
                    crypto_store.StagingVault(master_secret=exact_32.encode("utf-8"))
            finally:
                if os_prev is None:
                    os.environ.pop("RAKSHA_SECRET", None)
                else:
                    os.environ["RAKSHA_SECRET"] = os_prev


if __name__ == "__main__":
    unittest.main(verbosity=2)
