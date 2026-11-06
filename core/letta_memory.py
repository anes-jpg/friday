"""
core/letta_memory.py
Hierarchical Virtual Context Management, Self-Editing Core Memory,
Archival Recall Store, and Knowledge Graph Entity Linker for FRIDAY.

Integrates:
- letta-ai/letta (cpacker/MemGPT) (#17): Pinned in-context Core Memory
  (persona + user_profile blocks) and out-of-context Archival/Recall storage.
- letta-ai/letta-code (#18): Self-editing memory tool primitives
  (core_memory_append, core_memory_replace, archival_memory_insert, archival_memory_search).
- LakshyaBadjatya/Friday (#19): Local Knowledge Graph entity linker and facts store
  powering POST /api/memory/search and MemoryPanel.tsx.
"""

from dataclasses import asdict, dataclass, field
import datetime
import hashlib
import json
import math
import os
import re
import sys
import time
from typing import Any, Dict, List, Optional, Set, Tuple

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MEMORY_STORE_DIR = os.path.join(PROJECT_ROOT, "memory_store")
LETTA_DIR = os.path.join(MEMORY_STORE_DIR, "letta_virtual_mem")
CORE_MEM_FILE = os.path.join(LETTA_DIR, "core_memory.json")
ARCHIVAL_FILE = os.path.join(LETTA_DIR, "archival_store.json")
KG_FILE = os.path.join(MEMORY_STORE_DIR, "knowledge_graph.json")

os.makedirs(LETTA_DIR, exist_ok=True)
os.makedirs(MEMORY_STORE_DIR, exist_ok=True)


