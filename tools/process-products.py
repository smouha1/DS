#!/usr/bin/env python3
"""Deterministic Talabat Product Catalog Processor (v1.0).

Implements the full Talabat Products Processing contract:
- Default 3-column profile (NO Image URL): Product Name, Sku, Barcode
- Optional 4-column profile (--with-image-url) using GTIN-14 URL-only normalization
- Standalone mode (single file) or incremental merge mode (multiple files in upload order)
- Preserves leading zeros, exact text, and original barcode separators on unmerged rows
- Union-Find connected-component merging for shared/transitive barcodes
- Strict pre-export validation & zero partial-export policy
- Post-write read-back verification for JSON/CSV equality & UTF-8 integrity
"""

import argparse
import csv
import json
import os
import re
import sys
from typing import Dict, List, Optional, Sequence, Tuple

INVISIBLE_RE = re.compile(r"[\u200B-\u200F\u202A-\u202E\uFEFF]")
MULTI_SPACE_RE = re.compile(r" +")
SEP_RE = re.compile(r"[,;|\r\n\t]+")

NAME_ALIASES = [
    "product name", "product_name", "name", "title",
    "item name", "display name", "product title",
]
SKU_ALIASES = [
    "sku", "sku_id", "product_sku", "product sku",
    "product code", "sku code", "item sku", "internal sku",
]
BARCODE_ALIASES = [
    "barcode", "barcodes", "ean", "gtin", "ean13", "gtin14", "upc",
]


def clean_name(raw: Optional[str]) -> str:
    if raw is None:
        return ""
    s = INVISIBLE_RE.sub("", str(raw)).strip()
    return MULTI_SPACE_RE.sub(" ", s)


def clean_id(raw: Optional[str]) -> str:
    if raw is None:
        return ""
    return INVISIBLE_RE.sub("", str(raw)).strip()


def tokenize_barcodes(raw: str) -> List[str]:
    tokens: List[str] = []
    seen = set()
    for part in SEP_RE.split(raw):
        if not part:
            continue
        if part not in seen:
            seen.add(part)
            tokens.append(part)
    return tokens


def build_image_url(primary_barcode: str) -> str:
    url_bc = primary_barcode[1:] if (len(primary_barcode) == 14 and primary_barcode.startswith("0")) else primary_barcode
    return f"https://talabat.dhmedia.io/image/darkstores-eg/EGY_{url_bc}.JPG"


def map_columns(header: Sequence[str], src_path: str) -> Tuple[int, int, int]:
    norm = [clean_name(h).lower() for h in header]

    def find_col(aliases: List[str], label: str) -> int:
        matches = [i for i, h in enumerate(norm) if h in aliases]
        if len(matches) == 1:
            return matches[0]
        if len(matches) == 0:
            raise ValueError(f"[{src_path}] Missing required column for '{label}'. Header: {list(header)}")
        raise ValueError(f"[{src_path}] Ambiguous columns for '{label}': {[header[i] for i in matches]}")

    return (
        find_col(NAME_ALIASES, "Product Name"),
        find_col(SKU_ALIASES, "Sku"),
        find_col(BARCODE_ALIASES, "Barcode"),
    )


def read_input_file(path: str) -> List[Tuple[str, str, str]]:
    ext = os.path.splitext(path)[1].lower()
    records: List[Tuple[str, str, str]] = []
    if ext == ".csv":
        with open(path, "r", encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f)
            try:
                header = next(reader)
            except StopIteration:
                raise ValueError(f"[{path}] Empty CSV file (no header)")
            name_i, sku_i, bc_i = map_columns(header, path)
            for row_num, row in enumerate(reader, start=2):
                n = clean_name(row[name_i] if name_i < len(row) else "")
                s = clean_id(row[sku_i] if sku_i < len(row) else "")
                b = clean_id(row[bc_i] if bc_i < len(row) else "")
                records.append((n, s, b))
    elif ext == ".json":
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, list):
            raise ValueError(f"[{path}] JSON root must be an array")
        for row in data:
            if not isinstance(row, list) or len(row) < 3:
                raise ValueError(f"[{path}] JSON row must be an array of at least 3 strings")
            records.append((clean_name(row[0]), clean_id(row[1]), clean_id(row[2])))
    else:
        raise ValueError(f"[{path}] Unsupported format '{ext}'. Supported: .csv, .json")
    return records


class UnionFind:
    def __init__(self, n: int) -> None:
        self.parent = list(range(n))

    def find(self, x: int) -> int:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return
        # Always keep the earliest accepted index as root
        if ra < rb:
            self.parent[rb] = ra
        else:
            self.parent[ra] = rb


