'use strict';

/**
 * ZY4 Nexus — Event-Based Custom Automation Engine
 */

function getNestedValue(obj, dotPath) {
  return String(dotPath || '')
    .split('.')
    .reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

function evaluateCondition(condition, payload) {
  const actual = getNestedValue(payload, condition.field);
  const expected = condition.value;
  switch (condition.operator) {
    case 'eq': return actual === expected;
    case 'neq': return actual !== expected;
    case 'gt': return Number(actual) > Number(expected);
    case 'gte': return Number(actual) >= Number(expected);
    case 'lt': return Number(actual) < Number(expected);
    case 'lte': return Number(actual) <= Number(expected);
    case 'contains': return String(actual || '').includes(String(expected || ''));
    case 'exists': return actual !== undefined && actual !== null;
    default:
      throw new Error(`Unsupported automation operator: ${condition.operator}`);
  }
}

async function evaluateAndDispatch({ workflows, eventName, payload, handlers = {} }) {
  const results = [];

  for (const wf of workflows) {
    if (!wf.is_enabled || wf.trigger_event !== eventName) continue;

    const conditions = Array.isArray(wf.conditions) ? wf.conditions : [];
    const matched = conditions.every((c) => evaluateCondition(c, payload));
    if (!matched) continue;

    const actionResults = [];
    for (const action of wf.actions || []) {
      const handler = handlers[action.type];
      if (!handler) {
        actionResults.push({
          type: action.type,
          status: 'skipped',
          reason: 'No registered handler for action type',
        });
        continue;
      }
      try {
        const output = await handler(action.params || {}, payload, wf);
        actionResults.push({ type: action.type, status: 'completed', output });
      } catch (err) {
        actionResults.push({ type: action.type, status: 'failed', error: err.message });
      }
    }

    results.push({
      workflow_id: wf.id,
      workflow_name: wf.name,
      trigger_event: eventName,
      status: actionResults.every((r) => r.status === 'completed') ? 'completed' : 'partial_or_failed',
      action_results: actionResults,
    });
  }

  return results;
}

module.exports = {
  getNestedValue,
  evaluateCondition,
  evaluateAndDispatch,
};
