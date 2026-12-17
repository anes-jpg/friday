"""Build the standalone Kaggle notebook with audited data helpers embedded."""
import hashlib
import json
from pathlib import Path
import textwrap

ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "notebooks/friday_logo_qwen25_coder_1_5b_kaggle_v2_2.ipynb"


def build_training_cells():
    cells = []

    def cell(kind, source):
        source = textwrap.dedent(source).strip() + "\n"
        item = {"cell_type": kind, "id": "logo-" + hashlib.sha256(source.encode()).hexdigest()[:12], "metadata": {}, "source": source.splitlines(keepends=True)}
        if kind == "code":
            item.update(execution_count=None, outputs=[])
        cells.append(item)

    def md(source):
        cell("markdown", source)

    def code(source):
        cell("code", source)

    md('''
    # FRIDAY · Train a small text-to-SVG logo specialist

    **Base:** Qwen2.5-Coder-1.5B-Instruct · **Method:** fresh LoRA · **Where:** Kaggle GPU.

    1. Import this `.ipynb` into a new Kaggle notebook.
    2. Attach **your `logo_dataset.zip`** as a private input. An already-extracted
       `qwen2_5_vl_text2svg_sft.jsonl` also works.
    3. Enable a CUDA GPU with at least12GB VRAM and Internet for model/package downloads.
       This notebook selects **one GPU**, even when Kaggle supplies two.
    4. Review the configuration, then **Run All**. Download the output files when finished.

    This reuses the **text→SVG** half of your data. It does not train from scratch,
    use the image→SVG examples, or load your incompatible Qwen2.5-VL LoRA.
    Your original files stay unchanged. There is no Hub push, account login, W&B run,
    API-provider call or automatic publication.

    Adapter export happens before optional merging/quantization. The final Q4 GGUF
    is intended for a later laptop benchmark; its quality, RAM use and speed on
    your MX250 have not been established by creating this notebook.
    ''')
    md('''
    ## 1 · Install the notebook dependencies
    Start with a fresh kernel. Keep Kaggle's installed PyTorch/CUDA; the constraint
    prevents pip from replacing it. If this cell requests a restart, restart the
    kernel and run from the top. Dependency errors remain visible.
    ''')
    code('''
    import importlib.metadata as metadata
    import os
    from pathlib import Path
    import re
    import subprocess
    import sys

    os.environ["CUDA_VISIBLE_DEVICES"] = "0"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"
    os.environ["WANDB_DISABLED"] = "true"
    torch_version = metadata.version("torch")
    if tuple(map(int, re.match(r"([0-9]+)[.]([0-9]+)", torch_version).groups())) < (2, 2):
        raise RuntimeError("Use a current Kaggle GPU image with PyTorch2.2or later.")
    pins = {"transformers": "4.57.6", "peft": "0.18.0", "accelerate": "1.12.0", "safetensors": "0.7.0"}
    loaded_changes = [name for name, version in pins.items() if name in sys.modules and metadata.version(name) != version]
    working = Path("/kaggle/working")
    if not working.is_dir():
        raise RuntimeError("This notebook targets Kaggle. Do not run its GPU training on the MX250 laptop.")
    constraint = working / "friday-logo-torch-constraint.txt"
    constraint.write_text("torch==" + torch_version + "\\n")
    subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--constraint", str(constraint), "--report", str(working / "friday-logo-dependencies.json"), *[f"{name}=={version}" for name, version in pins.items()]], check=True)
    if metadata.version("torch") != torch_version:
        raise RuntimeError("PyTorch changed unexpectedly; restart with a fresh Kaggle image.")
    if loaded_changes:
        raise RuntimeError("Dependencies installed. Restart the kernel, then Run All: " + repr(loaded_changes))
    print("Pinned notebook packages installed; Kaggle PyTorch preserved:", torch_version)
    ''')
    md('''
    ## 2 · Configuration and GPU check
    Defaults run a full three-epoch fine-tune. Set `MAX_STEPS=2` only for a short
    smoke run; such an artifact is labeled as a smoke run, not a completed training.
    `EXPORT_GGUF=True` adds CPU conversion/build time after saving the adapter.
    Resume only **your own** checkpoint by setting `RESUME_CHECKPOINT` to its folder.
    ''')
    code('''
    import gc
    import hashlib
    import json
    import math
    import platform
    import shutil
    from datetime import datetime, timezone
    import torch
    import transformers
    import peft
    from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainerCallback, TrainingArguments, set_seed
    from peft import LoraConfig, TaskType, get_peft_model

    BASE_MODEL = "Qwen/Qwen2.5-Coder-1.5B-Instruct"
    BASE_REVISION = "2e1fd397ee46e1388853d2af2c993145b0f1098a"
    DATASET_PATH = None  # Example: "/kaggle/input/my-logo-data/logo_dataset.zip"
    SEED = 42
    MAX_SEQUENCE_LENGTH = 2048
    EPOCHS = 3
    LEARNING_RATE = 1e-4
    LORA_RANK = 16
    GRADIENT_ACCUMULATION = 16
    MAX_STEPS = -1
    EVALUATION_SAMPLES = 4
    GENERATION_TOKENS = 1536
    ALLOW_REJECTED_ROWS = False
    RESUME_CHECKPOINT = None
    EXPORT_MERGED = True
    EXPORT_GGUF = True
    LLAMA_CPP_REVISION = "4762ad7316dcdec20016ab5985fb46a27902204d"  # official b6000

    if not torch.cuda.is_available():
        raise RuntimeError("Enable a Kaggle CUDA GPU before training.")
    if torch.cuda.is_initialized() and torch.cuda.device_count() != 1:
        raise RuntimeError("Restart the kernel so CUDA_VISIBLE_DEVICES selects one GPU before CUDA initializes.")
    gpu = torch.cuda.get_device_properties(0)
    if gpu.total_memory < 12 * 1024**3:
        raise RuntimeError("Use a Kaggle GPU with at least12GB VRAM. This is not a local laptop training recipe.")
    USE_BF16 = torch.cuda.get_device_capability(0)[0] >= 8 and torch.cuda.is_bf16_supported()
    DTYPE = torch.bfloat16 if USE_BF16 else torch.float16
    set_seed(SEED)
    RUN_DIR = working / ("friday-logo-" + datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f"))
    RUN_DIR.mkdir(exist_ok=False)
    print("GPU:", gpu.name, round(gpu.total_memory / 1024**3, 2), "GiB; precision:", DTYPE)
    print("Output:", RUN_DIR, "Mode:", "SMOKE" if MAX_STEPS > 0 else "FULL")
    ''')
    md('''
    ## 3 · Read and audit the training data
    Only data is read from the ZIP; no archive is extracted or executed. Code
    fences are removed from SVG targets. Malformed/external/non-monochrome SVG
    is reported and stops the default run. Exact geometry and opposite-color
    variants are grouped together before the deterministic80/10/10 split.
    This prevents exact geometry leakage, not every possible near-duplicate.
    ''')
    cell("code", (ROOT / "scripts/logo_training_data.py").read_text(encoding="utf-8"))
    code('''
    source = find_dataset("/kaggle/input", DATASET_PATH)
    raw_text = read_text_dataset(source)
    rows, rejected = prepare_rows(raw_text)
    (RUN_DIR / "rejected-rows.json").write_text(json.dumps(rejected, indent=2))
    print("Input:", source.name, "Valid examples:", len(rows), "Rejected:", len(rejected))
    if rejected and not ALLOW_REJECTED_ROWS:
        raise RuntimeError("Review rejected-rows.json before explicitly allowing rejected rows.")
    splits = grouped_split(rows, SEED)
    SYSTEM_PROMPT = rows[0]["system"]
    train_groups = {row["group"] for row in splits["train"]}
    assert not train_groups & {row["group"] for row in splits["validation"]}
    assert not train_groups & {row["group"] for row in splits["test"]}
    assert not {row["group"] for row in splits["validation"]} & {row["group"] for row in splits["test"]}
    manifest = {
        "version": 1, "baseModel": BASE_MODEL, "baseRevision": BASE_REVISION,
        "datasetFileSha256": sha256_file(source),
        "textSha256": hashlib.sha256(raw_text.encode()).hexdigest(),
        "systemPrompt": SYSTEM_PROMPT, "seed": SEED,
        "epochs": EPOCHS, "maxSteps": MAX_STEPS, "learningRate": LEARNING_RATE,
        "maxSequenceLength": MAX_SEQUENCE_LENGTH, "loraRank": LORA_RANK,
        "loraAlpha": 2 * LORA_RANK, "gradientAccumulation": GRADIENT_ACCUMULATION,
        "splitIds": {key: [row["id"] for row in value] for key, value in splits.items()},
        "packages": {name: metadata.version(name) for name in ["torch", *pins]},
        "trainingMode": "smoke" if MAX_STEPS > 0 else "full", "precision": str(DTYPE),
        "recipe": "friday-logo-lora-v1", "loraDropout": .05,
    }
    fingerprint = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()
    manifest["fingerprint"] = fingerprint
    (RUN_DIR / "training-manifest.json").write_text(json.dumps(manifest, indent=2))
    if RESUME_CHECKPOINT:
        resume = Path(RESUME_CHECKPOINT)
        old = json.loads((resume / "friday-training-manifest.json").read_text())
        if old != manifest or not (resume / "trainer_state.json").is_file():
            raise RuntimeError("Checkpoint belongs to different data/config/packages. Keep it and start a new run.")
    print("Split sizes:", {key: len(value) for key, value in splits.items()})
    print("System prompt:", SYSTEM_PROMPT)
    print("Note: named-brand examples can teach reproduction. Novel generated marks need a separate visual review.")
    ''')
    md('''
    ## 4 · Tokenize complete SVGs and mask the prompt
    Targets are **never silently truncated**. Over-length examples are listed;
    a run stops if more than10%would be excluded. Padding and system/user tokens
    receive label−100; actual assistant/end-of-turn tokens remain supervised.
    ''')
    code('''
    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL, revision=BASE_REVISION, trust_remote_code=False)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"
    features, kept, too_long = {}, {}, []
    for part, examples in splits.items():
        features[part], kept[part] = [], []
        for row in examples:
            encoded = tokenize_example(row, tokenizer, MAX_SEQUENCE_LENGTH)
            if encoded is None:
                too_long.append({"split": part, "id": row["id"]})
            else:
                features[part].append(encoded)
                kept[part].append(row)
    (RUN_DIR / "overlength-rows.json").write_text(json.dumps(too_long, indent=2))
    if len(too_long) > .1 * len(rows) or any(len(features[part]) < 10 for part in features):
        raise RuntimeError("Too many complete SVGs exceed the context limit. Review overlength-rows.json and adjust configuration.")
    print("Retained complete examples:", {key: len(value) for key, value in features.items()}, "Over-length:", len(too_long))

    class LogoDataset(torch.utils.data.Dataset):
        def __init__(self, records): self.records = records
        def __len__(self): return len(self.records)
        def __getitem__(self, index): return self.records[index]

    def collate_logo_batch(batch):
        length = math.ceil(max(len(row["input_ids"]) for row in batch) / 8) * 8
        output = {"input_ids": [], "attention_mask": [], "labels": []}
        for row in batch:
            padding = length - len(row["input_ids"])
            output["input_ids"].append(row["input_ids"] + [tokenizer.pad_token_id] * padding)
            output["attention_mask"].append(row["attention_mask"] + [0] * padding)
            output["labels"].append(row["labels"] + [-100] * padding)
        return {key: torch.tensor(value, dtype=torch.long) for key, value in output.items()}

    datasets = {key: LogoDataset(value) for key, value in features.items()}
    sample = features["train"][0]
    assert sample["labels"][0] == -100 and any(value != -100 for value in sample["labels"])
    print("First supervised target:", tokenizer.decode([token for token in sample["labels"] if token != -100])[:240])
    ''')
    md('''
    ## 5 · Load the original base and record baseline samples
    Four held-out prompts and three fictional briefs are generated before and
    after training with the same decoding settings. No dataset upload is made.
    A failed/truncated SVG stays a failure; no replacement artwork is fabricated.
    ''')
    code('''
    from transformers import LogitsProcessorList
    print("[stage] Loading original base model into cuda:0…", flush=True)
    load_started = time.monotonic()
    model = AutoModelForCausalLM.from_pretrained(BASE_MODEL, revision=BASE_REVISION, torch_dtype=DTYPE, device_map={"": 0}, attn_implementation="sdpa", trust_remote_code=False, use_safetensors=True)
    print(f"[stage] Base loaded in {time.monotonic() - load_started:.1f}s; model device: {model.device}; allocated GPU memory: {torch.cuda.memory_allocated(0) / 1024**2:.0f}MiB", flush=True)
    model.config.pad_token_id = tokenizer.pad_token_id
    model.config.use_cache = False
    evaluation_prompts = [{"id": row["id"], "kind": "held_out", "prompt": row["prompt"], "reference": row["target"]} for row in kept["test"][:EVALUATION_SAMPLES]]
    for index, prompt in enumerate([
        "Flat monochrome black on white original geometric logomark for a fictional architecture studio named Aven: two interlocking chamfered frames, balanced negative space, no letters, clean512x512SVG geometry.",
        "Flat monochrome white on black original logomark for a fictional bicycle workshop named Velun: one continuous ribbon forming an angular wheel emblem, no letters, clean512x512SVG geometry.",
        "Flat monochrome black on white original logomark for a fictional sound studio named Orlo: three offset slotted bars forming a compact circular rhythm, no letters, clean512x512SVG geometry.",
    ]):
        evaluation_prompts.append({"id": "novel_" + str(index + 1), "kind": "novel", "prompt": prompt})

    def generate_samples(current_model, stage):
        current_model.eval()
        records = []
        for index, item in enumerate(evaluation_prompts, 1):
            turns = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": item["prompt"]}]
            prompt = tokenizer.apply_chat_template(turns, tokenize=False, add_generation_prompt=True)
            inputs = tokenizer(prompt, return_tensors="pt", add_special_tokens=False).to("cuda:0")
            label = f"{stage} sample {index}/{len(evaluation_prompts)} ({item['id']})"
            print(f"[stage] Starting {label}; cap {GENERATION_TOKENS} new tokens", flush=True)
            observer = GenerationProgress(label, inputs.input_ids.shape[1], GENERATION_TOKENS)
            with torch.inference_mode():
                output = current_model.generate(**inputs, max_new_tokens=GENERATION_TOKENS, do_sample=False, use_cache=True, pad_token_id=tokenizer.pad_token_id, logits_processor=LogitsProcessorList([observer]))
            observer.finish(output.shape[1] - inputs.input_ids.shape[1])
            raw = tokenizer.decode(output[0, inputs.input_ids.shape[1]:], skip_special_tokens=True)
            record = {**item, "output": raw, "validSvg": False}
            try:
                record["svg"] = checked_svg(raw)
                record["validSvg"] = True
                record["matchesTrainingGeometry"] = geometry_hash(record["svg"]) in train_groups
            except ValueError as error:
                record["error"] = str(error)
            records.append(record)
            print(item["id"], "valid SVG:" , record["validSvg"])
        return records

    baseline_samples = generate_samples(model, "baseline")
    (RUN_DIR / "baseline-samples.json").write_text(json.dumps(baseline_samples, indent=2))
    ''')
    md('''
    ## 6 · Fresh LoRA and one-batch preflight
    The base is frozen. Only the new adapter is trainable. A finite forward loss
    is required before the full run. This step is where the selected Kaggle GPU's
    actual memory/compatibility is checked; no automatic CPU fallback is hidden.
    ''')
    code('''
    print("[stage] Attaching fresh LoRA adapter…", flush=True)
    lora = LoraConfig(task_type=TaskType.CAUSAL_LM, revision=BASE_REVISION, r=LORA_RANK, lora_alpha=2 * LORA_RANK, lora_dropout=.05, bias="none", target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"])
    model = get_peft_model(model, lora)
    model.enable_input_require_grads()
    model.print_trainable_parameters()
    trainable_names = [name for name, parameter in model.named_parameters() if parameter.requires_grad]
    if not trainable_names or any("lora_" not in name for name in trainable_names):
        raise RuntimeError("Unexpected trainable base weights; stop instead of full-model training.")
    preflight = {key: value.to("cuda:0") for key, value in collate_logo_batch([features["train"][0]]).items()}
    print("[stage] Running one-batch finite-loss preflight…", flush=True)
    with torch.no_grad():
        loss = model(**preflight).loss
    if not torch.isfinite(loss).item():
        raise RuntimeError("Nonfinite preflight loss. Do not start training.")
    print("Preflight loss:", loss.item())
    del preflight, loss
    gc.collect()
    torch.cuda.empty_cache()
    ''')
    md('''
    ## 7 · Train and save recoverable checkpoints
    Validation selects the best epoch; test data is not used for training/model
    selection. Two epoch checkpoints are retained. To resume after an interruption,
    reattach your saved checkpoint and set `RESUME_CHECKPOINT`, retaining the same
    data, package versions and training configuration.
    ''')
    code('''
    class SaveRunManifest(TrainerCallback):
        def on_save(self, args, state, control, **kwargs):
            destination = Path(args.output_dir) / ("checkpoint-" + str(state.global_step))
            (destination / "friday-training-manifest.json").write_text(json.dumps(manifest, indent=2))
            return control

    args = TrainingArguments(
        output_dir=str(RUN_DIR / "checkpoints"), num_train_epochs=EPOCHS, max_steps=MAX_STEPS,
        per_device_train_batch_size=1, per_device_eval_batch_size=1,
        gradient_accumulation_steps=GRADIENT_ACCUMULATION, learning_rate=LEARNING_RATE,
        lr_scheduler_type="cosine", warmup_ratio=.05, weight_decay=.01, max_grad_norm=1.0,
        optim="adamw_torch", fp16=not USE_BF16, bf16=USE_BF16,
        gradient_checkpointing=True, gradient_checkpointing_kwargs={"use_reentrant": False},
        eval_strategy="epoch", save_strategy="epoch", save_total_limit=2,
        load_best_model_at_end=True, metric_for_best_model="eval_loss", greater_is_better=False,
        prediction_loss_only=True, eval_accumulation_steps=1, logging_steps=10,
        logging_nan_inf_filter=False, save_safetensors=True, report_to=[], push_to_hub=False,
        remove_unused_columns=False, label_names=["labels"], dataloader_num_workers=0,
        seed=SEED, data_seed=SEED, save_only_model=False,
    )
    trainer = Trainer(model=model, args=args, train_dataset=datasets["train"], eval_dataset=datasets["validation"], data_collator=collate_logo_batch, processing_class=tokenizer, callbacks=[SaveRunManifest()])
    try:
        print("[stage] Starting optimizer training…", flush=True)
        faulthandler.cancel_dump_traceback_later()
        training_result = trainer.train(resume_from_checkpoint=str(RESUME_CHECKPOINT) if RESUME_CHECKPOINT else None)
    except (KeyboardInterrupt, torch.cuda.OutOfMemoryError):
        emergency = RUN_DIR / "interrupted-adapter"
        model.save_pretrained(emergency, safe_serialization=True)
        tokenizer.save_pretrained(emergency)
        (emergency / "INCOMPLETE.txt").write_text("Training interrupted. This adapter is not a complete run. Resume from a full checkpoint for optimizer/RNG recovery.")
        shutil.make_archive(str(RUN_DIR / "interrupted-adapter"), "zip", root_dir=emergency)
        print("Incomplete adapter preserved:", emergency, "Full checkpoints:", RUN_DIR / "checkpoints")
        raise
    trainer.save_state()
    trainer.save_metrics("train", training_result.metrics)
    if not math.isfinite(float(training_result.metrics["train_loss"])):
        raise RuntimeError("Training loss is nonfinite; do not label this adapter successful.")
    print("Best checkpoint:", trainer.state.best_model_checkpoint)
    ''')
    md('''
    ## 8 · Held-out evaluation and visual comparison
    Valid-XML/monochrome rate and training-geometry matches are diagnostics, not
    measures of professional design quality or originality. Review the fictional
    briefs and check that the model did more than memorize existing marks.
    ''')
    code('''
    print("[stage] Evaluating held-out test loss…", flush=True)
    test_metrics = trainer.evaluate(eval_dataset=datasets["test"], metric_key_prefix="test")
    if not math.isfinite(float(test_metrics["test_loss"])):
        raise RuntimeError("Nonfinite held-out loss; keep the failure visible.")
    model.gradient_checkpointing_disable()
    trained_samples = generate_samples(model, "fine-tuned")
    evaluation = {"testMetrics": test_metrics, "baseline": baseline_samples, "trained": trained_samples}
    for label, records in [("baseline", baseline_samples), ("trained", trained_samples)]:
        evaluation[label + "Summary"] = {
            "samples": len(records), "validSvg": sum(r["validSvg"] for r in records),
            "trainingGeometryMatches": sum(r.get("matchesTrainingGeometry", False) for r in records),
        }
    (RUN_DIR / "evaluation.json").write_text(json.dumps(evaluation, indent=2))
    import base64
    import html
    from IPython.display import HTML, display

    def svg_image(record):
        if not record["validSvg"]:
            return "Invalid SVG: " + html.escape(record["error"])
        encoded = base64.b64encode(record["svg"].encode()).decode()
        return '<img width="180" height="180" alt="Generated logo sample" src="data:image/svg+xml;base64,' + encoded + '">'

    comparison = '<table><thead><tr><th>Brief</th><th>Base</th><th>Fine-tuned</th></tr></thead><tbody>'
    for before, after in zip(baseline_samples, trained_samples):
        comparison += '<tr><td>' + html.escape(after["prompt"]) + '</td><td>' + svg_image(before) + '</td><td>' + svg_image(after) + '</td></tr>'
    comparison += '</tbody></table>'
    (RUN_DIR / "comparison.html").write_text('<!doctype html><meta charset="utf-8"><title>FRIDAY logo evaluation</title>' + comparison)
    display(HTML(comparison))
    print(json.dumps({key: value for key, value in evaluation.items() if key.endswith("Summary") or key == "testMetrics"}, indent=2))
    ''')
    md('''
    ## 9 · Export the adapter first
    This ZIP requires the exact base model/revision recorded inside it. It is not
    a standalone GGUF. The evaluation and training manifest travel with the adapter.
    Do not use a smoke-run artifact as if it completed the configured three epochs.
    ''')
    code('''
    ADAPTER_DIR = RUN_DIR / "adapter"
    model.save_pretrained(ADAPTER_DIR, safe_serialization=True)
    tokenizer.save_pretrained(ADAPTER_DIR)
    from huggingface_hub import hf_hub_download
    base_license = Path(hf_hub_download(BASE_MODEL, filename="LICENSE", revision=BASE_REVISION))
    shutil.copyfile(base_license, ADAPTER_DIR / "BASE-LICENSE.txt")
    for name in ["training-manifest.json", "evaluation.json", "overlength-rows.json", "rejected-rows.json", "comparison.html"]:
        shutil.copyfile(RUN_DIR / name, ADAPTER_DIR / name)
    shutil.copyfile(working / "friday-logo-dependencies.json", ADAPTER_DIR / "notebook-dependencies.json")
    (ADAPTER_DIR / "README.md").write_text(
        "# FRIDAY SVG logo LoRA\\n\\nBase: " + BASE_MODEL + "\\nRevision: " + BASE_REVISION +
        "\\nTraining mode: " + manifest["trainingMode"] +
        "\\n\\nText-to-SVG only. Fresh PEFT adapter, not the older Qwen2.5-VL adapter. "
        "Review evaluation.json/comparison.html; no professional-quality or originality certification is claimed. "
        "User-supplied training data; retain applicable source/model notices. No image-input support.\\n"
    )
    (ADAPTER_DIR / "files.sha256.json").write_text(json.dumps({p.name: sha256_file(p) for p in ADAPTER_DIR.iterdir() if p.is_file()}, indent=2))
    adapter_zip = Path(shutil.make_archive(str(RUN_DIR / "friday-logo-coder-adapter"), "zip", root_dir=ADAPTER_DIR))
    print("Adapter ZIP:", adapter_zip, "SHA256:", sha256_file(adapter_zip))
    ''')
    md('''
    ## 10 · Optional merged model
    Required for the GGUF step. This writes full safetensors and tokenizer files
    to Kaggle's output storage. The adapter ZIP above remains usable if this step
    or conversion fails. Nothing is published.
    ''')
    code('''
    MERGED_DIR = RUN_DIR / "merged"
    if EXPORT_MERGED or EXPORT_GGUF:
        if shutil.disk_usage(RUN_DIR).free < 8_000_000_000:
            raise RuntimeError("Keep the adapter ZIP. At least8GB free disk is required before merge/export.")
        merged_model = model.merge_and_unload(safe_merge=True).to("cpu")
        merged_model.config.use_cache = True
        merged_model.save_pretrained(MERGED_DIR, safe_serialization=True, max_shard_size="2GB")
        tokenizer.save_pretrained(MERGED_DIR)
        shutil.copyfile(base_license, MERGED_DIR / "LICENSE")
        shutil.copyfile(RUN_DIR / "training-manifest.json", MERGED_DIR / "training-manifest.json")
        del trainer, model, merged_model
        gc.collect()
        torch.cuda.empty_cache()
        print("Merged safetensors:", MERGED_DIR)
    else:
        print("Merge skipped. Adapter ZIP is available.")
    ''')
    md('''
    ## 11 · Optional Q4_K_M GGUF for the laptop
    Uses official llama.cpp b6000 at a fixed commit with Qwen2 support. Small
    conversion-only dependencies go into a separate venv, preserving training
    PyTorch/CUDA. Source is fetched from the official repository and built locally
    on Kaggle; no archive code is executed. Build/conversion failures are visible.
    This checks the resulting file header/hash, **not inference quality or laptop fit**.
    ''')
    code('''
    GGUF_PATH = RUN_DIR / "friday-logo-coder-q4_k_m.gguf"
    if EXPORT_GGUF:
        for tool in ["git", "cmake"]:
            if not shutil.which(tool):
                raise RuntimeError(tool + " is required for optional GGUF export. The adapter is already saved.")
        if shutil.disk_usage(RUN_DIR).free < 5_500_000_000:
            raise RuntimeError("Keep the adapter/merged files. GGUF export needs at least5.5GB free disk.")
        converter = RUN_DIR / "llama.cpp"
        if not converter.exists():
            subprocess.run(["git", "init", str(converter)], check=True)
            subprocess.run(["git", "-C", str(converter), "remote", "add", "origin", "https://github.com/ggml-org/llama.cpp.git"], check=True)
        origin = subprocess.check_output(["git", "-C", str(converter), "remote", "get-url", "origin"], text=True).strip()
        if origin != "https://github.com/ggml-org/llama.cpp.git":
            raise RuntimeError("Keep the existing checkout. The converter must use the official origin.")
        head = subprocess.run(["git", "-C", str(converter), "rev-parse", "--verify", "HEAD"], capture_output=True, text=True)
        if head.returncode != 0:
            subprocess.run(["git", "-C", str(converter), "fetch", "--depth", "1", "origin", LLAMA_CPP_REVISION], check=True)
            subprocess.run(["git", "-C", str(converter), "checkout", "--detach", "FETCH_HEAD"], check=True)
        actual_revision = subprocess.check_output(["git", "-C", str(converter), "rev-parse", "HEAD"], text=True).strip()
        if actual_revision != LLAMA_CPP_REVISION:
            raise RuntimeError("Converter revision mismatch.")
        conversion_env = RUN_DIR / "conversion-venv"
        subprocess.run([sys.executable, "-m", "venv", "--system-site-packages", str(conversion_env)], check=True)
        conversion_python = conversion_env / "bin/python"
        subprocess.run([str(conversion_python), "-m", "pip", "install", "--disable-pip-version-check", "--no-deps", str(converter / "gguf-py"), "sentencepiece==0.2.1", "protobuf==4.25.8"], check=True)
        build_dir = converter / "build"
        subprocess.run(["cmake", "-S", str(converter), "-B", str(build_dir), "-DCMAKE_BUILD_TYPE=Release", "-DGGML_CUDA=OFF", "-DLLAMA_CURL=OFF", "-DLLAMA_BUILD_TESTS=OFF"], check=True)
        subprocess.run(["cmake", "--build", str(build_dir), "--target", "llama-quantize", "-j", "2"], check=True)
        f16_path = RUN_DIR / "friday-logo-coder-f16.gguf"
        subprocess.run([str(conversion_python), str(converter / "convert_hf_to_gguf.py"), str(MERGED_DIR), "--outtype", "f16", "--outfile", str(f16_path)], check=True)
        subprocess.run([str(build_dir / "bin/llama-quantize"), str(f16_path), str(GGUF_PATH), "Q4_K_M"], check=True)
        with GGUF_PATH.open("rb") as stream:
            if stream.read(4) != b"GGUF":
                raise RuntimeError("Quantizer did not produce a GGUF file.")
        gguf_manifest = {"baseModel": BASE_MODEL, "baseRevision": BASE_REVISION, "trainingFingerprint": fingerprint, "converterRevision": actual_revision, "quantization": "Q4_K_M", "bytes": GGUF_PATH.stat().st_size, "sha256": sha256_file(GGUF_PATH), "laptopInferenceTested": False, "trainingMode": manifest["trainingMode"]}
        (RUN_DIR / "gguf-manifest.json").write_text(json.dumps(gguf_manifest, indent=2))
        print("Quantized file:", GGUF_PATH, json.dumps(gguf_manifest, indent=2))
    else:
        print("GGUF skipped. The adapter and optional merged files are available.")
    ''')
    md('''
    ## 12 · Download and next steps
    Open Kaggle's output browser for this run. Keep:
    - `friday-logo-coder-adapter.zip` — adapter, tokenizer, provenance and evaluation.
    - `friday-logo-coder-q4_k_m.gguf` and `gguf-manifest.json`, if conversion succeeded.
    - `comparison.html` and `evaluation.json` — inspect the actual results.
    - `checkpoints/` if you want optimizer/RNG-based continuation later.

    Save the notebook outputs before ending the Kaggle session. There is no
    promised training duration or visual-quality score. After reviewing the
    generated samples, bring the GGUF and manifest back for a real FRIDAY laptop
    benchmark. This notebook does not install or activate a model in FRIDAY.
    ''')
    code('''
    from IPython.display import FileLink
    for artifact in [adapter_zip, RUN_DIR / "comparison.html", RUN_DIR / "evaluation.json", GGUF_PATH, RUN_DIR / "gguf-manifest.json"]:
        if artifact.is_file():
            display(FileLink(str(artifact)))
    print("Run mode:", manifest["trainingMode"], "Output folder:", RUN_DIR)
    ''')
    md('''
    ## Sources and reproducibility
    Notebook authored25November2026. APIs checked against the pinned source.
    - [Official base model](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct)
    - [Transformers4.57.6Trainer](https://github.com/huggingface/transformers/blob/v4.57.6/src/transformers/trainer.py)
    - [TrainingArguments4.57.6](https://github.com/huggingface/transformers/blob/v4.57.6/src/transformers/training_args.py)
    - [PEFT0.18.0](https://github.com/huggingface/peft/tree/v0.18.0)
    - [Pinned llama.cpp converter](https://github.com/ggml-org/llama.cpp/tree/4762ad7316dcdec20016ab5985fb46a27902204d)

    Local authoring checks validate the data pipeline, notebook structure and
    Python syntax. They do not constitute a Kaggle GPU training/conversion run.
    ''')
    return {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}


