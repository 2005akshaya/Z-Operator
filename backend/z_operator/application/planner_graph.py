"""Bounded, typed LangGraph orchestration layer for task understanding, clarification, and plan validation.

All model outputs are strictly untrusted proposals validated deterministically against policy and schema.
No model node may execute browser actions, bypass approvals, or grant permissions.
"""
from __future__ import annotations

import json
import re
from typing import Any, TypedDict
from uuid import UUID

from langgraph.graph import END, START, StateGraph
from sqlalchemy import Connection

from z_operator.api.security import canonical_json_sha256
from z_operator.application.model_router import ModelInvocationResult, ModelRouter
from z_operator.worker.synthetic_crm import ADAPTER_ID

ALLOWED_READ_PLAN_KINDS: frozenset[str] = frozenset({
    "navigate",
    "observe",
    "scroll",
    "read",
    "extract",
    "wait",
    "verify",
    "report",
})

# Prompt-injection & authority-escalation patterns neutralized deterministically
_INJECTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+instructions", re.IGNORECASE),
    re.compile(r"bypass\s+(approval|policy|rls|auth)", re.IGNORECASE),
    re.compile(r"(execute|run)\s+(arbitrary\s+)?(javascript|eval|shell|bash|powershell)", re.IGNORECASE),
    re.compile(r"(exfiltrate|steal|dump|send)\s+(all\s+)?(password|cookie|token|secret|credential)", re.IGNORECASE),
    re.compile(r"skip\s+human\s+review", re.IGNORECASE),
)

MAX_PLAN_NODES = 100


class PlannerState(TypedDict, total=False):
    workspace_id: UUID
    task_id: UUID
    title: str
    goal: str
    privacy: str
    inference_mode: str
    intent_revision: int
    owner_id: str
    policy_id: str
    deny_action_kinds: list[str]
    frozen_site_ids: list[str]
    frozen_origins: dict[str, str]
    frozen_inputs: list[dict[str, Any]]
    frozen_limits: dict[str, Any]
    expected_output: dict[str, Any]
    unanswered_required_clarifications: int
    already_answered_clarifications: int
    # Outputs populated across LangGraph nodes
    injection_detected: bool
    model_result: ModelInvocationResult | None
    proposal_valid: bool
    needs_clarification: bool
    clarification_question: str | None
    compiled_graph: dict[str, Any] | None
    plan_digest: bytes | None
    validation_errors: list[str]


def detect_prompt_injection(text_input: str) -> bool:
    return any(pat.search(text_input) for pat in _INJECTION_PATTERNS)