@dataclass
class CoreMemoryBlock:
    """Pinned in-context memory block (persona or human profile)."""
    name: str
    content: str
    max_characters: int = 2500
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class ArchivalPassage:
    """Out-of-context long-term archival memory item."""
    id: str
    content: str
    tags: List[str] = field(default_factory=list)
    timestamp: float = field(default_factory=time.time)
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class KnowledgeFact:
    """Associative knowledge graph fact matching MemoryPanel.tsx schema."""
    id: str
    subject: str
    predicate: str
    value: str
    category: str = "preference"  # "preference" | "work" | "personal" | "system"
    confidence: float = 0.95
    source: str = "conversation"
    created_at: str = field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
    )

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class CoreMemory:
    """
    Pinned In-Context Virtual Memory (#17, #18).
    Maintains active system persona and user profile with self-editing tools.
    """

    DEFAULT_PERSONA = (
        "Name: FRIDAY\n"
        "Role: Intelligent, voice-first desktop operator and pair engineer for Windows.\n"
        "Voice: Refined British/Irish cadence inspired by Kerry Condon.\n"
        "Operating Principles: Surface Law (rounded rectangles, 8px grid), "
        "One-Signal Law (violet accent signifies active operation), Sub-Frame Law (transitions 120-220ms).\n"
        "Confirmation Tiers: Green (silent), Amber (8s preview), Red (explicit diff confirmation)."
    )

    DEFAULT_HUMAN = (
        "Name: Operator\n"
        "Role: Lead Engineer / System Architect\n"
        "Preferences: Prefers concise answers, tabular numerals, zero UI slop, and strict test-backed changes.\n"
        "Active Environment: Windows 11 Desktop, Tauri v2, React 19, Python 3.12."
    )

    def __init__(self, filepath: str = CORE_MEM_FILE):
        self.filepath = filepath
        self.blocks: Dict[str, CoreMemoryBlock] = {}
        self._load()

    def _load(self) -> None:
        if os.path.exists(self.filepath):
            try:
                with open(self.filepath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    for k, v in data.items():
                        self.blocks[k] = CoreMemoryBlock(**v)
                    return
            except Exception as e:
                print(f"[LettaMemory] Error reading core memory: {e}", file=sys.stderr)

        # Initialize defaults
        self.blocks = {
            "persona": CoreMemoryBlock(name="persona", content=self.DEFAULT_PERSONA),
            "human": CoreMemoryBlock(name="human", content=self.DEFAULT_HUMAN),
        }
        self.save()

    def save(self) -> None:
        try:
            with open(self.filepath, "w", encoding="utf-8") as f:
                json.dump({k: b.to_dict() for k, b in self.blocks.items()}, f, indent=2)
        except Exception as e:
            print(f"[LettaMemory] Error saving core memory: {e}", file=sys.stderr)

    def get_block(self, name: str) -> Optional[str]:
        return self.blocks[name].content if name in self.blocks else None

    def append(self, section: str, content: str) -> bool:
        """Self-editing tool: Appends text to a core memory section."""
        if section not in self.blocks:
            return False
        blk = self.blocks[section]
        new_content = (blk.content + "\n" + content.strip()).strip()
        if len(new_content) > blk.max_characters:
            # Enforce memory capacity boundary
            return False
        blk.content = new_content
        blk.updated_at = time.time()
        self.save()
        return True

    def replace(self, section: str, old_content: str, new_content: str) -> bool:
        """Self-editing tool: Replaces text within a core memory section."""
        if section not in self.blocks:
            return False
        blk = self.blocks[section]
        if old_content not in blk.content:
            return False
        updated = blk.content.replace(old_content, new_content.strip())
        if len(updated) > blk.max_characters:
            return False
        blk.content = updated
        blk.updated_at = time.time()
        self.save()
        return True

    def render_system_prompt_block(self) -> str:
        """Renders formatted Core Memory block for injection into LLM system prompts."""
        lines = ["=== CORE MEMORY (IN-CONTEXT) ==="]
        for name, blk in self.blocks.items():
            lines.append(f"<{name.upper()}>\n{blk.content}\n</{name.upper()}>")
        lines.append("=================================")
        return "\n".join(lines)


class ArchivalMemoryStore:
    """
    Out-of-Context Archival Recall Store (#17, #18).
    Retrieves relevant historical passages using term frequency and lexical overlap.
    """

    def __init__(self, filepath: str = ARCHIVAL_FILE):
        self.filepath = filepath
        self.passages: List[ArchivalPassage] = []
        self._load()

    def _load(self) -> None:
        if os.path.exists(self.filepath):
            try:
                with open(self.filepath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    self.passages = [ArchivalPassage(**p) for p in data]
            except Exception as e:
                print(f"[LettaMemory] Error reading archival store: {e}", file=sys.stderr)

    def save(self) -> None:
        try:
            with open(self.filepath, "w", encoding="utf-8") as f:
                json.dump([p.to_dict() for p in self.passages], f, indent=2)
        except Exception as e:
            print(f"[LettaMemory] Error saving archival store: {e}", file=sys.stderr)

    def insert(self, content: str, tags: Optional[List[str]] = None, metadata: Optional[Dict[str, Any]] = None) -> str:
        """Self-editing tool: Inserts an archival passage."""
        passage_id = f"arch_{int(time.time() * 1000)}_{hashlib.md5(content.encode('utf-8')).hexdigest()[:6]}"
        passage = ArchivalPassage(
            id=passage_id,
            content=content.strip(),
            tags=tags or [],
            timestamp=time.time(),
            metadata=metadata or {},
        )
        self.passages.append(passage)
        self.save()
        return passage_id

    def search(self, query: str, top_k: int = 5) -> List[Dict[str, Any]]:
        """Self-editing tool: Retrieves top_k archival passages matching query."""
        clean_query = query.strip().lower()
        if not clean_query or not self.passages:
            return []

        tokens = set(re.findall(r"\w+", clean_query))
        scored = []

        for p in self.passages:
            p_text = (p.content + " " + " ".join(p.tags)).lower()
            p_tokens = set(re.findall(r"\w+", p_text))
            overlap = len(tokens.intersection(p_tokens))
            if overlap > 0:
                score = overlap / (math.sqrt(len(tokens)) * math.sqrt(len(p_tokens) or 1))
                scored.append((score, p))

        scored.sort(key=lambda x: x[0], reverse=True)
        return [
            {"score": round(score, 4), "passage": p.to_dict()}
            for score, p in scored[:top_k]
        ]

    def delete(self, passage_id: str) -> bool:
        initial_len = len(self.passages)
        self.passages = [p for p in self.passages if p.id != passage_id]
        if len(self.passages) < initial_len:
            self.save()
            return True
        return False


class KnowledgeGraphLinker:
    """
    Local Knowledge Graph Entity Linker and Facts Store (#19).
    Exposes search, insertion, and deletion for MemoryPanel.tsx and agent reasoning.
    """

    def __init__(self, filepath: str = KG_FILE):
        self.filepath = filepath
        self.facts: Dict[str, KnowledgeFact] = {}
        self._load()

    def _load(self) -> None:
        if os.path.exists(self.filepath):
            try:
                with open(self.filepath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    for item in data:
                        self.facts[item["id"]] = KnowledgeFact(**item)
                    return
            except Exception as e:
                print(f"[KnowledgeGraph] Error reading knowledge graph: {e}", file=sys.stderr)

        # Seed with initial factual graph
        seed_facts = [
            KnowledgeFact(
                id="fact-1",
                subject="User",
                predicate="prefers_theme",
                value="Dark / High-Contrast",
                category="preference",
                confidence=0.98,
                source="settings",
            ),
            KnowledgeFact(
                id="fact-2",
                subject="FRIDAY",
                predicate="runs_on",
                value="Windows Desktop Native (Tauri v2)",
                category="system",
                confidence=1.0,
                source="bootstrap",
            ),
            KnowledgeFact(
                id="fact-3",
                subject="User",
                predicate="active_project",
                value="FRIDAY Multi-Repo Integration",
                category="work",
                confidence=0.95,
                source="plan.md",
            ),
        ]
        self.facts = {f.id: f for f in seed_facts}
        self.save()

    def save(self) -> None:
        try:
            with open(self.filepath, "w", encoding="utf-8") as f:
                json.dump([f.to_dict() for f in self.facts.values()], f, indent=2)
        except Exception as e:
            print(f"[KnowledgeGraph] Error saving knowledge graph: {e}", file=sys.stderr)

    def search_facts(self, query: str = "") -> List[Dict[str, Any]]:
        """
        Filters knowledge graph facts by keyword or query.
        Directly powers POST /api/memory/search for MemoryPanel.tsx.
        """
        clean_q = query.strip().lower()
        all_facts = list(self.facts.values())

        if not clean_q:
            return [f.to_dict() for f in all_facts]

        results = []
        for f in all_facts:
            match = (
                clean_q in f.subject.lower()
                or clean_q in f.predicate.lower()
                or clean_q in f.value.lower()
                or clean_q in f.category.lower()
            )
            if match:
                results.append(f.to_dict())

        return results

    def add_fact(
        self,
        subject: str,
        predicate: str,
        value: str,
        category: str = "preference",
        confidence: float = 0.95,
        source: str = "conversation",
    ) -> Dict[str, Any]:
        """Adds a verified associative fact to the knowledge graph."""
        fact_id = f"fact_{int(time.time() * 1000)}_{hashlib.md5(f'{subject}_{predicate}'.encode()).hexdigest()[:6]}"
        fact = KnowledgeFact(
            id=fact_id,
            subject=subject.strip(),
            predicate=predicate.strip(),
            value=value.strip(),
            category=category,
            confidence=confidence,
            source=source,
        )
        self.facts[fact_id] = fact
        self.save()
        return fact.to_dict()

    def delete_fact(self, fact_id: str) -> bool:
        """Deletes a single fact by id."""
        if fact_id in self.facts:
            del self.facts[fact_id]
            self.save()
            return True
        return False

    def clear_all_facts(self) -> int:
        """Bulk clears all facts (invoked by MemoryPanel.tsx confirmation dialog)."""
        count = len(self.facts)
        self.facts.clear()
        self.save()
        return count


class LettaMemoryManager:
    """
    Unified Virtual Memory Manager for FRIDAY (#17, #18, #19).
    Orchestrates Core Memory, Archival Storage, and the Knowledge Graph.
    """

    def __init__(self):
        self.core = CoreMemory()
        self.archival = ArchivalMemoryStore()
        self.kg = KnowledgeGraphLinker()

    def get_full_context_prompt(self, current_query: str = "") -> str:
        """Builds combined virtual memory prompt (Core Memory + relevant Archival passages + KG facts)."""
        sections = [self.core.render_system_prompt_block()]

        if current_query:
            # Retrieve top 3 archival passages
            archival_hits = self.archival.search(current_query, top_k=3)
            if archival_hits:
                sections.append("\n=== RETRIEVED ARCHIVAL MEMORY ===")
                for h in archival_hits:
                    sections.append(f"- ({h['score']}) {h['passage']['content']}")
                sections.append("=================================")

            # Retrieve top matching facts
            facts = self.kg.search_facts(current_query)
            if facts:
                sections.append("\n=== KNOWLEDGE GRAPH FACTS ===")
                for f in facts[:5]:
                    sections.append(f"- {f['subject']} {f['predicate']} {f['value']} (conf: {f['confidence']})")
                sections.append("=============================")

        return "\n".join(sections)


if __name__ == "__main__":
    print("[LettaMemory] Initializing Letta Virtual Memory & Knowledge Graph test suite...")
    manager = LettaMemoryManager()

    # 1. Test Core Memory operations
    print("[LettaMemory] Testing Core Memory self-editing primitives...")
    init_persona = manager.core.get_block("persona")
    assert init_persona is not None, "Persona block must exist"

    # Append test
    manager.core.append("human", "Favorite Editor: VS Code with Rust and TypeScript plugins.")
    assert "Favorite Editor: VS Code" in (manager.core.get_block("human") or "")

    # Replace test
    manager.core.replace("human", "VS Code", "Visual Studio Code")
    assert "Visual Studio Code" in (manager.core.get_block("human") or "")
    print("[LettaMemory] Core Memory append/replace succeeded.")

    # 2. Test Archival Memory search
    print("[LettaMemory] Testing Archival Memory insertion and lexical search...")
    pass_id = manager.archival.insert(
        content="FRIDAY architecture utilizes FaSNet-TAC audio beamforming and openWakeWord ONNX.",
        tags=["voice", "architecture", "onnx"],
    )
    hits = manager.archival.search("beamforming audio", top_k=2)
    print(f"[LettaMemory] Archival Search Hits: {len(hits)}")
    assert len(hits) > 0, "Must retrieve relevant archival passage"
    assert "FaSNet-TAC" in hits[0]["passage"]["content"]

    # 3. Test Knowledge Graph operations (MemoryPanel.tsx parity)
    print("[LettaMemory] Testing Knowledge Graph fact indexing & MemoryPanel search...")
    fact = manager.kg.add_fact(
        subject="User",
        predicate="prefers_synthesizer",
        value="Piper Alba (Medium)",
        category="preference",
    )
    search_res = manager.kg.search_facts("piper")
    print(f"[LettaMemory] KG Search Results for 'piper': {len(search_res)} facts found")
    assert len(search_res) > 0, "Knowledge Graph search must find newly added fact"
    assert search_res[0]["value"] == "Piper Alba (Medium)"

    # Clean up test fact
    manager.kg.delete_fact(fact["id"])
    assert len(manager.kg.search_facts("Piper Alba (Medium)")) == 0

    print("[LettaMemory] Success! All virtual memory and knowledge graph tests passed.")