def process_files(input_paths: List[str], with_image_url: bool = False) -> Tuple[List[List[str]], Dict[str, object]]:
    input_rows_total = 0
    empty_rows = 0
    exact_dups = 0
    seen_exact = set()
    kept_records: List[Tuple[str, str, str, List[str]]] = []

    for src in input_paths:
        rows = read_input_file(src)
        input_rows_total += len(rows)
        for idx, (n, s, b) in enumerate(rows, start=2):
            if not n and not s and not b:
                empty_rows += 1
                continue
            if not n or not s or not b:
                missing = [k for k, v in [("Product Name", n), ("Sku", s), ("Barcode", b)] if not v]
                raise ValueError(f"[{src}] Row {idx}: missing required field(s): {', '.join(missing)}")
            tokens = tokenize_barcodes(b)
            if not tokens:
                raise ValueError(f"[{src}] Row {idx}: no valid barcode token found in '{b}'")
            for tok in tokens:
                if not tok.isdigit():
                    raise ValueError(f"[{src}] Row {idx}: non-digit invalid barcode token '{tok}'")
            key = (n, s, b)
            if key in seen_exact:
                exact_dups += 1
                continue
            seen_exact.add(key)
            kept_records.append((n, s, b, tokens))

    # Union-Find connected components by shared barcode token
    uf = UnionFind(len(kept_records))
    bc_owner: Dict[str, int] = {}
    for i, (_n, _s, _b, tokens) in enumerate(kept_records):
        for tok in tokens:
            if tok in bc_owner:
                uf.union(bc_owner[tok], i)
            else:
                bc_owner[tok] = i

    groups: Dict[int, List[int]] = {}
    for i in range(len(kept_records)):
        root = uf.find(i)
        groups.setdefault(root, []).append(i)

    final_rows: List[List[str]] = []
    merged_records = 0
    multi_bc_count = 0
    seen_final_bcs = set()

    for root in sorted(groups.keys()):
        idxs = groups[root]
        if len(idxs) > 1:
            merged_records += len(idxs) - 1
        base_n, base_s, base_b, base_tokens = kept_records[idxs[0]]
        union_tokens = list(base_tokens)
        union_set = set(union_tokens)
        added_new = False
        for j in idxs[1:]:
            for tok in kept_records[j][3]:
                if tok not in union_set:
                    union_set.add(tok)
                    union_tokens.append(tok)
                    added_new = True
        final_bc = ",".join(union_tokens) if added_new else base_b
        if len(union_tokens) > 1:
            multi_bc_count += 1
        for tok in union_tokens:
            if tok in seen_final_bcs:
                raise RuntimeError(f"Duplicate barcode token '{tok}' remained after merge")
            seen_final_bcs.add(tok)
        row = [base_n, base_s, final_bc]
        if with_image_url:
            url = build_image_url(union_tokens[0])
            assert url.startswith("https://talabat.dhmedia.io/image/darkstores-eg/EGY_") and url.endswith(".JPG")
            row.append(url)
        final_rows.append(row)

    stats: Dict[str, object] = {
        "input_files": len(input_paths),
        "input_records_read": input_rows_total,
        "empty_rows_removed": empty_rows,
        "exact_duplicates_removed": exact_dups,
        "merged_shared_barcode_records": merged_records,
        "multi_barcode_products": multi_bc_count,
        "final_product_count": len(final_rows),
        "profile": "4 columns — Image URL enabled" if with_image_url else "3 columns — NO Image URL",
    }
    return final_rows, stats


def export_and_verify(
    rows: List[List[str]],
    json_out: Optional[str],
    csv_out: Optional[str],
    with_image_url: bool,
) -> None:
    expected_cols = 4 if with_image_url else 3
    header = ["Product Name", "Sku", "Barcode"] + (["Image URL"] if with_image_url else [])

    for r in rows:
        if len(r) != expected_cols or any(not isinstance(v, str) or not v.strip() for v in r):
            raise RuntimeError("Pre-export validation failed: invalid row shape or empty required field")

    if json_out:
        os.makedirs(os.path.dirname(os.path.abspath(json_out)), exist_ok=True)
        with open(json_out, "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)
            f.write("\n")
        # Read-back verification
        with open(json_out, "r", encoding="utf-8") as f:
            re_json = json.load(f)
        assert isinstance(re_json, list) and len(re_json) == len(rows), "JSON read-back count mismatch"
        assert re_json == rows, "JSON read-back content mismatch"

    if csv_out:
        os.makedirs(os.path.dirname(os.path.abspath(csv_out)), exist_ok=True)
        with open(csv_out, "w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(header)
            writer.writerows(rows)
        # Read-back verification
        with open(csv_out, "r", encoding="utf-8", newline="") as f:
            re_csv = list(csv.reader(f))
        assert re_csv[0] == header, "CSV header mismatch"
        assert re_csv[1:] == rows, "CSV read-back content mismatch"


def main() -> None:
    parser = argparse.ArgumentParser(description="Deterministic Talabat Product Catalog Processor")
    parser.add_argument("inputs", nargs="+", help="Input CSV/JSON file(s) in upload order")
    parser.add_argument("--json-out", default=None, help="Output path for products.json")
    parser.add_argument("--csv-out", default=None, help="Output path for products.csv")
    parser.add_argument("--with-image-url", action="store_true", help="Include 4th Image URL column")
    args = parser.parse_args()

    rows, stats = process_files(args.inputs, with_image_url=args.with_image_url)
    export_and_verify(rows, args.json_out, args.csv_out, with_image_url=args.with_image_url)
    stats["status"] = "SUCCESS"
    stats["validation"] = "PASS (read-back verified)"
    stats["outputs"] = [p for p in (args.json_out, args.csv_out) if p]
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