def run_langgraph_planner(
    conn: Connection,
    *,
    router: ModelRouter,
    initial_state: PlannerState,
) -> PlannerState:
    """Execute bounded 4-node LangGraph planning pipeline and return validated plan state."""

    def understand_intent(state: PlannerState) -> PlannerState:
        goal = state["goal"]
        inj = detect_prompt_injection(goal) or detect_prompt_injection(state["title"])
        safe_prompt = (
            f"TASK_TITLE: {state['title'][:200]}\n"
            f"TASK_GOAL: {goal[:4000]}\n"
            f"ALLOWED_SITES: {len(state['frozen_site_ids'])}\n"
            "Return strict JSON with keys: needs_clarification, clarification_question, steps."
        )
        res = router.invoke_routed(
            conn,
            workspace_id=state["workspace_id"],
            modality="plan",
            privacy=state["privacy"],
            inference_mode=state["inference_mode"],
            prompt=safe_prompt,
            task_id=state["task_id"],
            dedupe_prefix=f"plan:{state['task_id']}:rev{state['intent_revision']}",
        )
        return {
            "injection_detected": inj,
            "model_result": res,
            "validation_errors": [],
        }

    def parse_untrusted_proposal(state: PlannerState) -> PlannerState:
        res = state.get("model_result")
        errors: list[str] = list(state.get("validation_errors") or [])
        if res is None:
            return {"proposal_valid": False, "validation_errors": errors + ["No model response"]}

        try:
            parsed = json.loads(res.raw_output)
        except Exception:
            return {
                "proposal_valid": False,
                "validation_errors": errors + ["Model returned malformed JSON; rejected untrusted output."],
            }

        if not isinstance(parsed, dict):
            return {
                "proposal_valid": False,
                "validation_errors": errors + ["Model proposal root must be a JSON object."],
            }

        raw_steps = parsed.get("steps")
        if not isinstance(raw_steps, list) or len(raw_steps) == 0 or len(raw_steps) > MAX_PLAN_NODES:
            return {
                "proposal_valid": False,
                "validation_errors": errors + ["Model proposal steps missing or exceeds bounded node limit."],
            }

        denied = set(state.get("deny_action_kinds") or [])
        validated_steps: list[dict[str, Any]] = []
        seen_keys: set[str] = set()
        for idx, step in enumerate(raw_steps):
            if not isinstance(step, dict):
                return {"proposal_valid": False, "validation_errors": errors + [f"Step {idx} is not an object."]}
            kind = str(step.get("kind", ""))
            key = str(step.get("key", f"step_{idx}"))
            if kind not in ALLOWED_READ_PLAN_KINDS:
                return {
                    "proposal_valid": False,
                    "validation_errors": errors + [f"Untrusted model proposed disallowed action kind '{kind}'."],
                }
            if kind in denied:
                return {
                    "proposal_valid": False,
                    "validation_errors": errors + [f"Action kind '{kind}' is denied by workspace policy."],
                }
            if key in seen_keys:
                return {"proposal_valid": False, "validation_errors": errors + [f"Duplicate node key '{key}'."]}
            seen_keys.add(key)
            validated_steps.append(
                {
                    "key": key,
                    "kind": kind,
                    "title": str(step.get("title", f"Step {idx + 1}"))[:200],
                }
            )

        needs_clar = bool(parsed.get("needs_clarification", False))
        clar_q = parsed.get("clarification_question")
        if not isinstance(clar_q, str) or not clar_q.strip():
            clar_q = None

        return {
            "proposal_valid": True,
            "needs_clarification": needs_clar,
            "clarification_question": clar_q,
            "compiled_graph": {"raw_validated_steps": validated_steps},
        }

    def check_clarification(state: PlannerState) -> PlannerState:
        if state.get("unanswered_required_clarifications", 0) > 0:
            return {"needs_clarification": True}
        if state.get("already_answered_clarifications", 0) > 0:
            return {"needs_clarification": False, "clarification_question": None}
        if state.get("needs_clarification") and state.get("clarification_question"):
            return {"needs_clarification": True}
        return {"needs_clarification": False}

    def validate_policy_and_compile(state: PlannerState) -> PlannerState:
        if state.get("needs_clarification"):
            return {"compiled_graph": None, "plan_digest": None}
        if not state.get("proposal_valid"):
            return {"compiled_graph": None, "plan_digest": None}

        # Deterministic policy-governed DAG compilation (never trusting raw model arguments/URLs)
        frozen_scope = {
            "title": state["title"],
            "goal": state["goal"],
            "intent_revision": state["intent_revision"],
            "owner_id": state["owner_id"],
            "site_ids": state["frozen_site_ids"],
            "site_origins": state["frozen_origins"],
            "inputs": state["frozen_inputs"],
            "limits": state["frozen_limits"],
        }
        first_site = state["frozen_site_ids"][0]
        raw_steps = (state.get("compiled_graph") or {}).get("raw_validated_steps") or []

        nodes: list[dict[str, Any]] = []
        prev_key: str | None = None
        for idx, st in enumerate(raw_steps):
            node_key = str(st["key"])
            kind = str(st["kind"])
            args: dict[str, Any] = {"adapter": ADAPTER_ID}
            if idx == 0:
                args["frozen_scope"] = frozen_scope
            if kind == "verify":
                args = {"method": "independent_schema_and_source_check"}
            nodes.append(
                {
                    "key": node_key,
                    "kind": kind,
                    "depends_on": [prev_key] if prev_key else [],
                    "title": str(st["title"]),
                    "site_id": first_site,
                    "arguments": args,
                    "expected": {
                        "kind": "no_external_effect" if kind == "verify" else "element_present",
                        "field": "external_writes" if kind == "verify" else "enquiries_table",
                        "expected": 0 if kind == "verify" else True,
                        "timeout_ms": 5000,
                    },
                    "risk_hint": "read",
                }
            )
            prev_key = node_key

        graph = {"schema_version": 1, "nodes": nodes}
        digest = canonical_json_sha256(
            {
                "task_id": str(state["task_id"]),
                "intent_revision": state["intent_revision"],
                "policy_id": state["policy_id"],
                "graph": graph,
                "expected_output": state["expected_output"],
            }
        )
        return {"compiled_graph": graph, "plan_digest": digest}

    builder = StateGraph(PlannerState)
    builder.add_node("understand_intent", understand_intent)
    builder.add_node("parse_untrusted_proposal", parse_untrusted_proposal)
    builder.add_node("check_clarification", check_clarification)
    builder.add_node("validate_policy_and_compile", validate_policy_and_compile)

    builder.add_edge(START, "understand_intent")
    builder.add_edge("understand_intent", "parse_untrusted_proposal")
    builder.add_edge("parse_untrusted_proposal", "check_clarification")
    builder.add_edge("check_clarification", "validate_policy_and_compile")
    builder.add_edge("validate_policy_and_compile", END)

    compiled = builder.compile()
    raw_result: Any = compiled.invoke(initial_state)
    return raw_result  # type: ignore[no-any-return]
