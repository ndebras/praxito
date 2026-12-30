"""The public Claude skills (plugins/praxito) speak of tools, fields and filters that exist."""

import asyncio
import json
import re
from pathlib import Path

import pytest
import yaml

from praxis.mcp.server import build_server
from praxis.settings import Settings

from .conftest import McpClient

ROOT = Path(__file__).parents[3]
PLUGIN = ROOT / "plugins" / "praxito"
SKILLS = sorted((PLUGIN / "skills").iterdir())
# Words in snake_case that are fields of answers, not of tools.
ANSWER_FIELDS = {"today_tasks", "next_cursor"}


def known_words() -> set[str]:
    tools = asyncio.run(build_server(Settings(), None).list_tools())
    names = {tool.name for tool in tools}
    fields = set(re.findall(r'"([a-z]+(?:_[a-z]+)+)"', json.dumps([t.input_schema for t in tools])))
    return names | fields | ANSWER_FIELDS


@pytest.mark.parametrize("skill", SKILLS, ids=lambda path: path.name)
def test_skill_is_valid(skill: Path) -> None:
    _, header, body = (skill / "SKILL.md").read_text().split("---\n", 2)
    meta = yaml.safe_load(header)
    assert set(meta) == {"name", "description"}
    assert meta["name"] == skill.name
    assert re.fullmatch(r"[a-z0-9-]{1,64}", meta["name"])
    assert 0 < len(meta["description"]) <= 1024
    assert "<" not in meta["description"]
    words = set(re.findall(r"`([a-z]+(?:_[a-z]+)+)`", body))
    assert words <= known_words()


def test_filters_of_the_guide_are_valid(mcp: McpClient) -> None:
    for project in ("Work", "Home"):
        mcp.call("manage_project", action="create", name=project)
    text = (PLUGIN / "skills" / "praxito-guide" / "SKILL.md").read_text()
    queries = re.findall(r"^- [^`\n]+: `([^`]+)`$", text.split("## Filters")[1], re.MULTILINE)
    assert len(queries) >= 5
    for query in queries:
        answer = mcp.call("run_filter", query=query)
        assert not answer["error"], answer["summary"]


def test_marketplace_lists_the_plugin() -> None:
    market = json.loads((ROOT / ".claude-plugin" / "marketplace.json").read_text())
    (entry,) = market["plugins"]
    manifest = json.loads((PLUGIN / ".claude-plugin" / "plugin.json").read_text())
    assert entry["name"] == manifest["name"]
    assert (ROOT / entry["source"]).resolve() == PLUGIN