def build_worker_source():
    blocks = ["".join(cell["source"]) for cell in build_training_cells()["cells"] if cell["cell_type"] == "code"]
    config = blocks[1]
    overrides = "PARAMETERS = json.loads(Path(sys.argv[1]).read_text())\n" + "\n".join(name + " = PARAMETERS[" + repr(name) + "]" for name in ["DATASET_PATH", "SEED", "MAX_SEQUENCE_LENGTH", "EPOCHS", "LEARNING_RATE", "LORA_RANK", "GRADIENT_ACCUMULATION", "MAX_STEPS", "EVALUATION_SAMPLES", "GENERATION_TOKENS", "ALLOW_REJECTED_ROWS", "RESUME_CHECKPOINT", "EXPORT_MERGED", "EXPORT_GGUF"]) + "\n\n"
    config = config.replace("if not torch.cuda.is_available():", overrides + "if not torch.cuda.is_available():", 1)
    config = config.replace('RUN_DIR = working / ("friday-logo-" + datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f"))\nRUN_DIR.mkdir(exist_ok=False)', 'RUN_DIR = Path(PARAMETERS["runDir"])\nRUN_DIR.mkdir(exist_ok=True)')
    config = config.replace('gpu = torch.cuda.get_device_properties(0)', 'try:\n    torch.ones(1, device="cuda:0").sum().item()\nexcept RuntimeError as error:\n    raise RuntimeError("The selected GPU and Kaggle Torch build are incompatible. Choose a compatible GPU image.") from error\ngpu = torch.cuda.get_device_properties(0)')
    blocks[1] = config
    blocks[3] = blocks[3].replace('"friday-logo-lora-v1"', '"friday-logo-lora-v2-isolated"').replace('fingerprint = hashlib.sha256', 'manifest["workerSha256"] = sha256_file(Path(__file__))\nfingerprint = hashlib.sha256')
    blocks[8] = blocks[8].replace('from IPython.display import HTML, display\n', '').replace('display(HTML(comparison))', 'print("Visual comparison saved:", RUN_DIR / "comparison.html")')
    blocks[9] = blocks[9].replace('working / "friday-logo-dependencies.json"', 'Path(PARAMETERS["dependencyReport"])')
    old_env = '    conversion_env = RUN_DIR / "conversion-venv"\n    subprocess.run([sys.executable, "-m", "venv", "--system-site-packages", str(conversion_env)], check=True)\n    conversion_python = conversion_env / "bin/python"'
    if old_env not in blocks[11]:
        raise ValueError("Converter environment source changed; review its isolation before rebuilding.")
    blocks[11] = blocks[11].replace(old_env, '    conversion_python = Path(sys.executable)  # already in the isolated training environment')
    header = '''import faulthandler
import importlib.metadata as metadata
import os
import subprocess
import sys
from pathlib import Path
working = Path("/kaggle/working")
pins = {"transformers": "4.57.6", "peft": "0.18.0", "accelerate": "1.12.0", "safetensors": "0.7.0"}
faulthandler.dump_traceback_later(120, repeat=True)
'''
    return header + "\n" + (ROOT / "scripts/logo_training_progress.py").read_text(encoding="utf-8") + "\n\n".join(blocks[1:12])


