"""Read-only corpus inventory and PDF text-layer extraction; never OCR or train.

Requires pypdf. The output directory must not already exist. Original files are
only opened for reading; generated private artifacts are locally Git-ignored.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(4 * 1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def write_json(path: Path, value) -> None:
    with path.open("x", encoding="utf-8", newline="\n") as target:
        json.dump(value, target, ensure_ascii=False, indent=2)
        target.write("\n")


def project_number(name: str) -> int:
    match = re.match(r"\d+", name)
    return int(match.group()) if match else 0


def regular_files(project: Path):
    """Do not follow junctions/symlinks outside a selected project directory."""
    for parent, directories, names in os.walk(project, followlinks=False):
        directories[:] = sorted(name for name in directories
            if not (Path(parent) / name).is_symlink()
            and not (hasattr(Path, "is_junction") and (Path(parent) / name).is_junction()))
        for name in sorted(names):
            path = Path(parent) / name
            if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(project):
                yield path


def extract_pdf(source: Path, target: Path, metadata: dict) -> dict:
    from pypdf import PdfReader

    result = {"method": "pypdf text layer, no OCR", "status": "failed", "pages": [],
              "warnings": [], "pageCount": 0, "nonWhitespaceCharacters": 0,
              "textFile": None, "sourceSha256": metadata["sha256"]}
    try:
        reader = PdfReader(source, strict=False)
        if reader.is_encrypted:
            result["status"] = "encrypted_manual_review_required"
            result["warnings"].append("PDF 有加密标记；未尝试密码或解密。")
            return result
        result["pageCount"] = len(reader.pages)
        with target.open("x", encoding="utf-8", newline="\n") as text_file:
            for index, page in enumerate(reader.pages, 1):
                error = None
                try:
                    text = page.extract_text() or ""
                except Exception as exc:
                    text = ""
                    error = type(exc).__name__ + ": " + str(exc)
                count = len(re.sub(r"\s", "", text))
                warnings = []
                if error:
                    warnings.append("文字层提取失败，需人工核对或 OCR。")
                elif count == 0:
                    warnings.append("未提取到文字：可能为扫描页、图片或真正空白页；需人工判定，未执行 OCR。")
                elif count < 40:
                    warnings.append("文字较少，可能是封面、图片页或部分文字层；需人工核对。")
                result["pages"].append({"page": index, "characters": len(text),
                    "nonWhitespaceCharacters": count, "warnings": warnings, "error": error})
                result["nonWhitespaceCharacters"] += count
                text_file.write(f"【PDF第 {index} 页 / 共 {result['pageCount']} 页】\n")
                text_file.write(text)
                text_file.write("\n\n")
        result["textFile"] = "text/" + target.name
        empty = sum(p["nonWhitespaceCharacters"] == 0 for p in result["pages"])
        sparse = sum(0 < p["nonWhitespaceCharacters"] < 40 for p in result["pages"])
        failed = sum(p["error"] is not None for p in result["pages"])
        result.update(emptyTextPages=empty, sparseTextPages=sparse, failedPages=failed)
        result["textImportAssessment"] = "no_body_text_do_not_import" if not result["nonWhitespaceCharacters"] else "manual_check_before_import"
        result["status"] = "needs_ocr_or_manual_review" if empty or failed else "text_extracted_requires_review"
        result["warnings"].append("文字层提取不代表原报告完整读取：表格、图、脚注和阅读顺序仍需对照 PDF。")
        if empty:
            result["warnings"].append(f"{empty} 页无可提取文字，未猜测或补写。")
        if sparse:
            result["warnings"].append(f"{sparse} 页文字较少，需核对封面/图表/扫描混排。")
    except Exception as exc:
        result["warnings"].append(type(exc).__name__ + ": " + str(exc))
    return result


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="Source directory, read only")
    parser.add_argument("--output", required=True, help="New output directory; cannot exist")
    parser.add_argument("--directory-pattern", default=r"^\d+、", help="Regex selecting project directories")
    parser.add_argument("--report-pattern", default=r"可行性研|可研", help="Regex identifying report filenames")
    parser.add_argument("--record-pattern", default=r"备案", help="Regex identifying filing documents")
    args = parser.parse_args(argv)
    source = Path(args.input).resolve(strict=True)
    output = Path(args.output).resolve()
    if not source.is_dir():
        parser.error("input must be a directory")
    if output.exists():
        parser.error("output already exists; choose a new directory, nothing was overwritten")
    if output == source or source in output.parents:
        parser.error("output cannot be inside the source directory")
    directory_re, report_re, record_re = [re.compile(x, re.I) for x in
        (args.directory_pattern, args.report_pattern, args.record_pattern)]
    projects = sorted([x for x in source.iterdir() if x.is_dir() and not x.is_symlink()
                       and not (hasattr(Path, "is_junction") and x.is_junction()) and directory_re.search(x.name)],
                      key=lambda x: (project_number(x.name), x.name))
    if not projects:
        parser.error("no project directories matched")
    output.mkdir(parents=True, exist_ok=False)
    (output / "text").mkdir()
    (output / ".gitignore").write_text("*\n", encoding="utf-8")
    manifest = {"schemaVersion": "report-corpus-inventory-v1", "createdAt": datetime.now(timezone.utc).isoformat(),
        "sourceRoot": str(source), "scope": {"directoryPattern": args.directory_pattern,
        "reportPattern": args.report_pattern, "recordPattern": args.record_pattern},
        "originalsReadOnly": True, "ocrExecuted": False, "trainingStarted": False,
        "automaticApproval": False, "projects": [], "files": [], "errors": []}
    by_hash = defaultdict(list)
    for project in projects:
        entry = {"number": project_number(project.name), "directory": project.name, "files": [],
                 "versionConclusion": "File names are hints only; no automatic designation of final/approved version."}
        manifest["projects"].append(entry)
        for path in regular_files(project):
            try:
                stat = path.stat()
                role = "filing" if record_re.search(path.name) else "report" if report_re.search(path.name) else "other_attachment"
                record = {"projectNumber": entry["number"], "projectDirectory": project.name,
                    "relativePath": path.relative_to(source).as_posix(), "path": str(path), "name": path.name,
                    "extension": path.suffix.lower(), "role": role, "bytes": stat.st_size,
                    "modifiedAt": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(), "sha256": digest(path),
                    "filenameHints": {"stampedOrFinal": bool(re.search(r"盖章|正式|定稿|终稿", path.name)),
                        "copySuffix": bool(re.search(r"[（(]\d+[)）]", path.stem)),
                        "dateStrings": re.findall(r"20\d{2}(?:年\d{1,2}月(?:\d{1,2}日)?|[-.]\d{1,2}(?:[-.]\d{1,2})?)?", path.name)},
                    "formalApprovalStatus": "unverified"}
                if role == "report":
                    if record["extension"] == ".pdf":
                        target = output / "text" / f"{entry['number']:02d}-{path.stem[:110]}-{record['sha256'][:10]}.txt"
                        record["extraction"] = extract_pdf(path, target, record)
                    else:
                        record["extraction"] = {"status": "format_requires_separate_reader", "warnings": ["原件未转换或改写。"]}
                    # A read-only operation must not silently claim an unchanged source.
                    record["sourceHashVerifiedAfterRead"] = digest(path) == record["sha256"]
                    if not record["sourceHashVerifiedAfterRead"]:
                        manifest["errors"].append({"path": str(path), "error": "Source changed during inventory"})
                    status = record["extraction"]["status"]
                    print(f"project {entry['number']:02d}: {status}, {record['extraction'].get('pageCount', 0)} pages", flush=True)
                entry["files"].append(record["relativePath"])
                manifest["files"].append(record)
                by_hash[record["sha256"]].append(record["relativePath"])
            except Exception as exc:
                manifest["errors"].append({"path": str(path), "error": type(exc).__name__ + ": " + str(exc)})
    manifest["exactDuplicateGroups"] = [{"sha256": sha, "files": paths} for sha, paths in by_hash.items() if len(paths) > 1]
    manifest["summary"] = {"projects": len(projects), "files": len(manifest["files"]),
        "bytes": sum(x["bytes"] for x in manifest["files"]),
        "formats": dict(Counter(x["extension"] for x in manifest["files"])),
        "roles": dict(Counter(x["role"] for x in manifest["files"])),
        "extractionStates": dict(Counter(x["extraction"]["status"] for x in manifest["files"] if "extraction" in x)),
        "errors": len(manifest["errors"])}
    write_json(output / "inventory.json", manifest)
    (output / "README.txt").write_text(
        "私有可研材料只读盘点与文字层提取。原PDF未改写、未转换、未上传。\n"
        "TXT保留页码标记；逐页字符数和缺字警告见inventory.json。无文字不等于空白，需人工核对/OCR。\n"
        "提取不保证完整或版式正确；表格、图片、政策有效性和项目事实须对照原件。\n"
        "不得直接把历史项目数值用作非居改保事实；不得把报告结论倒推为输入。\n"
        "本目录包含私有文字，禁止提交Git或静态发布。只有人工整理、授权核对和审核后才可导出样本。\n"
        "未启动OCR、AI调用或训练，也未写入正式样本数据库。\n", encoding="utf-8")
    print(json.dumps(manifest["summary"], ensure_ascii=False), flush=True)
    return 1 if manifest["errors"] else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
