/**
 * Strictly FICTIONAL / ILLUSTRATIVE examples for visual explanation only.
 * Zero real patients, zero practice dataset entries, zero canary values.
 */

export const HERO_TRANSFORM_DEMO = {
  caption: 'Illustrative Example (Fictional Demo Data — Not from Practice Dataset)',
  raw: {
    header: 'opd/demo_clinic_9990100001_note.txt',
    lines: [
      { key: 'Patient', val: 'Rohan Demo Verma (रोहन डेमो वर्मा), 42M', pii: true },
      { key: 'Phone / MRN', val: '+91-9990100001 | DEMO-HOSP-A/0042', pii: true },
      { key: 'Address / Date', val: '14 Example Ward, Sample Nagar | 2025-03-10', pii: true },
      { key: 'Clinical Assessment', val: 'Type 2 Diabetes Mellitus; HbA1c 7.4%; BP 128/82 mmHg', pii: false },
      { key: 'Medication', val: 'Metformin 500mg BD; lifestyle counseling', pii: false }
    ]
  },
  sanitized: {
    header: 'opd/PSN-K9R4M2_note.txt',
    lines: [
      { key: 'Patient', val: '[NAME] (Age Group: 35–44, M)', protected: true },
      { key: 'Phone / MRN', val: '[PHONE] | PSN-K9R4M2', protected: true },
      { key: 'Address / Date', val: '[ADDRESS], Sample State (k>=5) | 2025-05-02 (+53d shift)', protected: true },
      { key: 'Clinical Assessment', val: 'Type 2 Diabetes Mellitus; HbA1c 7.4%; BP 128/82 mmHg', preserved: true },
      { key: 'Medication', val: 'Metformin 500mg BD; lifestyle counseling', preserved: true }
    ]
  }
};

export const LINKAGE_DEMO_DATA = {
  disclaimer:
    'Illustrative fictional demonstration showing how Secret Wards reconciles cross-hospital, cross-script records while rejecting shared family phones.',
  candidateCluster: {
    pseudonym: 'PSN-D4M7Q9',
    status: 'Linked Cluster (3 Cross-Hospital Fragments)',
    confidenceScore: '0.94 (Corroborated Multi-Signal)',
    unifiedDateShift: '+61 days (HMAC-derived from RAKSHA_SECRET)',
    records: [
      {
        hospital: 'Demo District Hospital A (CSV)',
        nameSeen: 'Suresh Demo Kulkarni',
        script: 'Latin',
        clues: ['DOB Band: 1978', 'MRN: DEMO-A/1102', 'Phone: ***0011', 'Gender: M'],
        linkReason: 'Exact MRN + Phone + Birth Year corroboration'
      },
      {
        hospital: 'Demo Metro Lab B (FHIR JSON)',
        nameSeen: 'सुरेश डेमो कुलकर्णी',
        script: 'Devanagari -> Latin',
        clues: ['Transliterated: suresh demo kulkarni', 'Age: 47M', 'Visit: +61d unified'],
        linkReason: 'Devanagari transliteration + Phonetic Skeleton SRSDMKLRN + Age/Gender match'
      },
      {
        hospital: 'Demo Referral Note C (Free Text)',
        nameSeen: 'S. D. Kulkarnii (typo)',
        script: 'Latin (Typo Variant)',
        clues: ['Phonetic skeleton match', 'Phone: ***0011', 'Encounter preserved'],
        linkReason: 'Fuzzy edit distance <= 1 + Phone agreement + Zero cluster conflict'
      }
    ],
    rejectedPair: {
      hospital: 'Demo Pediatrics Clinic D (CSV)',
      nameSeen: 'Meera Demo Kulkarni',
      script: 'Latin (Different Given Name, Gender F, Age 11)',
      sharedClue: 'Same Household Phone ***0011',
      rejectionReason:
        'HARD CONFLICT REJECTED: Incompatible given name (Meera vs Suresh), gender (F vs M), and DOB gap (>30 years). Shared family phone never triggers an unsafe merge.'
    }
  }
};