def build_notebook():
    cells = []
    def add(kind, source):
        source = textwrap.dedent(source).strip() + "\n"
        item = {"cell_type": kind, "id": "logo-" + hashlib.sha256(source.encode()).hexdigest()[:12], "metadata": {}, "source": source.splitlines(keepends=True)}
        if kind == "code": item.update(execution_count=None, outputs=[])
        cells.append(item)
    add("markdown", '''
    # FRIDAY · Small SVG logo specialist · Kaggle notebook v2.2.1

    **Qwen2.5-Coder-1.5B-Instruct → fresh LoRA → optional Q4_K_M GGUF.**
    Import this notebook, attach your private `logo_dataset.zip`, enable Internet
    and a compatible CUDA GPU with at least12GB VRAM, then Run All.

    This version fixes shared-environment Gradio/Diffusers conflicts: model
    packages are installed in a **separate venv**; only the existing Kaggle Torch
    and its declared dependencies are reused through package links. No global package is
    upgraded, downgraded or uninstalled. TensorFlow/Flax are disabled in the worker.

    Version2.1 also avoids `ensurepip`: the kernel's existing pip seeds only the
    owned runtime using `--python`. A failed version2 setup can be repaired in
    place by running the updated helper-definition cell and setup cell again.
    Existing outputs are not deleted; bootstrap errors include their log output.

    Version2.2 adds named stages, per-sample starts, real token progress and a
    read-only worker/GPU heartbeat. A live process is not proof of training progress.
    Before optimizer training, a wait longer than120seconds also prints a Python
    stack snapshot. Its `Timeout` heading is diagnostic; it does not kill the worker.
    Keep the version2.1 notebook for its existing runs/checkpoints: this worker's
    source fingerprint changes. Do not change or restart a progressing active job.

    Version2.2.1 checks the host's CUDA-enabled Torch and a tiny CUDA operation
    **before** creating the runtime or installing model packages. A CPU-only host
    now stops immediately with GPU-session recovery instructions. Check Session
    options → Accelerator; preserve outputs before changing/restarting sessions.

    **If an earlier notebook is already training successfully, let it finish.**
    Save/download its outputs and checkpoints before ending that session.
    Use this version in a fresh session; do not start a second run on the same GPU.
    The notebook uses text→SVG examples, not image inputs or the older VL adapter.
    No Hub push, provider API, account login or automatic publication occurs.
    ''')
    add("markdown", "## 1 · Isolated setup\nSetup checks its own dependencies with `pip check` and verifies CUDA in a child process. Your notebook kernel's Gradio/Diffusers/Pillow installation is left unchanged.")
    add("code", (ROOT / "scripts/logo_training_environment.py").read_text(encoding="utf-8"))
    add("code", (ROOT / "scripts/logo_training_progress.py").read_text(encoding="utf-8"))
    add("code", '''
    ENV_DIR = Path(tempfile.gettempdir()) / "friday-logo-runtime/v2"
    ENVIRONMENT_PYTHON, DEPENDENCY_REPORT = prepare_training_environment(ENV_DIR)
    ''')
    add("markdown", '''
    ## 2 · Parameters
    Defaults train three epochs on one GPU. `MAX_STEPS=2` makes a labeled short
    smoke run. Optional merge/GGUF export runs **after** saving the adapter ZIP.
    `RESUME_CHECKPOINT` accepts only your own checkpoint with matching recipe/data.
    ''')
    add("code", '''
    from datetime import datetime, timezone
    DATASET_PATH = None
    SEED = 42
    MAX_SEQUENCE_LENGTH = 2048
    EPOCHS = 3
    LEARNING_RATE = 1e-4
    LORA_RANK = 16
    GRADIENT_ACCUMULATION = 16
    MAX_STEPS = -1
    EVALUATION_SAMPLES = 4
    GENERATION_TOKENS = 1536
    ALLOW_REJECTED_ROWS = False
    RESUME_CHECKPOINT = None
    EXPORT_MERGED = True
    EXPORT_GGUF = True
    RUN_DIR = Path("/kaggle/working") / ("friday-logo-" + datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f"))
    RUN_DIR.mkdir(exist_ok=False)
    PARAMETERS = {name: globals()[name] for name in ["DATASET_PATH", "SEED", "MAX_SEQUENCE_LENGTH", "EPOCHS", "LEARNING_RATE", "LORA_RANK", "GRADIENT_ACCUMULATION", "MAX_STEPS", "EVALUATION_SAMPLES", "GENERATION_TOKENS", "ALLOW_REJECTED_ROWS", "RESUME_CHECKPOINT", "EXPORT_MERGED", "EXPORT_GGUF"]}
    PARAMETERS.update(runDir=str(RUN_DIR), dependencyReport=str(DEPENDENCY_REPORT))
    PARAMETER_FILE = RUN_DIR / "notebook-parameters.json"
    PARAMETER_FILE.write_text(json.dumps(PARAMETERS, indent=2))
    print("Output:", RUN_DIR)
    ''')
    add("markdown", '''
    ## 3 · Training program
    The self-contained worker below reads bounded ZIP/JSONL data without executing
    archive code. It validates SVG, groups matching geometry before an80/10/10
    split, masks prompt/padding loss, retains complete targets, records baseline
    samples, trains a new LoRA and saves validation-selected epoch checkpoints.
    Held-out/fictional-brief outputs, loss, XML validity and geometry matches are
    reported honestly. Valid SVG is not a professional-design quality score.
    You may collapse the next code cell after running it; it only writes the worker.
    ''')
    add("code", "WORKER_SOURCE = " + repr(build_worker_source()) + '\nWORKER_FILE = RUN_DIR / "train_logo.py"\nWORKER_FILE.write_text(WORKER_SOURCE, encoding="utf-8")\nprint("Training program written:", WORKER_FILE)')
    add("markdown", '''
    ## 4 · Run training and optional export
    Live logs appear below and are retained in `training.log`. Stage/sample starts
    print before long operations; token progress appears about every10seconds
    when decoder steps occur. Every30seconds the parent reports process liveness
    and a bounded read-only GPU query, also saved in `worker-status.json`. A live
    process or nonzero GPU utilization alone does not prove optimizer progress.
    A Python stack snapshot prints every120seconds until optimizer training starts;
    its `Timeout` heading reports a diagnostic snapshot, not an automatic kill.
    Stop/interrupt sends
    SIGINT to this run's process group; training attempts to save an incomplete
    adapter, and existing full checkpoints remain available. If graceful stop
    exceeds30seconds, the owned process group is terminated. No duration or
    memory/quality result is promised before this real GPU run.
    ''')
    add("code", '''
    import signal
    import time
    process = None
    LOG_FILE = RUN_DIR / "training.log"
    try:
        with LOG_FILE.open("a", encoding="utf-8") as log:
            process = subprocess.Popen([str(ENVIRONMENT_PYTHON), "-I", "-u", str(WORKER_FILE), str(PARAMETER_FILE)], env=isolated_child_environment(), cwd=RUN_DIR, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", bufsize=1, start_new_session=True)
            if process.stdout is None:
                raise RuntimeError("The training worker has no output stream.")
            with WorkerHeartbeat(process, RUN_DIR / "worker-status.json") as monitor:
                for line in process.stdout:
                    monitor.note(line)
                    print(line, end="", flush=True)
                    log.write(line); log.flush()
                code = process.wait()
            if code != 0:
                raise RuntimeError("Training/export exited with code " + str(code) + ". Inspect " + str(LOG_FILE) + "; already saved adapters/checkpoints are kept.")
    except KeyboardInterrupt:
        if process is not None and process.poll() is None:
            print("Stopping this run; allowing checkpoint/adapter cleanup…")
            os.killpg(process.pid, signal.SIGINT)
            try: process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGTERM)
                try: process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL); process.wait()
        raise
    finally:
        if process is not None and process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL); process.wait()
    ''')
    add("markdown", '''
    ## 5 · Review and download
    Download the adapter ZIP, comparison/evaluation files, and optional
    `friday-logo-coder-q4_k_m.gguf` + `gguf-manifest.json` from this run's Kaggle
    output folder. Save outputs before ending the session. If optional conversion
    failed, the adapter was already saved; inspect the log before retrying export.
    Keep `checkpoints/` and the training manifest for a resumed run. Do not use an
    incomplete or smoke artifact as a completed training. The older recipe-v1
    checkpoint fingerprint is intentionally different; do not force-resume it.
    ''')
    add("code", '''
    from IPython.display import FileLink, HTML, display
    for name in ["friday-logo-coder-adapter.zip", "comparison.html", "evaluation.json", "friday-logo-coder-q4_k_m.gguf", "gguf-manifest.json", "training.log"]:
        artifact = RUN_DIR / name
        if artifact.is_file(): display(FileLink(str(artifact)))
    comparison_file = RUN_DIR / "comparison.html"
    if comparison_file.is_file(): display(HTML(comparison_file.read_text(encoding="utf-8")))
    print("Output folder:", RUN_DIR)
    ''')
    add("markdown", '''
    ## Verification limits and sources
    Authoring checks cover code, dependency-isolation planning and the real data
    boundary. They are not a Kaggle training/conversion run or an MX250 benchmark.
    The small specialist's final RAM use, speed, quality and quantized behavior
    must be measured after training. No model is installed into FRIDAY here.

    - [Base model](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct)
    - [Trainer4.57.6](https://github.com/huggingface/transformers/blob/v4.57.6/src/transformers/trainer.py)
    - [PEFT0.18.0](https://github.com/huggingface/peft/tree/v0.18.0)
    - [Python venv](https://docs.python.org/3/library/venv.html)
    - [pip: managing another interpreter](https://pip.pypa.io/en/stable/topics/python-option/)
    - [Pinned llama.cpp](https://github.com/ggml-org/llama.cpp/tree/4762ad7316dcdec20016ab5985fb46a27902204d)
    ''')
    return {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}}, "nbformat": 4, "nbformat_minor": 5}


if __name__ == "__main__":
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    DESTINATION.write_text(json.dumps(build_notebook(), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(DESTINATION)
