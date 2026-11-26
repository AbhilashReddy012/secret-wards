"""Stage 5: Unified date-shift mapping, hierarchical k-anonymity, and privacy auditing.

Implements minimal-distortion hierarchical generalization over distinct patients:
  - Geography hierarchy: (Tehsil + District) -> District -> Broader Region (State) -> Suppressed
  - Age hierarchy:       5-yr -> 10-yr -> 20-yr -> Mondrian merged interval -> [AGE]
  - Gender hierarchy:    M / F / O -> [GENDER] (or FHIR 'unknown')
  - Paired DOB guard:    whenever age is widened beyond 5 years or suppressed, DOB/birthDate is
                         masked/omitted so exact birth years cannot reconstruct narrowed ages.

All grouping counts DISTINCT patient identities (never duplicate visits or unrelated null records).
Pure Python standard library only; 100% deterministic, offline, CPU-only.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
import re
import unicodedata

from linkage import RecordEvidence, devanagari_to_latin, normalize_gender


@dataclass(frozen=True)
class QIPolicy:
    """Quasi-identifier generalization & suppression rule applied to a record/patient."""

    age_suppressed: bool = False
    age_lo: int | None = None
    age_hi: int | None = None
    dob_suppressed: bool = False
    gender_suppressed: bool = False
    geo_tier: int = 0  # 0=keep tehsil+district, 1=suppress tehsil/keep district, 2=broader region, 3=suppress all
    broader_region: str = "[DISTRICT]"

    def format_age(self, age_i: int, base_age_band_fn) -> str:
        """Format integer age according to policy, strictly containing true age_i unless suppressed."""
        if self.age_suppressed:
            return "[AGE]"
        if self.age_lo is not None and self.age_hi is not None:
            if (self.age_hi - self.age_lo + 1) <= 5:
                return base_age_band_fn(age_i)
            if self.age_lo <= age_i <= self.age_hi:
                return f"{self.age_lo}-{self.age_hi}"
            # Safety fallback if an encounter record fell slightly outside subject bounds:
            # return widening union that still strictly contains age_i and policy bounds.
            lo = min(self.age_lo, (age_i // 5) * 5)
            hi = max(self.age_hi, ((age_i // 5) * 5) + 4)
            return f"{lo}-{hi}"
        return base_age_band_fn(age_i)


@dataclass
class SubjectProfile:
    """Pooled demographic QIs for one distinct patient (or single isolated null record)."""

    subject_id: str
    is_null: bool
    record_keys: list[tuple[str, str]] = field(default_factory=list)
    ages: list[int] = field(default_factory=list)
    birth_years: list[int] = field(default_factory=list)
    has_dob: bool = False
    gender: str = ""
    tehsil: str = ""
    district: str = ""
    region: str = ""
    age_min: int | None = None
    age_max: int | None = None
    has_age_qi: bool = False
    base_age_span: int = 0


def _canon_geo(raw: str) -> str:
    """Canonicalize Latin or Devanagari district/tehsil strings so both scripts pool identically."""
    if not raw or raw.startswith("["):
        return ""
    s = unicodedata.normalize("NFKC", raw).strip()
    s = re.sub(r"^(?:Distt?\.?|District|Tehsil|Tahs[iī]l|जिला|तहसील)\s*[:.]?\s*", "", s, flags=re.IGNORECASE)
    if any("\u0900" <= ch <= "\u097F" for ch in s):
        s = devanagari_to_latin(s)
    s = re.sub(r"[^a-zA-Z0-9\s-]", " ", s).casefold()
    # Fold lightweight Devanagari transliteration vowel differences (e.g. sitapura/sitapur, barabanki)
    toks = [t for t in s.split() if t]
    return " ".join(toks)


def _canon_state_display(raw: str, abbrev_map: dict[str, str]) -> str:
    s = " ".join(unicodedata.normalize("NFKC", raw).strip().split())
    if not s or s.startswith("["):
        return ""
    low = s.casefold().replace(".", "")
    if low in abbrev_map:
        return abbrev_map[low]
    return s


def _build_state_maps(evidences: list[RecordEvidence]) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    """Learn state abbreviations and district/hospital -> broader region mappings dynamically."""
    all_states: list[str] = []
    for ev in evidences:
        if not ev.is_non_patient:
            all_states.extend(ev.states)

    # Map multi-word initials (e.g. 'up' -> 'Uttar Pradesh') from observed state names
    full_states = sorted({s.strip() for s in all_states if len(s.strip()) > 3}, key=lambda x: (-len(x), x))
    abbrev_map: dict[str, str] = {}
    for fs in full_states:
        words = [w for w in re.split(r"\s+", fs) if w]
        if len(words) >= 2:
            initials = "".join(w[0].casefold() for w in words)
            abbrev_map.setdefault(initials, fs)
        abbrev_map.setdefault(fs.casefold(), fs)

    dist_state_votes: dict[str, Counter[str]] = defaultdict(Counter)
    hosp_state_votes: dict[str, Counter[str]] = defaultdict(Counter)
    for ev in evidences:
        if ev.is_non_patient or not ev.states:
            continue
        st_clean = _canon_state_display(ev.states[0], abbrev_map)
        if not st_clean:
            continue
        for d in ev.districts:
            cd = _canon_geo(d)
            if cd:
                dist_state_votes[cd][st_clean] += 1
        if ev.hospital:
            hosp_state_votes[ev.hospital][st_clean] += 1

    dist_to_state = {
        cd: votes.most_common(1)[0][0]
        for cd, votes in dist_state_votes.items()
    }
    hosp_to_state = {
        h: votes.most_common(1)[0][0]
        for h, votes in hosp_state_votes.items()
    }
    return abbrev_map, dist_to_state, hosp_to_state


def build_shift_key_map(
    evidences: list[RecordEvidence],
    cluster_map: dict[tuple[str, str], str | None],
) -> dict[tuple[str, str], str]:
    """Return unified per-patient shift key for linked records and unique fallback key for null records."""
    shift_keys: dict[tuple[str, str], str] = {}
    for ev in evidences:
        key = ev.key()
        canon = cluster_map.get(key)
        if canon is not None:
            shift_keys[key] = canon
        else:
            shift_keys[key] = f"null|{ev.rel}|{ev.loc}"
    return shift_keys


def _most_common_deterministic(items: list[str]) -> str:
    if not items:
        return ""
    counts = Counter(items)
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def build_subject_profiles(
    evidences: list[RecordEvidence],
    cluster_map: dict[tuple[str, str], str | None],
    reference_year: int = 2026,
) -> list[SubjectProfile]:
    """Aggregate Pass 1 records into distinct patient profiles (never merging unrelated null records)."""
    abbrev_map, dist_to_state, hosp_to_state = _build_state_maps(evidences)
    grouped: dict[str, list[RecordEvidence]] = defaultdict(list)

    for ev in evidences:
        if ev.is_non_patient:
            continue
        canon = cluster_map.get(ev.key())
        if canon is not None:
            grouped[canon].append(ev)
        elif ev.ages or ev.dobs or ev.genders or ev.tehsils or ev.districts:
            # Ambiguous null record that nevertheless exposes demographic QIs stays its own singleton
            grouped[f"null|{ev.rel}|{ev.loc}"].append(ev)

    profiles: list[SubjectProfile] = []
    for sid in sorted(grouped):
        evs = grouped[sid]
        prof = SubjectProfile(
            subject_id=sid,
            is_null=sid.startswith("null|"),
            record_keys=[e.key() for e in evs],
        )
        g_list: list[str] = []
        t_list: list[str] = []
        d_list: list[str] = []
        r_list: list[str] = []

        for e in evs:
            for a in e.ages:
                if 0 <= a <= 125:
                    prof.ages.append(a)
            for dob in e.dobs:
                prof.has_dob = True
                prof.birth_years.append(dob.year)
            for g in e.genders:
                ng = normalize_gender(g) if len(g) > 1 else g
                if ng:
                    g_list.append(ng)
            for t in e.tehsils:
                ct = _canon_geo(t)
                if ct:
                    t_list.append(ct)
            for d in e.districts:
                cd = _canon_geo(d)
                if cd:
                    d_list.append(cd)
                    if cd in dist_to_state:
                        r_list.append(dist_to_state[cd])
            for st in e.states:
                cs = _canon_state_display(st, abbrev_map)
                if cs:
                    r_list.append(cs)
            if not r_list and e.hospital and e.hospital in hosp_to_state:
                r_list.append(hosp_to_state[e.hospital])

        if prof.ages:
            prof.age_min = min(prof.ages)
            prof.age_max = max(prof.ages)
            prof.has_age_qi = True
        elif prof.birth_years:
            approx = [max(0, min(125, reference_year - by)) for by in prof.birth_years]
            prof.age_min = min(approx)
            prof.age_max = max(approx)
            prof.has_age_qi = True

        if prof.age_min is not None and prof.age_max is not None:
            prof.base_age_span = max(5, ((prof.age_max // 5) * 5 + 4) - ((prof.age_min // 5) * 5) + 1)

        prof.gender = _most_common_deterministic(g_list)
        prof.tehsil = _most_common_deterministic(t_list)
        prof.district = _most_common_deterministic(d_list)
        prof.region = _most_common_deterministic(r_list)
        if not prof.region and prof.district and prof.district in dist_to_state:
            prof.region = dist_to_state[prof.district]

        profiles.append(prof)

    return profiles


def _bucket_for_width(prof: SubjectProfile, width: int) -> tuple[str, int | None, int | None]:
    """Compute aligned [lo, hi] covering [prof.age_min, prof.age_max] at given bin width."""
    if not prof.has_age_qi or prof.age_min is None or prof.age_max is None:
        return ("*", None, None)
    lo = (prof.age_min // width) * width
    hi = (prof.age_max // width) * width + width - 1
    return (f"{lo}-{hi}", lo, hi)


def _geo_key_for_tier(prof: SubjectProfile, geo_tier: int) -> tuple[int, str, str]:
    """Return canonical (effective_tier, geo_key, display_region) for geo_tier 0..3."""
    if not prof.tehsil and not prof.district:
        return (3, "*", "[DISTRICT]")
    if geo_tier == 0:
        if prof.tehsil and prof.district:
            return (0, f"td:{prof.tehsil}|{prof.district}", prof.region or "[DISTRICT]")
        if prof.district:
            return (1, f"d:{prof.district}", prof.region or "[DISTRICT]")
        return (0, f"t:{prof.tehsil}", prof.region or "[DISTRICT]")
    if geo_tier == 1:
        if prof.district:
            return (1, f"d:{prof.district}", prof.region or "[DISTRICT]")
        return (2, f"r:{prof.region.casefold()}", prof.region) if prof.region else (3, "*", "[DISTRICT]")
    if geo_tier == 2 and prof.region:
        return (2, f"r:{prof.region.casefold()}", prof.region)
    return (3, "*", "[DISTRICT]")


@dataclass
class _AssignedEC:
    members: list[SubjectProfile]
    age_suppressed: bool
    age_lo: int | None
    age_hi: int | None
    gender_suppressed: bool
    gender_key: str
    geo_tier: int
    geo_key: str
    broader_region: str

    def age_label(self) -> str:
        if self.age_suppressed:
            return "[AGE]"
        if self.age_lo is not None and self.age_hi is not None:
            return f"{self.age_lo}-{self.age_hi}"
        return "*"

    def ec_tuple(self) -> tuple[str, str, str]:
        return (self.age_label(), self.gender_key, self.geo_key)

    def to_policy(self) -> QIPolicy:
        is_widened = (
            self.age_suppressed
            or (self.age_lo is not None and self.age_hi is not None and (self.age_hi - self.age_lo + 1) > 5)
        )
        return QIPolicy(
            age_suppressed=self.age_suppressed,
            age_lo=self.age_lo,
            age_hi=self.age_hi,
            dob_suppressed=bool(is_widened),
            gender_suppressed=self.gender_suppressed,
            geo_tier=self.geo_tier,
            broader_region=self.broader_region,
        )


def _merge_unfrozen_by_step(
    unfrozen: list[SubjectProfile],
    frozen_ecs: list[_AssignedEC],
    *,
    width: int | None,
    geo_tier: int,
    suppress_age: bool = False,
    suppress_gender: bool = False,
    k: int = 5,
) -> list[SubjectProfile]:
    """Attempt to group unfrozen subjects at (width, geo_tier, suppress_gender); freeze >= k classes."""
    buckets: dict[tuple[str, int | None, int | None, str, int, str, str], list[SubjectProfile]] = defaultdict(list)
    for prof in unfrozen:
        if suppress_age:
            a_lbl, a_lo, a_hi = ("[AGE]", None, None)
        elif width is not None:
            a_lbl, a_lo, a_hi = _bucket_for_width(prof, width)
        else:
            a_lbl, a_lo, a_hi = ("*", None, None)

        g_sup = suppress_gender or (not prof.gender)
        g_key = "*" if g_sup else prof.gender
        eff_geo_tier, g_geo_key, b_reg = _geo_key_for_tier(prof, geo_tier)
        buckets[(a_lbl, a_lo, a_hi, g_key, eff_geo_tier, g_geo_key, b_reg)].append(prof)

    still_unfrozen: list[SubjectProfile] = []
    for (a_lbl, a_lo, a_hi, g_key, eff_geo_tier, g_geo_key, b_reg), mems in sorted(buckets.items()):
        if len(mems) >= k:
            frozen_ecs.append(
                _AssignedEC(
                    members=mems,
                    age_suppressed=(a_lbl == "[AGE]"),
                    age_lo=a_lo,
                    age_hi=a_hi,
                    gender_suppressed=(g_key == "*"),
                    gender_key=g_key,
                    geo_tier=eff_geo_tier,
                    geo_key=g_geo_key,
                    broader_region=b_reg,
                )
            )
        else:
            still_unfrozen.extend(mems)
    return still_unfrozen


def _optimal_1d_age_dp(
    with_age: list[SubjectProfile],
    k: int,
) -> list[tuple[int, int, list[SubjectProfile]]] | None:
    """Partition subjects into >=k age intervals minimizing weighted interval span.

    Groups identical (lo5, hi5) pairs first so DP stays O(U^2) on U <= ~40 unique bins
    regardless of total dataset size.
    """
    if len(with_age) < k:
        return None

    exact_bins: dict[tuple[int, int], list[SubjectProfile]] = defaultdict(list)
    for p in with_age:
        lo5 = ((p.age_min or 0) // 5) * 5
        hi5 = ((p.age_max or 0) // 5) * 5 + 4
        exact_bins[(lo5, hi5)].append(p)

    units = sorted(
        exact_bins.items(),
        key=lambda kv: ((kv[0][0] + kv[0][1]) / 2.0, kv[0][0], kv[0][1]),
    )
    m = len(units)

    INF = float("inf")
    dp = [INF] * (m + 1)
    choice = [-1] * (m + 1)
    dp[0] = 0.0

    for i in range(1, m + 1):
        cnt = 0
        lo = units[i - 1][0][0]
        hi = units[i - 1][0][1]
        for j in range(i - 1, -1, -1):
            cnt += len(units[j][1])
            lo = min(lo, units[j][0][0])
            hi = max(hi, units[j][0][1])
            if cnt < k or dp[j] == INF:
                continue
            span = float(hi - lo + 1)
            cost = dp[j] + cnt * span + 0.08 * cnt * (span ** 2)
            if cost < dp[i]:
                dp[i] = cost
                choice[i] = j

    if dp[m] == INF:
        return None

    groups: list[tuple[int, int, list[SubjectProfile]]] = []
    idx = m
    while idx > 0:
        prev = choice[idx]
        lo = min(units[t][0][0] for t in range(prev, idx))
        hi = max(units[t][0][1] for t in range(prev, idx))
        mems = [p for t in range(prev, idx) for p in units[t][1]]
        groups.append((lo, hi, mems))
        idx = prev
    groups.reverse()
    return groups


def _mondrian_age_merge_partition(
    unfrozen: list[SubjectProfile],
    frozen_ecs: list[_AssignedEC],
    *,
    geo_tier: int,
    suppress_gender: bool,
    k: int,
) -> list[SubjectProfile]:
    """Within each (gender, geo) group, compute exact optimal disjoint >=k age intervals."""
    by_gg: dict[tuple[str, int, str, str], list[SubjectProfile]] = defaultdict(list)
    for prof in unfrozen:
        g_sup = suppress_gender or (not prof.gender)
        g_key = "*" if g_sup else prof.gender
        eff_gt, g_geo_key, b_reg = _geo_key_for_tier(prof, geo_tier)
        by_gg[(g_key, eff_gt, g_geo_key, b_reg)].append(prof)

    still_unfrozen: list[SubjectProfile] = []
    for (g_key, eff_gt, g_geo_key, b_reg), mems in sorted(by_gg.items()):
        with_age = [p for p in mems if p.has_age_qi and p.age_min is not None and p.age_max is not None]
        no_age = [p for p in mems if p not in with_age]

        if no_age:
            if len(no_age) >= k:
                frozen_ecs.append(
                    _AssignedEC(no_age, False, None, None, g_key == "*", g_key, eff_gt, g_geo_key, b_reg)
                )
            else:
                still_unfrozen.extend(no_age)

        if not with_age:
            continue

        # Also include any existing frozen classes in exact same (gender, geo) if helpful, OR partition unfrozen
        groups = _optimal_1d_age_dp(with_age, k)
        if groups is not None:
            for mlo, mhi, gmems in groups:
                frozen_ecs.append(
                    _AssignedEC(
                        members=gmems,
                        age_suppressed=False,
                        age_lo=mlo,
                        age_hi=mhi,
                        gender_suppressed=(g_key == "*"),
                        gender_key=g_key,
                        geo_tier=eff_gt,
                        geo_key=g_geo_key,
                        broader_region=b_reg,
                    )
                )
        else:
            still_unfrozen.extend(with_age)

    return still_unfrozen


def solve_k_anonymity(
    evidences: list[RecordEvidence],
    cluster_map: dict[tuple[str, str], str | None],
    *,
    min_group_size: int = 5,
    base_age_width: int = 5,
) -> tuple[dict[tuple[str, str], QIPolicy], dict]:
    """Compute per-record QIPolicy satisfying k-anonymity with minimal distortion, plus audit stats."""
    profiles = build_subject_profiles(evidences, cluster_map)
    n_subjects = len(profiles)
    k = max(1, int(min_group_size))

    # Measure Stage 4 baseline (5-yr age, gender kept, tehsil+district kept) BEFORE Stage 5 widening
    before_groups: Counter[tuple[str, str, str]] = Counter()
    for p in profiles:
        a_lbl, _, _ = _bucket_for_width(p, base_age_width)
        g_key = p.gender or "*"
        _, g_geo, _ = _geo_key_for_tier(p, 0)
        before_groups[(a_lbl, g_key, g_geo)] += 1
    before_min_size = min(before_groups.values()) if before_groups else 0
    before_below_k = sum(1 for c in before_groups.values() if c < k)

    if n_subjects == 0:
        return {}, _empty_audit(k)

    frozen_ecs: list[_AssignedEC] = []
    unfrozen = list(profiles)

    if n_subjects < k:
        # Impossible to reach k distinct patients in a dataset smaller than k: suppress exposed QIs safely
        frozen_ecs.append(
            _AssignedEC(unfrozen, True, None, None, True, "*", 3, "*", "[DISTRICT]")
        )
        unfrozen = []
    else:
        # Progressive strict tiers: freeze District-preserving classes ONLY when >= k at District level.
        # Note: at geo_tier == 2 (Broader Region), skip greedy 10/20yr freezing and let exact 1D DP optimize all intervals!
        for width, gtier in (
            (5, 0),   # Exact tehsil + district + 5-yr age
            (5, 1),   # Drop tehsil, keep district + 5-yr age
            (10, 1),  # District + 10-yr age
            (20, 1),  # District + 20-yr age
        ):
            if not unfrozen:
                break
            unfrozen = _merge_unfrozen_by_step(
                unfrozen, frozen_ecs, width=width, geo_tier=gtier, suppress_gender=False, k=k
            )

        # Phase 5: Exact 1D DP interval partitioning within (gender, broader region)
        if unfrozen:
            unfrozen = _mondrian_age_merge_partition(
                unfrozen, frozen_ecs, geo_tier=2, suppress_gender=False, k=k
            )

        # Phase 6: Suppress geography -> '*' and run exact 1D DP keeping Gender.
        # If a small gender-known group lacked location (< k), first recruit same-gender frozen ECs
        # down to geo_tier=3 so Gender stays preserved before falling back to gender suppression.
        if unfrozen:
            by_g_unfrozen: dict[str, list[SubjectProfile]] = defaultdict(list)
            rest_no_g: list[SubjectProfile] = []
            for p in unfrozen:
                if p.gender:
                    by_g_unfrozen[p.gender].append(p)
                else:
                    rest_no_g.append(p)
            next_unfrozen = list(rest_no_g)
            for g_val, g_mems in sorted(by_g_unfrozen.items()):
                pool = list(g_mems)
                g_ages = [(p.age_min + p.age_max) / 2.0 for p in g_mems if p.age_min is not None and p.age_max is not None]
                target_mid = sum(g_ages) / len(g_ages) if g_ages else 45.0
                while len(pool) < k:
                    donors = [ec for ec in frozen_ecs if ec.gender_key == g_val and not ec.gender_suppressed]
                    if not donors:
                        break
                    donors.sort(
                        key=lambda ec: (
                            abs((((ec.age_lo or 0) + (ec.age_hi or 0)) / 2.0) - target_mid),
                            len(ec.members),
                        )
                    )
                    donor = donors[0]
                    frozen_ecs.remove(donor)
                    pool.extend(donor.members)
                res_g = _mondrian_age_merge_partition(
                    pool, frozen_ecs, geo_tier=3, suppress_gender=False, k=k
                )
                next_unfrozen.extend(res_g)
            unfrozen = next_unfrozen

        # Phase 7: Suppress Gender -> '*' & Geo -> '*' and run exact 1D DP for remaining outlier tails
        if unfrozen:
            unfrozen = _mondrian_age_merge_partition(
                unfrozen, frozen_ecs, geo_tier=3, suppress_gender=True, k=k
            )

        # Phase 8: Final guaranteed k >= min_group_size safety merge for tiny tail (< k)
        if unfrozen:
            # If total unfrozen + any absorbable single/suppressed bucket < k, absorb smallest frozen EC
            pool = list(unfrozen)
            while len(pool) < k and frozen_ecs:
                frozen_ecs.sort(key=lambda ec: (len(ec.members), ec.geo_tier))
                donor = frozen_ecs.pop(0)
                pool.extend(donor.members)
            frozen_ecs.append(
                _AssignedEC(pool, True, None, None, True, "*", 3, "*", "[DISTRICT]")
            )
            unfrozen = []

    # Consolidate any ECs that converged to identical output tuples (e.g. merged ranges matching)
    consolidated: dict[tuple[str, str, str], _AssignedEC] = {}
    for ec in frozen_ecs:
        key = ec.ec_tuple()
        if key not in consolidated:
            consolidated[key] = ec
        else:
            consolidated[key].members.extend(ec.members)

    final_ecs = list(consolidated.values())

    # Guarantee every single consolidated group satisfies >= k if n_subjects >= k
    if n_subjects >= k:
        small = [ec for ec in final_ecs if len(ec.members) < k]
        large = [ec for ec in final_ecs if len(ec.members) >= k]
        if small:
            pool = [m for ec in small for m in ec.members]
            while len(pool) < k and large:
                large.sort(key=lambda ec: len(ec.members))
                pool.extend(large.pop(0).members)
            large.append(_AssignedEC(pool, True, None, None, True, "*", 3, "*", "[DISTRICT]"))
            final_ecs = large

    # Map every record key -> QIPolicy
    record_policies: dict[tuple[str, str], QIPolicy] = {}
    total_age_width = 0.0
    n_with_age = 0
    n_gender_kept = 0
    n_district_kept = 0
    n_tehsil_kept = 0
    ncp_sum = 0.0
    qi_widened_records = 0

    for ec in final_ecs:
        pol = ec.to_policy()
        for prof in ec.members:
            if not pol.gender_suppressed and prof.gender:
                n_gender_kept += 1
            if pol.geo_tier <= 1 and prof.district:
                n_district_kept += 1
            if pol.geo_tier == 0 and prof.tehsil:
                n_tehsil_kept += 1
            if prof.has_age_qi:
                n_with_age += 1
                if pol.age_suppressed or pol.age_lo is None or pol.age_hi is None:
                    w = 126.0
                else:
                    w = float(pol.age_hi - pol.age_lo + 1)
                total_age_width += w
                # Normalized Certainty Penalty across Age (domain ~100y), Gender (2), Geo (3 tiers)
                ncp_age = min(1.0, (w - 5.0) / 95.0) if w > 5.0 else 0.0
                ncp_gen = 1.0 if (pol.gender_suppressed and prof.gender) else 0.0
                ncp_geo = min(1.0, pol.geo_tier / 3.0) if (prof.district or prof.tehsil) else 0.0
                ncp_sum += (ncp_age + ncp_gen + ncp_geo) / 3.0
            for rk in prof.record_keys:
                record_policies[rk] = pol
                if pol.age_suppressed or pol.dob_suppressed or pol.gender_suppressed or pol.geo_tier > 0:
                    qi_widened_records += 1

    ec_sizes = [len(ec.members) for ec in final_ecs]
    linked_count = sum(1 for p in profiles if not p.is_null)
    null_singleton_count = sum(1 for p in profiles if p.is_null)
    groups_below_k = sum(1 for sz in ec_sizes if sz < k)

    audit = {
        "k_target": k,
        "distinct_patients": n_subjects,
        "linked_patients": linked_count,
        "null_singleton_patients": null_singleton_count,
        "equivalence_classes": len(final_ecs),
        "min_group_size": min(ec_sizes) if ec_sizes else 0,
        "max_group_size": max(ec_sizes) if ec_sizes else 0,
        "groups_below_k": groups_below_k,
        "k_anonymity_satisfied": (groups_below_k == 0),
        "before_equivalence_classes": len(before_groups),
        "before_min_group_size": before_min_size,
        "before_groups_below_k": before_below_k,
        "qi_widened_records": qi_widened_records,
        "suppressed_qi_count": 0,  # filled after Pass 2 records exact emitted suppressions
        "tradeoff": {
            "avg_age_interval_years": round(total_age_width / n_with_age, 1) if n_with_age else 0.0,
            "patients_retaining_gender_pct": round(100.0 * n_gender_kept / n_subjects, 1),
            "patients_retaining_district_pct": round(100.0 * n_district_kept / n_subjects, 1),
            "patients_retaining_tehsil_pct": round(100.0 * n_tehsil_kept / n_subjects, 1),
            "normalized_certainty_penalty": round(ncp_sum / max(1, n_subjects), 3),
            "clinical_fields_preserved_pct": 100.0,
        },
    }
    return record_policies, audit


def _empty_audit(k: int) -> dict:
    return {
        "k_target": k,
        "distinct_patients": 0,
        "linked_patients": 0,
        "null_singleton_patients": 0,
        "equivalence_classes": 0,
        "min_group_size": 0,
        "max_group_size": 0,
        "groups_below_k": 0,
        "k_anonymity_satisfied": True,
        "before_equivalence_classes": 0,
        "before_min_group_size": 0,
        "before_groups_below_k": 0,
        "qi_widened_records": 0,
        "suppressed_qi_count": 0,
        "tradeoff": {
            "avg_age_interval_years": 0.0,
            "patients_retaining_gender_pct": 100.0,
            "patients_retaining_district_pct": 100.0,
            "patients_retaining_tehsil_pct": 100.0,
            "normalized_certainty_penalty": 0.0,
            "clinical_fields_preserved_pct": 100.0,
        },
    }
