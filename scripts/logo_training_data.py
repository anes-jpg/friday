"""Stdlib data boundary embedded into the Kaggle notebook; never executes inputs."""
from collections import defaultdict
import hashlib
import json
from pathlib import Path, PurePosixPath
import random
import re
import xml.etree.ElementTree as ET
import zipfile

TEXT_DATASET = "qwen2_5_vl_text2svg_sft.jsonl"
MAX_JSONL_BYTES = 20_000_000
SVG_NS = "{http://www.w3.org/2000/svg}"
SHAPES = {"svg", "g", "path", "rect", "circle", "ellipse", "polygon", "polyline", "line", "defs", "clipPath", "title", "desc"}


def sha256_file(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def find_dataset(root, explicit=None):
    if explicit:
        selected = Path(explicit)
        if not selected.is_file():
            raise ValueError("DATASET_PATH must be an existing logo_dataset.zip or text JSONL file.")
        return selected
    root = Path(root)
    candidates = sorted(root.rglob(TEXT_DATASET))
    if not candidates:
        candidates = sorted(root.rglob("logo_dataset.zip"))
    if len(candidates) != 1:
        raise ValueError("Attach logo_dataset.zip as a Kaggle input, or set DATASET_PATH to one file. Found: " + repr([str(p) for p in candidates[:8]]))
    return candidates[0]


def read_text_dataset(source):
    source = Path(source)
    if source.suffix.lower() == ".zip":
        with zipfile.ZipFile(source) as z:
            if len(z.infolist()) > 20_000 or sum(i.file_size for i in z.infolist()) > 250_000_000:
                raise ValueError("Excessive dataset archive.")
            names, matches = set(), []
            for item in z.infolist():
                name = PurePosixPath(item.filename)
                if name.is_absolute() or ".." in name.parts or "\\" in item.orig_filename or ":" in item.filename or item.filename in names:
                    raise ValueError("Unsafe or repeated dataset archive member.")
                names.add(item.filename)
                if name.name == TEXT_DATASET:
                    matches.append(item)
            if len(matches) != 1:
                raise ValueError("ZIP must contain exactly one " + TEXT_DATASET)
            selected = matches[0]
            if selected.flag_bits & 1 or selected.file_size > MAX_JSONL_BYTES:
                raise ValueError("Training JSONL is encrypted or excessive.")
            with z.open(selected) as stream:
                data = stream.read(MAX_JSONL_BYTES + 1)
    else:
        with source.open("rb") as stream:
            data = stream.read(MAX_JSONL_BYTES + 1)
    if len(data) > MAX_JSONL_BYTES:
        raise ValueError("Training JSONL exceeds20MB.")
    return data.decode("utf-8-sig")


def checked_svg(output):
    value = output.strip()
    fence = re.fullmatch(r"```(?:xml|svg)?\s*([\s\S]*?)\s*```", value, flags=re.I)
    if fence:
        value = fence[1].strip()
    if not value or len(value) > 100_000 or "<!" in value or "<?" in value:
        raise ValueError("Expected a complete plain SVG under100KB.")
    try:
        root = ET.fromstring(value)
    except ET.ParseError as error:
        raise ValueError("SVG is malformed or incomplete.") from error
    if root.tag not in ("svg", SVG_NS + "svg") or root.get("viewBox", "").split() != ["0", "0", "512", "512"]:
        raise ValueError("Expected SVG viewBox0 0 512 512.")
    count = 0
    for element in root.iter():
        tag = element.tag.removeprefix(SVG_NS)
        if tag not in SHAPES:
            raise ValueError("Unsupported SVG element: " + tag)
        if tag in {"path", "rect", "circle", "ellipse", "polygon", "polyline", "line"}:
            count += 1
        for key, content in element.attrib.items():
            if key.lower().startswith("on") or key in ("href", "style") or "href" in key.lower():
                raise ValueError("SVG scripts, styles and external links are not training targets.")
            if "url(" in content.lower() and not re.fullmatch(r"url\(#[\w-]+\)", content):
                raise ValueError("SVG external paint reference.")
            if key in ("fill", "stroke") and content.lower() not in ("#000000", "#ffffff", "#000", "#fff", "black", "white", "none"):
                raise ValueError("SVG is outside the dataset's monochrome contract.")
    if not count:
        raise ValueError("SVG has no drawing shapes.")
    return value


def geometry_hash(svg):
    root = ET.fromstring(svg)
    # Opposite black/white variants and different titles stay in one split.
    for parent in list(root.iter()):
        for child in list(parent):
            if child.tag.removeprefix(SVG_NS) in {"title", "desc"}:
                parent.remove(child)
    for element in root.iter():
        attributes = {k: re.sub(r"\s+", " ", v).strip() for k, v in sorted(element.attrib.items()) if k not in {"fill", "stroke", "width", "height"} or element is not root and k in {"width", "height"}}
        element.attrib.clear()
        element.attrib.update(attributes)
        element.text = (element.text or "").strip() or None
        element.tail = None
    return hashlib.sha256(ET.tostring(root, encoding="utf-8")).hexdigest()


def prepare_rows(text):
    rows, rejected, systems, ids, prompts = [], [], set(), set(), {}
    for line_number, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
            turns = row["conversations"]
            if len(turns) != 3 or [t["from"] for t in turns] != ["system", "human", "gpt"] or row.get("images"):
                raise ValueError("Use the text→SVG three-turn examples, not image→SVG examples.")
            system, prompt, output = [t["value"] for t in turns]
            if not all(isinstance(v, str) for v in (system, prompt, output)) or not 1 <= len(system) <= 8000 or not 8 <= len(prompt.strip()) <= 4000 or "<image>" in prompt:
                raise ValueError("Invalid text prompt or system message.")
            svg = checked_svg(output)
            identity = row.get("id", "line_" + str(line_number))
            if not isinstance(identity, str) or not identity or identity in ids:
                raise ValueError("Missing or repeated example ID.")
            group = geometry_hash(svg)
            # A single prompt must not cross splits even if it has multiple targets.
            if prompt.strip() in prompts and prompts[prompt.strip()] != group:
                raise ValueError("One prompt has conflicting SVG targets; resolve it before training.")
            prompts[prompt.strip()] = group
            ids.add(identity)
            systems.add(system)
            rows.append({"id": identity, "system": system, "prompt": prompt.strip(), "target": svg, "group": group})
        except (ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
            rejected.append({"line": line_number, "reason": str(error)})
    if len(systems) != 1:
        raise ValueError("Expected one consistent system prompt. Found " + str(len(systems)))
    if not rows:
        raise ValueError("No valid training examples.")
    return rows, rejected


def grouped_split(rows, seed=42, validation_fraction=0.1, test_fraction=0.1):
    if not 0 < validation_fraction < .4 or not 0 < test_fraction < .4 or validation_fraction + test_fraction >= .8:
        raise ValueError("Use positive holdouts with at least20%training data.")
    groups = defaultdict(list)
    for row in rows:
        groups[row["group"]].append(row)
    keys = sorted(groups)
    if len(keys) < 10:
        raise ValueError("Need at least10distinct geometry groups for a meaningful split.")
    random.Random(seed).shuffle(keys)
    n_val, n_test = max(1, round(len(keys) * validation_fraction)), max(1, round(len(keys) * test_fraction))
    selected = {"validation": keys[:n_val], "test": keys[n_val:n_val+n_test], "train": keys[n_val+n_test:]}
    return {part: [row for key in names for row in groups[key]] for part, names in selected.items()}


def tokenize_example(row, tokenizer, max_length):
    turns = [{"role": "system", "content": row["system"]}, {"role": "user", "content": row["prompt"]}]
    prefix = tokenizer.apply_chat_template(turns, tokenize=False, add_generation_prompt=True)
    full = tokenizer.apply_chat_template(turns + [{"role": "assistant", "content": row["target"]}], tokenize=False, add_generation_prompt=False)
    prompt_ids = tokenizer(prefix, add_special_tokens=False)["input_ids"]
    input_ids = tokenizer(full, add_special_tokens=False)["input_ids"]
    if input_ids[:len(prompt_ids)] != prompt_ids:
        raise ValueError("Tokenizer chat boundary changed. Refuse incorrect completion labels.")
    if len(input_ids) > max_length:
        return None
    labels = [-100] * len(prompt_ids) + input_ids[len(prompt_ids):]
    if len(input_ids) <= len(prompt_ids):
        raise ValueError("Empty assistant training target.")
    return {"input_ids": input_ids, "attention_mask": [1] * len(input_ids), "labels": labels}
