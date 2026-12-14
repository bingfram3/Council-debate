function createExecutionPlan(blueprint, depth, maxIterations, maxRuntimeMs) {
  const risk = blueprint.risk_level || 'medium';
  const requiredEvidence = (blueprint.required_evidence || []).length > 0;
  const requiredTools = (blueprint.required_tools || []).length > 0;
  const highRisk = risk === 'high' || risk === 'critical';
  const quick = depth <= 1;
  const deep = depth >= 3;

  const stages = {
    frame: { required: true, reason: 'Every job requires task framing.' },
    decompose: { required: true, reason: 'Persist the task dependency graph.' },
    explore: { required: true, reason: 'Generate independent approaches.' },
    recombine: {
      required: deep,
      reason: deep ? 'Deep mode explores combinations.' : 'This depth does not require recombination.'
    },
    research: {
      required: deep || (!quick && requiredEvidence) || highRisk,
      reason: deep
        ? 'Deep mode requires evidence work.'
        : requiredEvidence
          ? 'The blueprint identified required evidence.'
          : highRisk
            ? 'High-risk tasks require evidence checks.'
            : 'No evidence gap or high-risk decision requires research.'
    },
    experiment: {
      required: deep || requiredTools,
      reason: deep
        ? 'Deep mode requires suitable experiments.'
        : requiredTools
          ? 'The blueprint identified required tools.'
          : 'No testable tool requirement was identified.'
    },
    challenge: {
      required: !quick,
      reason: quick ? 'Quick mode omits an expensive challenge round.' : 'Challenge important candidates.'
    },
    debate: {
      required: deep,
      reason: deep ? 'Deep mode requires adversarial debate.' : 'This depth does not require debate rounds.'
    },
    evaluate: { required: true, reason: 'Select the strongest supported candidate.' },
    improve: {
      required: deep,
      reason: deep ? 'Deep mode allows bounded improvement.' : 'This depth does not require improvement cycles.'
    },
    synthesize: { required: true, reason: 'Deliver the final answer.' },
    finalGate: { required: true, reason: 'Check constraints and success criteria.' }
  };

  const explorationCount = Math.min(
    maxIterations,
    deep ? 8 : depth >= 2 ? 5 : 3
  );
  return {
    depth,
    mode: deep ? 'deep' : quick ? 'quick' : 'standard',
    explorationCount,
    maxRuntimeMs,
    stages,
    skipped: Object.entries(stages)
      .filter(([, stage]) => !stage.required)
      .map(([name, stage]) => ({ stage: name, reason: stage.reason })),
    limitations: [
      'The plan is bounded by configured time, iteration, and tool limits.',
      'A stage may still be unavailable if its required provider or tool is not configured.'
    ]
  };
}

module.exports = { createExecutionPlan };
