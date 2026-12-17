import ast
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SCRIPTS = Path(__file__).parents[1]
data = load("logo_training_helpers", SCRIPTS / "logo_training_data.py")
builder = load("logo_training_notebook_builder", SCRIPTS / "build_logo_training_notebook.py")
SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path d="M0 0h40v40z" fill="#FFFFFF"/></svg>'


def row(identity, svg=SVG, prompt=None):
    return {"id": identity, "conversations": [{"from": "system", "value": "Draw a monochrome SVG."}, {"from": "human", "value": prompt or "Draw the mark " + identity}, {"from": "gpt", "value": "```xml\n" + svg + "\n```"}]}


class ChatTokenizer:
    """Character tokenizer tests label boundaries, not the actual Qwen tokenizer."""
    def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=False):
        return "".join("[" + m["role"] + "]" + m["content"] + "[END]" for m in messages) + ("[assistant]" if add_generation_prompt else "")
    def __call__(self, text, add_special_tokens=False):
        return {"input_ids": list(text.encode())}


class LogoNotebookTests(unittest.TestCase):
    def test_plain_and_fenced_svg_and_rejection(self):
        self.assertEqual(data.checked_svg("```xml\n" + SVG + "\n```"), SVG)
        self.assertEqual(data.checked_svg(SVG), SVG)
        for bad in [SVG[:-6], SVG + SVG, "Look: " + SVG, SVG.replace("<path", "<script"), SVG.replace('fill="#FFFFFF"', 'onload="bad()"'), SVG.replace('#FFFFFF', '#f00'), '<!DOCTYPE svg>' + SVG, '<svg viewBox="0 0 512 512"/>']:
            with self.subTest(svg=bad[:30]), self.assertRaises(ValueError):
                data.checked_svg(bad)

    def test_color_title_and_whitespace_variants_share_geometry(self):
        other = SVG.replace('#FFFFFF', '#000000').replace('<path', '<title>Different title</title>\n<path')
        self.assertEqual(data.geometry_hash(SVG), data.geometry_hash(other))
        self.assertNotEqual(data.geometry_hash(SVG), data.geometry_hash(SVG.replace('h40', 'h50')))

    def test_split_is_deterministic_disjoint_and_keeps_duplicate_geometry(self):
        source = [row(str(i), SVG.replace('h40', 'h' + str(i + 5))) for i in range(40)]
        source.append(row('color-variant', SVG.replace('h40', 'h5').replace('#FFFFFF', '#000000')))
        records, rejected = data.prepare_rows("\n".join(map(json.dumps, source)))
        self.assertEqual(rejected, [])
        split = data.grouped_split(records)
        self.assertEqual(split, data.grouped_split(records))
        self.assertEqual(sum(map(len, split.values())), len(source))
        parts = list(split.values())
        for i, first in enumerate(parts):
            for second in parts[i+1:]:
                self.assertFalse({r['group'] for r in first} & {r['group'] for r in second})

    def test_invalid_or_image_examples_are_reported(self):
        bad = row('bad'); bad['images'] = ['photo.png']
        records, rejected = data.prepare_rows(json.dumps(row('valid')) + '\n' + json.dumps(bad) + '\nnot-json')
        self.assertEqual(len(records), 1)
        self.assertEqual(len(rejected), 2)

    def test_conflicting_prompt_and_duplicate_ids_reported(self):
        first = row('one', prompt='Draw this same mark')
        second = row('two', SVG.replace('h40', 'h90'), prompt='Draw this same mark')
        records, rejected = data.prepare_rows('\n'.join(map(json.dumps, [first, second, first])))
        self.assertEqual(len(records), 1)
        self.assertEqual(len(rejected), 2)

    def test_zip_ignores_python_and_reads_only_the_selected_jsonl(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'logo_dataset.zip'
            text = json.dumps(row('safe'))
            with zipfile.ZipFile(path, 'w') as z:
                z.writestr('nested/' + data.TEXT_DATASET, text)
                z.writestr('do-not-execute.py', 'raise SystemExit("unsafe")')
            self.assertEqual(data.read_text_dataset(path), text)
            self.assertFalse((Path(tmp) / 'do-not-execute.py').exists())

    def test_zip_path_ambiguity_and_size_limits(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'logo_dataset.zip'
            for names in [['../unsafe.py', data.TEXT_DATASET], [data.TEXT_DATASET, 'nested/' + data.TEXT_DATASET]]:
                with zipfile.ZipFile(path, 'w') as z:
                    for name in names: z.writestr(name, '{}')
                with self.assertRaises(ValueError): data.read_text_dataset(path)
            file = Path(tmp) / data.TEXT_DATASET
            file.write_text('{}')
            self.assertEqual(data.find_dataset(tmp), file)
            other = Path(tmp) / 'other'; other.mkdir()
            (other / data.TEXT_DATASET).write_text('{}')
            with self.assertRaises(ValueError): data.find_dataset(tmp)

    def test_assistant_only_labels_preserve_complete_target_and_end_token(self):
        records, _ = data.prepare_rows(json.dumps(row('one')))
        encoded = data.tokenize_example(records[0], ChatTokenizer(), 2000)
        supervised = bytes(token for token in encoded['labels'] if token != -100).decode()
        self.assertEqual(supervised, SVG + '[END]')
        self.assertTrue(encoded['labels'][0] == -100)
        self.assertEqual(encoded['attention_mask'], [1] * len(encoded['input_ids']))
        self.assertIsNone(data.tokenize_example(records[0], ChatTokenizer(), 20))

    def test_token_boundary_drift_fails_closed(self):
        class BrokenTokenizer(ChatTokenizer):
            def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=False):
                return super().apply_chat_template(messages, tokenize, add_generation_prompt) + ('broken' if add_generation_prompt else '')
        records, _ = data.prepare_rows(json.dumps(row('one')))
        with self.assertRaises(ValueError): data.tokenize_example(records[0], BrokenTokenizer(), 2000)

    def test_notebook_is_reproducible_and_every_code_cell_compiles(self):
        notebook = builder.build_notebook()
        self.assertEqual(notebook, builder.build_notebook())
        self.assertEqual(notebook['nbformat'], 4)
        ids = set()
        for cell in notebook['cells']:
            self.assertNotIn(cell['id'], ids); ids.add(cell['id'])
            self.assertIsInstance(cell['source'], list)
            if cell['cell_type'] == 'code':
                compile(''.join(cell['source']), cell['id'], 'exec')
                self.assertIsNone(cell['execution_count'])
                self.assertEqual(cell['outputs'], [])
        all_code = builder.build_worker_source()
        compile(all_code, '<isolated-training-worker>', 'exec')
        tree = ast.parse(all_code)
        self.assertFalse(any(isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ('eval', 'exec') for node in ast.walk(tree)))
        self.assertIn('push_to_hub=False', all_code)
        self.assertIn('safe_serialization=True', all_code)
        self.assertIn('trust_remote_code=False', all_code)
        self.assertLess(all_code.index('adapter_zip ='), all_code.index('merge_and_unload'))
        self.assertIn('"laptopInferenceTested": False', all_code)

    def test_notebook_collator_masks_only_padding_and_preserves_real_eos(self):
        import math
        from types import SimpleNamespace
        notebook = builder.build_notebook()
        all_code = builder.build_worker_source()
        function = next(n for n in ast.parse(all_code).body if isinstance(n, ast.FunctionDef) and n.name == 'collate_logo_batch')
        namespace = {'math': math, 'tokenizer': SimpleNamespace(pad_token_id=9), 'torch': SimpleNamespace(long='long', tensor=lambda data, dtype: data)}
        exec(compile(ast.Module(body=[function], type_ignores=[]), '<trusted-notebook-collator>', 'exec'), namespace)
        output = namespace['collate_logo_batch']([
            {'input_ids': [1, 2, 9], 'attention_mask': [1, 1, 1], 'labels': [-100, 2, 9]},
            {'input_ids': [1, 3], 'attention_mask': [1, 1], 'labels': [-100, 3]},
        ])
        self.assertEqual(len(output['input_ids'][0]), 8)
        self.assertEqual(output['labels'][0][:3], [-100, 2, 9])
        self.assertEqual(output['labels'][0][3:], [-100] * 5)
        self.assertEqual(output['attention_mask'][1][2:], [0] * 6)
        self.assertEqual(output['input_ids'][1][2:], [9] * 6)


if __name__ == '__main__':
    unittest.main()
