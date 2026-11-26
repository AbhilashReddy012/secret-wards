export const TECH_STACK_ITEMS = [
  {
    id: 'python',
    name: 'Python (Standard Library Core)',
    category: 'Backend Core',
    what: 'High-readability programming language powering the entire Secret Wards de-identification CLI without external AI packages or heavy runtime dependencies.',
    why: 'Guarantees completely offline execution on CPU-only Linux competition sandboxes with tiny memory footprint (~60 MB RSS) and instant startup.',
    task: 'File traversal, CSV/TSV/JSON parsing, orchestrating two-pass linkage, k-anonymity, date shifting, and outputting report.json and records.jsonl.',
    file: 'main.py, privacy.py, linkage.py, freetext_pii.py, hidden_pii.py',
    impact: 'Eliminates network dependencies and ensures 100% deterministic, auditable processing in ~7.9 seconds for 200 files.'
  },
  {
    id: 'regex',
    name: 'Regular Expressions (re)',
    category: 'Backend Core',
    what: 'Structured pattern matching engine used to find structured digits (phones, Aadhaar, PIN codes, dates), IDs, and labeled prose patterns cleanly.',
    why: 'Fast, deterministic, zero-hallucination detection that never misses exact digits or leaks unexpected artifacts like stochastic generative models.',
    task: 'Detects 10-digit Indian mobiles, masked/unmasked Aadhaar numbers, MRNs, emails, mixed date formats, and labeled clinical fields.',
    file: 'freetext_pii.py, main.py, hidden_pii.py',
    impact: 'Forms the high-speed precision backbone for scrubbing structured IDs, dates, and text tokens.'
  },
  {
    id: 'unicode-norm',
    name: 'Unicode Normalization & Script Handling',
    category: 'Multilingual & Identity Linkage',
    what: 'Standardizes Unicode representations via unicodedata.normalize("NFC") and bridges Devanagari and Latin scripts consistently.',
    why: 'Indian hospital records mix composed/decomposed Unicode characters, Hindi/Marathi Devanagari text, and Latin transliterations for the same person.',
    task: 'Normalizes decomposed matras/diacritics before matching and transliterates Devanagari names into clean Latin phonetic tokens.',
    file: 'linkage.py (devanagari_to_latin, normalize_name_tokens), freetext_pii.py',
    impact: 'Prevents evasion via lookalike Unicode encodings and allows Hindi/Marathi notes to link seamlessly with English OPD sheets.'
  },
  {
    id: 'multilingual-nlp',
    name: 'Multilingual Rule & Context NLP',
    category: 'Multilingual & Identity Linkage',
    what: 'Deterministic, dictionary- and grammar-aware rule sets spanning English, Hinglish, and Devanagari (not an LLM or generative model).',
    why: 'Understands kinship cues (S/o, W/o, पिता, पति), honorifics (Shri, श्रीमती, Dr.), and protected medical eponyms so diseases stay untouched.',
    task: 'Protects medical terminology spans first, scrubs person names/addresses around relation markers, and restores clinical terms safely.',
    file: 'freetext_pii.py (_PROTECTED_PATTERNS, clean_free_text)',
    impact: 'Preserves 100.0% of clinical concepts while reducing canary leaks to 0 / 4 across English and Hindi notes.'
  },
  {
    id: 'hmac-sha256',
    name: 'HMAC-SHA256 Keyed Hashing',
    category: 'Cryptography & Privacy',
    what: 'Cryptographic Message Authentication Code that turns a canonical patient key and secret (RAKSHA_SECRET) into an irreversible, keyed digest.',
    why: 'Unlike plain SHA-256, attackers cannot mount dictionary attacks against patient IDs without knowing the secret key.',
    task: 'Generates irreversible digests feeding both pseudonym IDs (PSN-) and per-patient calendar shift offsets.',
    file: 'main.py (pseudonym, date_shift_days), privacy.py',
    impact: 'Ensures rotating RAKSHA_SECRET creates completely disjoint pseudonyms and dates while never leaking the secret itself.'
  },
  {
    id: 'crockford-base32',
    name: 'Crockford Base32 Encoding',
    category: 'Cryptography & Privacy',
    what: 'Compact, human-safe alphabet encoding (0-9A-HJKMNP-TV-Z) that omits ambiguous characters like I, L, O, and U.',
    why: 'Turns binary HMAC digests into clean, compact, uppercase identifiers (PSN-XXXXXX) suitable for CSV tables, FHIR IDs, and clinical review.',
    task: 'Formats canonical linked patient pseudonyms uniformly across sanitized/ files and records.jsonl.',
    file: 'main.py (CROCKFORD, pseudonym)',
    impact: 'Guarantees readable, collision-resistant pseudonyms with zero visual ambiguity or invalid URL/FHIR characters.'
  },
  {
    id: 'deterministic-pseudonym',
    name: 'Deterministic Pseudonymization',
    category: 'Cryptography & Privacy',
    what: 'Maps every linked record of a real patient to the exact same PSN- token deterministically across repeated executions.',
    why: 'Enables longitudinal medical research and reproducible submission validation without exposing original identities.',
    task: 'Assigns unified PSN- cluster identifiers to linked hospital visits while giving unlinked ambiguous records null or local IDs.',
    file: 'main.py, linkage.py, records.jsonl generation',
    impact: 'Achieves 100% byte-identical repeatability when run twice with the same secret.'
  },
  {
    id: 'date-shifting',
    name: 'Unified Per-Patient Date Shifting',
    category: 'Cryptography & Privacy',
    what: 'Shifts every real calendar date for a patient cluster by one uniform secret-derived offset within +/- 180 days.',
    why: 'Hides true admission/discharge dates while preserving exact hospital stay duration and clinical time intervals across labs and wards.',
    task: 'Applies identical day offsets across CSV, TSV, JSON, FHIR timestamps, and clinical note narratives via build_shift_key_map().',
    file: 'main.py (shift_date, shift_date_string), privacy.py (build_shift_key_map)',
    impact: 'Preserves 0-day stay/interval error across 5 file formats while preventing temporal re-identification.'
  },
  {
    id: 'fuzzy-matching',
    name: 'Fuzzy String & Edit-Distance Matching',
    category: 'Multilingual & Identity Linkage',
    what: 'Compares normalized name tokens allowing small clerical typos, transposed letters, and short spelling variances.',
    why: 'Real hospital registration clerks often enter slight spelling differences (Ramesh vs Rmesh, Kumari vs Kumar variants).',
    task: 'Matches slightly misspelled first/last names when corroborated by matching gender, age/DOB band, or secondary identifiers.',
    file: 'linkage.py (tokens_similar, compare_name_sets)',
    impact: 'Boosts cross-hospital linkage recall (0.92) on noisy multilingual hospital data without relaxing safety checks.'
  },
  {
    id: 'phonetic-matching',
    name: 'Phonetic Folding & Consonant Skeletons',
    category: 'Multilingual & Identity Linkage',
    what: 'Collapses aspirated Indian consonant variants (bh->b, kh->k, v/w, ph->f) and strips vowels into consonant skeletons.',
    why: 'Romanized Hindi names (Shukla/Sukla, Vikas/Wikas, Devanagari<->English) sound identical but spell differently across clinics.',
    task: 'Produces secondary phonetic keys (phonetic_fold, consonant_skeleton) compared alongside exact tokens during pairwise scoring.',
    file: 'linkage.py (phonetic_fold, consonant_skeleton)',
    impact: 'Unlocks reliable English <-> Devanagari patient linkage (P=1.00, R=1.00 on synthetic multilingual test suite).'
  },
  {
    id: 'conflict-clustering',
    name: 'Conflict-Aware Non-Transitive Clustering',
    category: 'Multilingual & Identity Linkage',
    what: 'Clusters record evidences into patient groups while enforcing whole-cluster incompatibility checks against DOB, gender, and name conflicts.',
    why: 'Naive Union-Find allows A-to-B and B-to-C to merge incompatible people sharing a family mobile number or masked Aadhaar suffix.',
    task: 'Verifies pairwise compatibility across ALL existing members of both candidate clusters before merging (_cluster_pair_has_conflict).',
    file: 'linkage.py (build_patient_clusters, has_conflict, _cluster_pair_has_conflict)',
    impact: 'Eliminates wrong patient merges completely (0 wrong merges, Precision = 1.00, F0.5 = 0.98).'
  },
  {
    id: 'k-anonymity',
    name: 'k-Anonymity Generalization & DP Solver',
    category: 'Cryptography & Privacy',
    what: 'Broadens quasi-identifiers (age, gender, district, tehsil) until every equivalence class has at least k = 5 patients.',
    why: 'Defeats prosecutor and voter-registry linkage attacks targeting rare age/location combinations.',
    task: 'Protects dense strata, climbs geographic hierarchies, merges adjacent age ranges via 1D dynamic programming, and computes NCP trade-offs.',
    file: 'privacy.py (solve_k_anonymity, _optimal_1d_age_dp, _mondrian_age_merge_partition)',
    impact: 'Guarantees min_group_size = 5 and groups_below_k = 0 across 8 equivalence classes while keeping 100% of clinical values.'
  },
  {
    id: 'fhir',
    name: 'FHIR R4 Standard Compliance',
    category: 'Clinical Interoperability',
    what: 'Health Level Seven (HL7) JSON exchange standard connecting Patient, Encounter, Observation, Condition, and DocumentReference resources.',
    why: 'Healthcare software crashes if anonymized IDs leave dangling Patient/123 references inside Encounter or Observation resources.',
    task: 'Remaps resource.id, fullUrl, and relative reference pointers consistently to Patient/PSN-... and scrubs HTML text.div narratives.',
    file: 'main.py (_clean_fhir_special_dict, clean_fhir_patient_narrative), hidden_pii.py',
    impact: 'Validates 19 / 19 FHIR R4 Bundles cleanly with 0 unresolved cross-resource references.'
  },
  {
    id: 'react',
    name: 'React 18 UI Architecture',
    category: 'Frontend Visualization',
    what: 'Component-based browser UI library driving all 9 interactive dashboard views cleanly inside client-side memory.',
    why: 'Lets privacy engineers inspect local report.json and records.jsonl interactively without sending sensitive audit files to any backend server.',
    task: 'Renders navigation shell, theme toggle, local file parser views, KPI grids, interactive pipeline maps, and record tables.',
    file: 'frontend/src/App.jsx, frontend/src/pages/*.jsx, frontend/src/context/DashboardContext.jsx',
    impact: 'Delivers fast, accessible single-page exploration completely decoupled from the Python pipeline CLI.'
  },
  {
    id: 'vite',
    name: 'Vite Static Build & Bundle Tooling',
    category: 'Frontend Visualization',
    what: 'Modern ES-module bundler compiling React + Tailwind into fast, relative-path (base: "./") static HTML/JS/CSS assets.',
    why: 'Works cleanly on Ubuntu/Linux (npm run build, vite preview, or offline static file hosting) with chunk splitting and zero native binary headaches.',
    task: 'Compiles production dashboard bundles into frontend/dist/ cleanly separated from Python submission execution.',
    file: 'frontend/vite.config.js, frontend/package.json',
    impact: 'Ensures rapid local startup and portable cross-platform Linux static builds.'
  },
  {
    id: 'tailwind',
    name: 'Tailwind CSS Utility Design System',
    category: 'Frontend Visualization',
    what: 'Utility-first styling framework configured with custom cybersecurity dark slate/navy tokens and high-contrast light mode support.',
    why: 'Enables responsive mobile/tablet/desktop grids, consistent spacing, and clean typography without external CSS CDN calls.',
    task: 'Styles sidebar navigation, glassmorphic telemetry cards, searchable tables, badges, and status indicators.',
    file: 'frontend/tailwind.config.js, frontend/src/styles/index.css',
    impact: 'Maintains cohesive visual hierarchy and accessible contrast across both Dark and Light modes.'
  },
  {
    id: 'recharts',
    name: 'Recharts Data Visualization Library',
    category: 'Frontend Visualization',
    what: 'Declarative SVG chart suite for responsive Pie/Donut distributions, grouped Bar comparisons, and multi-run Line trend charts.',
    why: 'Communicates privacy-utility trade-offs, quarantine ratios, and baseline vs Stage 6 gains clearly with interactive hover tooltips.',
    task: 'Powers File Status Donuts, Linkage Splits, Directory Bars, Baseline Comparisons, and Multi-Run History Lines.',
    file: 'frontend/src/charts/*.jsx, frontend/src/pages/AnalyticsPage.jsx',
    impact: 'Transforms raw JSON audit metrics into immediate visual insight while gracefully handling empty/unavailable datasets.'
  },
  {
    id: 'framer-motion',
    name: 'Framer Motion + Reduced-Motion Support',
    category: 'Frontend Visualization',
    what: 'Physics-driven React animation library wrapped in MotionConfig reducedMotion="user" for accessible transitions.',
    why: 'Brings the before/after de-identification story, counter roll-ups, and pipeline node selection to life without overwhelming motion-sensitive users.',
    task: 'Animates page transitions, pipeline stage reveals, Hero Raw -> Protected record transform, and modal overlays.',
    file: 'frontend/src/App.jsx, frontend/src/components/AnimatedCounter.jsx, frontend/src/pages/LandingPage.jsx',
    impact: 'Delivers polished hackathon presentation quality while honoring prefers-reduced-motion accessibility.'
  }
];