export const K_ANONYMITY_DEMO_ROWS = {
  disclaimer:
    'Illustrative fictional cohort example demonstrating hierarchical generalization (min_group_size = 5) while preserving medical diagnoses.',
  rows: [
    {
      id: 'PSN-EX01',
      beforeAge: '41',
      beforeGender: 'M',
      beforeDistrict: 'Sample Tehsil East / Demo District 1',
      afterAge: '30–59',
      afterGender: 'M',
      afterGeo: 'Sample State (District Generalized)',
      clinical: 'Hypertension; Amlodipine 5mg OD',
      groupSize: 5
    },
    {
      id: 'PSN-EX02',
      beforeAge: '44',
      beforeGender: 'M',
      beforeDistrict: 'Sample Tehsil West / Demo District 2',
      afterAge: '30–59',
      afterGender: 'M',
      afterGeo: 'Sample State (District Generalized)',
      clinical: 'Bronchial Asthma; Budesonide Inhaler',
      groupSize: 5
    },
    {
      id: 'PSN-EX03',
      beforeAge: '52',
      beforeGender: 'M',
      beforeDistrict: 'Sample Block North / Demo District 3',
      afterAge: '30–59',
      afterGender: 'M',
      afterGeo: 'Sample State (District Generalized)',
      clinical: 'Coronary Artery Disease; Aspirin 75mg',
      groupSize: 5
    },
    {
      id: 'PSN-EX04',
      beforeAge: '33',
      beforeGender: 'M',
      beforeDistrict: 'Sample Ward South / Demo District 4',
      afterAge: '30–59',
      afterGender: 'M',
      afterGeo: 'Sample State (District Generalized)',
      clinical: 'Hypothyroidism; Levothyroxine 50mcg',
      groupSize: 5
    },
    {
      id: 'PSN-EX05',
      beforeAge: '57',
      beforeGender: 'M',
      beforeDistrict: 'Sample Town Central / Demo District 5',
      afterAge: '30–59',
      afterGender: 'M',
      afterGeo: 'Sample State (District Generalized)',
      clinical: 'Type 2 Diabetes; HbA1c 7.9%',
      groupSize: 5
    }
  ]
};

export const FHIR_BUNDLE_DEMO = {
  disclaimer:
    'Illustrative fictional FHIR R4 Bundle showing synchronized reference remapping from raw IDs to deterministic PSN- tokens.',
  patientPsn: 'PSN-F8H2K9',
  nodes: [
    {
      resourceType: 'Bundle',
      rawRef: 'bundle-demo-001',
      cleanRef: 'bundle-demo-001 (type: collection)',
      role: 'Top-level FHIR R4 wrapper containing normalized entries'
    },
    {
      resourceType: 'Patient',
      rawRef: 'Patient/hospA-99104',
      cleanRef: 'Patient/PSN-F8H2K9',
      role: 'Identifiers masked, birthDate shifted consistently (+42d), HTML narrative text.div scrubbed'
    },
    {
      resourceType: 'Encounter',
      rawRef: 'Encounter/enc-778 -> subject: Patient/hospA-99104',
      cleanRef: 'Encounter/PSN-F8H2K9-E1 -> subject: Patient/PSN-F8H2K9',
      role: 'Period start/end shifted by exact same +42d offset (LOS preserved)'
    },
    {
      resourceType: 'Observation',
      rawRef: 'Observation/obs-441 -> subject: Patient/hospA-99104',
      cleanRef: 'Observation/PSN-F8H2K9-O1 -> subject: Patient/PSN-F8H2K9',
      role: 'LOINC code + numeric result (HbA1c 7.2%) 100% preserved; effectiveDateTime shifted +42d'
    },
    {
      resourceType: 'DocumentReference',
      rawRef: 'DocumentReference/doc-12 -> attachment.data (Base64 PII)',
      cleanRef: 'DocumentReference/PSN-F8H2K9-D1 -> attachment.data (Decoded -> Scrubbed -> Re-encoded)',
      role: 'Text Base64 payload scrubbed cleanly; subject pointer matches Patient/PSN-F8H2K9'
    }
  ]
};
